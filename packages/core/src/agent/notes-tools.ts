import type { AiAction, AiActionKind, AuditLog } from '../ai/audit'
import type { Indexer } from '../ai/indexer'
import { type Fragment, retrieve } from '../ai/retrieve'
import { type AttachmentInfo, type Attachments, attachmentIds, attachmentUrl } from '../attachments'
import { ImageTexts } from '../attachments/image-text'
import { type McpScope, scopeFolderIds } from '../mcp'
import type { NotesRepo } from '../notes/repo'
import {
  buildNoteOutline,
  collapseLargeDetails,
  extractLineRange,
  extractSection,
  extractTasks,
  largeNoteHint,
} from '../notes/sections'
import type { Folder, Note } from '../notes/types'
import type { SqlDriver } from '../platform'
import { protectedReferenceMatches, redactProtectedReferences } from '../privacy/reference'
import { parseSkill, type SkillManifest, SkillStore } from '../skills'
import type { ToolLevel } from './tool-specs'

/** A tool was refused by the user's settings; the message says where to change them. */
export class AccessError extends Error {}

function assertNoProtectedReferences(content: string) {
  if (protectedReferenceMatches(content).length) {
    throw new AccessError('Protected fragments can only be changed in the note editor.')
  }
}

/**
 * Who may do what: the MCP server reads the user's settings on every call; the assistant chat
 * works for the user and sees everything.
 */
export interface ToolGate {
  /** Resolves when `level` is allowed; throws an AccessError with the reason otherwise. */
  need(level: ToolLevel): Promise<void>
  /** Which folders and notes the tools may see. */
  scope(): Promise<McpScope>
  /** Why daily notes are out of reach when the scope is not everything. */
  readonly dailyHidden: string
}

/** Everything, always: the assistant chat, which the user drives. */
export const OPEN_GATE: ToolGate = {
  need: async () => {},
  scope: async () => ({ kind: 'all' }),
  dailyHidden: '',
}

export type NoteGetMode = 'full' | 'outline' | 'tasks' | 'raw'

export interface NoteGetOptions {
  mode?: NoteGetMode
  section?: string
  lines?: string
}

const MAX_BATCH_GET = 5
const BATCH_GET_BUDGET_CHARS = 24_000

export interface NoteEdit {
  find: string
  replace: string
}

export interface TokenSavingsEvent {
  category: 'edit_note' | 'ocr' | 'selective_read' | 'daily_append' | 'skills'
  savedChars: number
  noteId?: string
}

export interface NoteToolsOptions {
  gate: ToolGate
  /** Who changes the notes, for the AI activity log: "Claude (MCP)", "DeepSeek via Fixnote". */
  provider: () => string
  /** The activity log kinds: `mcp.*` or `chat.*`. */
  kinds: 'mcp' | 'chat'
  attachments?: Attachments | null
  /** Each change as it is logged (the assistant lists them under its answer, with Undo all). */
  onChange?: (action: AiAction) => void
  /** Optional observer for honest, conservative token-savings telemetry (local SQLite only). */
  onSavings?: (event: TokenSavingsEvent) => void | Promise<void>
  /**
   * The semantic index when it is ready: search_notes then also finds notes by meaning.
   * Without it, search is by words only.
   */
  semantic?: () => Indexer | null
  /** More words for search_notes: translations and synonyms of the query (best effort). */
  expand?: (query: string) => Promise<readonly string[]>
  /** The client can read attachments with get_attachment (the MCP server; not the chat). */
  attachmentTool?: boolean
}

/** "340 KB", "1.2 MB": the size a file link carries as its title, as the app writes it. */
export function fileSize(bytes: number): string {
  const [value, unit] =
    bytes >= 1024 * 1024
      ? [bytes / 1024 / 1024, 'MB']
      : bytes >= 1024
        ? [bytes / 1024, 'KB']
        : [bytes, 'B']
  return `${value.toFixed(value < 10 && unit !== 'B' ? 1 : 0)} ${unit}`
}

/** How a note names an attachment: the file link's text, or the image's alt text. */
function attachmentName(markdown: string, id: string): { name: string; image: boolean } | null {
  // `id` is checked to be [\w-] before it gets here.
  const re = new RegExp(String.raw`(!?)\[((?:\\.|[^\]\\])*)\]\(attachment:${id}(?:\s+"[^"]*")?\)`)
  const m = markdown.match(re)
  if (!m) return null
  return { name: (m[2] ?? '').replace(/\\(.)/g, '$1'), image: m[1] === '!' }
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ')
const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export const firstLine = (s: string) => {
  const line =
    s
      .trim()
      .split('\n')[0]
      ?.replace(/^#+\s*/, '') ?? ''
  return line.length > 60 ? `${line.slice(0, 59)}…` : line
}

const title = (n: { title: string }) => n.title || 'Untitled'

/**
 * Prevents duplicate text when `append_to_note` or `daily_note(append)` is retried or when an
 * agent passes the existing tail of a note along with new lines.
 */
function dedupeAppend(
  existing: string,
  addition: string,
): { kind: 'duplicate' } | { kind: 'append'; text: string } {
  const cur = existing.trimEnd()
  const add = addition.trim()
  if (!add) return { kind: 'duplicate' }
  if (!cur) return { kind: 'append', text: add }

  // Exact retry: the note already ends with this exact passage on a line boundary.
  if (cur === add || cur.endsWith(`\n${add}`)) return { kind: 'duplicate' }

  // Overlapping tail: the last k lines of `cur` match the first k lines of `add`.
  const curLines = cur.split('\n')
  const addLines = add.split('\n')
  const maxOverlap = Math.min(curLines.length, addLines.length)
  for (let k = maxOverlap; k >= 1; k--) {
    let match = true
    for (let i = 0; i < k; i++) {
      if (curLines[curLines.length - k + i]?.trimEnd() !== addLines[i]?.trimEnd()) {
        match = false
        break
      }
    }
    if (!match) continue
    // Require either >= 2 overlapping lines or a substantial / heading single line so a short
    // repeated bullet or blank line doesn't get stripped accidentally.
    const single = addLines[0]?.trim() ?? ''
    if (k === 1 && single.length < 24 && !/^#{1,6}\s+/.test(single)) continue
    const rest = addLines.slice(k).join('\n').trim()
    return rest ? { kind: 'append', text: rest } : { kind: 'duplicate' }
  }

  return { kind: 'append', text: add }
}

/**
 * Detects when an `edit_note` replacement accidentally duplicates an adjacent block of existing
 * text (for example, `find` only matched a heading while `replace` re-emitted the section body
 * that still follows right below).
 */
function createsAdjacentDuplicate(
  before: string,
  at: number,
  find: string,
  replace: string,
): boolean {
  const rep = replace.trim()
  if (rep.length < 40) return false
  const repLines = rep.split('\n').filter((l) => l.trim().length > 0)
  if (repLines.length < 2) return false

  const after = before.slice(at + find.length)
  const afterLines = after.split('\n').filter((l) => l.trim().length > 0)
  // Check if the trailing lines of `replace` immediately repeat the leading lines of `after`.
  const tailCheck = Math.min(repLines.length, afterLines.length)
  for (let k = tailCheck; k >= 2; k--) {
    let same = true
    let chars = 0
    for (let i = 0; i < k; i++) {
      const a = repLines[repLines.length - k + i]?.trim() ?? ''
      const b = afterLines[i]?.trim() ?? ''
      if (a !== b) {
        same = false
        break
      }
      chars += a.length
    }
    if (same && chars >= 40) return true
  }

  // Check if the leading lines of `replace` immediately repeat the trailing lines before `at`.
  const pre = before.slice(0, at)
  const preLines = pre.split('\n').filter((l) => l.trim().length > 0)
  const headCheck = Math.min(repLines.length, preLines.length)
  for (let k = headCheck; k >= 2; k--) {
    let same = true
    let chars = 0
    for (let i = 0; i < k; i++) {
      const a = preLines[preLines.length - k + i]?.trim() ?? ''
      const b = repLines[i]?.trim() ?? ''
      if (a !== b) {
        same = false
        break
      }
      chars += a.length
    }
    if (same && chars >= 40) return true
  }

  return false
}

/** What the tools may see now: all notes, or some folders and notes. */
interface Reach {
  scope: McpScope
  folders: Folder[]
  /** null = every folder and notes without one. */
  folderIds: Set<string> | null
  noteIds: Set<string>
}

/** An attachment with its bytes, for a client to look at. */
export interface AttachmentData {
  note: Note
  name: string
  image: boolean
  info: AttachmentInfo
  bytes: Uint8Array
}

/**
 * The notes tools shared by the MCP server and the assistant chat, over the same repository the
 * app uses: writes are marked for sync and logged in the AI activity log, where the user can undo
 * them. Every call asks the gate again, so a change in the settings applies right away. Results
 * are plain text for a model to read.
 */
export class NoteTools {
  constructor(
    protected readonly db: SqlDriver,
    readonly repo: NotesRepo,
    readonly audit: AuditLog,
    protected readonly opts: NoteToolsOptions,
  ) {}

  get attachments(): Attachments | null {
    return this.opts.attachments ?? null
  }

  protected need(level: ToolLevel) {
    return this.opts.gate.need(level)
  }

  protected kind(action: 'create' | 'append' | 'update' | 'move' | 'delete' | 'folder') {
    return `${this.opts.kinds}.${action}` as AiActionKind
  }

  protected meta(action: Parameters<NoteTools['kind']>[0], summary: string) {
    return { kind: this.kind(action), summary, provider: this.opts.provider() }
  }

  /** AuditLog.track, telling `onChange` about what changed. */
  protected async track<T>(
    meta: { kind: AiActionKind; summary: string; provider: string },
    noteIds: readonly string[],
    change: () => Promise<T & { created?: string[]; createdFolders?: string[] }>,
    folderIds: readonly string[] = [],
  ) {
    const out = await this.audit.track(meta, noteIds, change, folderIds)
    if (out.action.changes.length || out.action.folderChanges.length)
      this.opts.onChange?.(out.action)
    return out
  }

  protected async reach(): Promise<Reach> {
    const scope = await this.opts.gate.scope()
    const folders = await this.repo.listFolders()
    return {
      scope,
      folders,
      folderIds: scopeFolderIds(scope, folders),
      noteIds: new Set(scope.kind === 'some' ? scope.notes : []),
    }
  }

  protected sees(reach: Reach, note: { id: string; folderId: string | null }) {
    if (!reach.folderIds) return true
    return (
      reach.noteIds.has(note.id) || (note.folderId !== null && reach.folderIds.has(note.folderId))
    )
  }

  private seesFolder(reach: Reach, id: string) {
    return !reach.folderIds || reach.folderIds.has(id)
  }

  /** A note the tools may see, or an error that does not reveal whether it exists. Skills are isolated. */
  protected async visibleNote(reach: Reach, id: string): Promise<Note> {
    const note = await this.repo.getNote(id)
    if (!note || !this.sees(reach, note)) throw new Error(`No note with id ${id}.`)
    if (note.skill) {
      throw new Error(
        `Item ${id} is an Agent Skill, not a regular note. Use get_skill("${note.skill.slug}") to read it or propose_skill_edit to suggest changes.`,
      )
    }
    return note
  }

  private folderPath(reach: Reach, folderId: string | null): string {
    if (!folderId) return '(no folder)'
    const byId = new Map(reach.folders.map((f) => [f.id, f]))
    const parts: string[] = []
    for (
      let f = byId.get(folderId);
      f && parts.length < 16;
      f = f.parentId ? byId.get(f.parentId) : undefined
    ) {
      if (!this.seesFolder(reach, f.id)) break
      parts.unshift(f.name)
    }
    return parts.join(' / ') || '(no folder)'
  }

  /**
   * A folder the tools may use, by id, top-level name, or full path ("Work / Projects"),
   * case-insensitive. Leading/trailing slashes and backslashes are normalized. A bare name never
   * silently matches a nested subfolder — it fails with a hint showing the exact path and id.
   */
  private folderRef(reach: Reach, ref: string): Folder {
    const raw = ref.trim()
    const normalized = raw
      .replace(/[\\/]+/g, '/')
      .replace(/^\/+|\/+$/g, '')
      .replace(/\s*\/\s*/g, ' / ')
      .toLocaleLowerCase()
    const usable = reach.folders.filter((f) => this.seesFolder(reach, f.id))
    const byId = usable.find((f) => f.id === raw)
    if (byId) return byId
    const path = (f: Folder) => this.folderPath(reach, f.id).toLocaleLowerCase()
    const byPath = usable.filter((f) => path(f) === normalized)
    if (byPath.length === 1) return byPath[0] as Folder
    if (byPath.length > 1) {
      throw new Error(
        `Several folders match "${ref}": ${byPath.map((f) => `"${this.folderPath(reach, f.id)}" (id: ${f.id})`).join('; ')}. Give the id.`,
      )
    }
    if (!normalized.includes(' / ')) {
      const nested = usable.filter((f) => f.name.toLocaleLowerCase() === normalized)
      if (nested.length > 0) {
        const hints = nested
          .map((f) => `"${this.folderPath(reach, f.id)}" (id: ${f.id})`)
          .join(' or ')
        throw new Error(
          `No top-level folder "${ref}". Did you mean ${hints}? Pass the full path or id.`,
        )
      }
    }
    throw new Error(`No folder "${ref}". list_folders shows the folders you can use.`)
  }

  private recordSavings(event: TokenSavingsEvent) {
    if (event.savedChars <= 0) return
    try {
      void this.opts.onSavings?.(event)
    } catch {
      // Telemetry must never break tool execution.
    }
  }

  private async describe(reach: Reach, n: Note, opts: NoteGetOptions = {}): Promise<string> {
    const mode = opts.mode ?? 'full'
    const header = [
      `title: ${title(n)}`,
      `id: ${n.id}`,
      `folder: ${this.folderPath(reach, n.folderId)}`,
      n.pinnedAt ? 'pinned: yes' : '',
      `created: ${iso(n.createdAt)}, edited: ${iso(n.updatedAt)}`,
      mode === 'full' || mode === 'raw' ? await this.attachmentList(n) : '',
      '---',
    ].filter(Boolean)

    const safe = redactProtectedReferences(n.content)
    let body: string

    if (opts.lines?.trim()) {
      const range = extractLineRange(safe, opts.lines)
      body = range.content
      const saved = Math.max(0, safe.length - body.length)
      if (saved >= 1200)
        this.recordSavings({ category: 'selective_read', savedChars: saved, noteId: n.id })
    } else if (opts.section?.trim()) {
      const sec = extractSection(safe, opts.section)
      body = sec.content
      const saved = Math.max(0, safe.length - body.length)
      if (saved >= 1200)
        this.recordSavings({ category: 'selective_read', savedChars: saved, noteId: n.id })
    } else if (mode === 'outline') {
      body = buildNoteOutline(safe)
      const saved = Math.max(0, safe.length - body.length)
      if (saved >= 1200)
        this.recordSavings({ category: 'selective_read', savedChars: saved, noteId: n.id })
    } else if (mode === 'tasks') {
      body = extractTasks(safe)
      const saved = Math.max(0, safe.length - body.length)
      if (saved >= 1200)
        this.recordSavings({ category: 'selective_read', savedChars: saved, noteId: n.id })
    } else if (mode === 'raw') {
      body = safe
    } else {
      const collapsed = collapseLargeDetails(safe)
      body = collapsed.text
      if (collapsed.collapsedChars >= 1200) {
        this.recordSavings({
          category: 'selective_read',
          savedChars: collapsed.collapsedChars,
          noteId: n.id,
        })
      }
    }

    return [...header, `\n${body}`].join('\n')
  }

  /** The note's images and files, for get_attachment. */
  private async attachmentList(n: Note): Promise<string> {
    const ids = attachmentIds(n.content)
    if (!ids.length) return ''
    const lines = [
      this.opts.attachmentTool ? 'attachments (read with get_attachment):' : 'attachments:',
    ]
    for (const id of ids) {
      const info = await this.attachments?.info(id)
      const named = attachmentName(n.content, id)
      const kind = named?.image ? 'image' : named?.name || 'file'
      lines.push(
        info
          ? `- ${kind}, ${info.mime}, ${fileSize(info.size)} (id: ${id})`
          : `- ${kind} (id: ${id}), not on this computer yet`,
      )
      // Text read from the attachment on this device (OCR or document extraction), when there is some.
      const read = await new ImageTexts(this.db).get(id)
      if (read) {
        lines.push(`  text in it: ${read.replace(/\s*\n\s*/g, ' / ').slice(0, 600)}`)
        if (named?.image) {
          // Conservative estimate: reading extracted OCR text instead of sending an image to Vision (~1200 tok vs ~150 tok).
          this.recordSavings({ category: 'ocr', savedChars: 3800, noteId: n.id })
        }
      }
    }
    return lines.join('\n')
  }

  /** An attachment of a note the tools may see; the error does not reveal whether it exists. */
  private async visibleAttachment(
    reach: Reach,
    id: string,
  ): Promise<{ note: Note; name: string; image: boolean }> {
    if (!/^[\w-]{1,64}$/.test(id)) throw new Error(`No attachment with id ${id}.`)
    const rows = await this.db.query<{ id: string }>(
      `SELECT id FROM notes WHERE deleted_at IS NULL AND instr(content, ?) > 0`,
      [attachmentUrl(id)],
    )
    for (const row of rows) {
      const note = await this.repo.getNote(row.id)
      if (!note || note.skill || !this.sees(reach, note)) continue
      const named = attachmentName(note.content, id)
      if (named) return { note, ...named }
    }
    throw new Error(`No attachment with id ${id}.`)
  }

  /** The bytes of an attachment in a visible note. */
  async attachmentData(id: string): Promise<AttachmentData> {
    await this.need('read')
    const { note, name, image } = await this.visibleAttachment(await this.reach(), id)
    const info = await this.attachments?.info(id)
    const blob = info ? await this.attachments?.load(id) : null
    if (!info || !blob) {
      throw new Error(
        `This file is not on this computer yet. Open "${title(note)}" in Fixnote once and it downloads.`,
      )
    }
    return { note, name, image, info, bytes: new Uint8Array(await blob.arrayBuffer()) }
  }

  /** Adds a file to the end of a note: an image shows in it, any other file becomes a link. */
  async attachBytes(id: string, bytes: Uint8Array, name: string, mime: string): Promise<string> {
    await this.need('write')
    const attachments = this.attachments
    if (!attachments) throw new Error('Files are not available: Fixnote was not found here.')
    const note = await this.visibleNote(await this.reach(), id)
    const image = mime.startsWith('image/') && mime !== 'image/svg+xml'
    await this.track(
      this.meta('append', `Attached ${name} to "${title(note)}"`),
      [id],
      async () => {
        const info = await attachments.add(new Blob([bytes as BlobPart], { type: mime }), mime)
        const safe = name.replace(/[[\]\\]/g, '\\$&')
        const md = image
          ? `![${safe}](${attachmentUrl(info.id)})`
          : `[${safe}](${attachmentUrl(info.id)} "${fileSize(bytes.length)}")`
        await this.repo.updateContent(id, `${note.content.trimEnd()}\n\n${md}`, {
          base: note.content,
          fromAgent: true,
        })
        return {}
      },
    )
    return `Attached ${name} (${fileSize(bytes.length)}) to "${title(note)}".`
  }

  /**
   * Search by words (and by meaning, with the semantic index), in one folder (and its subfolders)
   * when `folder` is given: the same search as the assistant's own look-up before each answer.
   */
  async search(query: string, limit = 8, folder?: string): Promise<string> {
    return this.searchMany([query], limit, folder)
  }

  /**
   * Runs 1 to 3 query formulations in a single call, merges and deduplicates by note/passage,
   * filters skills and out-of-scope notes before slicing, and adds section hints on large notes.
   */
  async searchMany(queries: readonly string[], limit = 8, folder?: string): Promise<string> {
    await this.need('read')
    const cleanQueries = [...new Set(queries.map((q) => q.trim()).filter(Boolean))].slice(0, 3)
    if (!cleanQueries.length) throw new Error('Pass `query` or `queries`.')

    const reach = await this.reach()
    const within = folder?.trim() ? this.folderRef(reach, folder) : null
    const scope = within
      ? { kind: 'folder' as const, id: within.id, name: within.name }
      : { kind: 'all' as const }
    const semantic = this.opts.semantic?.() ?? null
    const perQueryLimit = Math.max(reach.folderIds ? 60 : limit * 2, 16)
    let semanticUnavailable = !semantic

    const merged = new Map<string, Fragment>()
    for (const q of cleanQueries) {
      const extraKeywords = (await this.opts.expand?.(q).catch(() => [])) ?? []
      const hits = await retrieve(this.db, semantic, q, scope, {
        limit: perQueryLimit,
        extraKeywords,
        onSemanticUnavailable: () => {
          semanticUnavailable = true
        },
      })
      for (const h of hits) {
        const key = `${h.noteId}:${h.ord}`
        const prev = merged.get(key)
        if (!prev || h.score > prev.score) {
          merged.set(
            key,
            prev
              ? {
                  ...h,
                  via: {
                    keyword: h.via.keyword || prev.via.keyword,
                    semantic: h.via.semantic || prev.via.semantic,
                  },
                }
              : h,
          )
        }
      }
    }

    let hits = [...merged.values()].sort((a, b) => b.score - a.score)
    const ids = [...new Set(hits.map((h) => h.noteId))]
    const rows = ids.length
      ? await this.db.query<{ id: string; folder_id: string | null; content: string }>(
          `SELECT id, folder_id, content FROM notes WHERE id IN (${ids.map(() => '?').join(',')})`,
          ids,
        )
      : []
    const folderOf = new Map(rows.map((r) => [r.id, r.folder_id]))
    const contentOf = new Map(rows.map((r) => [r.id, r.content]))
    const skillIds = new Set(
      rows.filter((r) => parseSkill(r.content.slice(0, 1400)) !== null).map((r) => r.id),
    )

    // Strictly isolate Agent Skills from regular note search BEFORE slicing to `limit`.
    hits = hits.filter((h) => !skillIds.has(h.noteId))
    if (reach.folderIds) {
      hits = hits.filter((h) =>
        this.sees(reach, { id: h.noteId, folderId: folderOf.get(h.noteId) ?? null }),
      )
    }
    hits = hits.slice(0, limit)
    if (!hits.length) {
      const label = cleanQueries.join('" / "')
      if (within) {
        const path = this.folderPath(reach, within.id)
        if (semanticUnavailable) {
          return `No notes in "${path}" match "${label}" (keyword search only — semantic index unavailable). Try synonyms or another language via queries: [...], search without a folder filter, or call list_recent(folder="${path}").`
        }
        return `No notes in "${path}" match "${label}". Try searching without a folder filter or call list_recent(folder="${path}").`
      }
      if (semanticUnavailable) {
        return `No notes match "${label}" (keyword search only — semantic index unavailable). Try synonyms or another language via queries: [...], or call list_recent / list_folders.`
      }
      return `No notes match "${label}". Try broader terms or call list_folders / list_recent if the note uses very different wording.`
    }

    const formatted = hits
      .map((h, i) => {
        const raw = contentOf.get(h.noteId)
        const hint = raw ? largeNoteHint(raw) : ''
        const meta = `${i + 1}. ${title(h)} (id: ${h.noteId}, in ${this.folderPath(reach, folderOf.get(h.noteId) ?? null)}, edited ${iso(h.updatedAt)})`
        const body = h.text
          .split('\n')
          .map((l) => `   ${l}`)
          .join('\n')
        return hint ? `${meta}\n   ${hint}\n${body}` : `${meta}\n${body}`
      })
      .join('\n\n')

    if (semanticUnavailable) {
      return `${formatted}\n\n[Keyword search only — semantic index unavailable. If results look incomplete, retry with queries: [...] using synonyms or another language.]`
    }
    return formatted
  }

  async get(id: string, opts: NoteGetOptions = {}): Promise<string> {
    await this.need('read')
    const reach = await this.reach()
    return this.describe(reach, await this.visibleNote(reach, id), opts)
  }

  /**
   * Reads 1 to 5 notes in a single call, respecting scope, skill isolation, and protected-fragment
   * redaction on every note. When reading multiple full notes exceeds the batch budget, remaining
   * large notes degrade gracefully to `outline` so one call never floods the agent's context.
   */
  async getMany(ids: readonly string[], opts: NoteGetOptions = {}): Promise<string> {
    await this.need('read')
    const cleanIds = [...new Set(ids.map((x) => x.trim()).filter(Boolean))]
    if (!cleanIds.length) throw new Error('Pass `id` or `ids`.')
    if (cleanIds.length > MAX_BATCH_GET) {
      throw new Error(`At most ${MAX_BATCH_GET} notes can be read in one get_note call.`)
    }
    if (cleanIds.length === 1) {
      return this.get(cleanIds[0]!, opts)
    }

    const reach = await this.reach()
    const parts: string[] = []
    let usedChars = 0
    let okCount = 0
    let firstError: Error | null = null
    const isDefaultFull = (!opts.mode || opts.mode === 'full') && !opts.section && !opts.lines

    for (const id of cleanIds) {
      try {
        const note = await this.visibleNote(reach, id)
        let text = await this.describe(reach, note, opts)
        if (isDefaultFull && usedChars > 0 && usedChars + text.length > BATCH_GET_BUDGET_CHARS) {
          const outline = await this.describe(reach, note, { mode: 'outline' })
          if (outline.length < text.length) {
            text = `${outline}\n\n[Batch budget reached — showing outline; call get_note(id="${note.id}", section="...") or lines="..." for details.]`
          }
        }
        usedChars += text.length
        okCount++
        parts.push(text)
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err))
        if (!firstError) firstError = error
        parts.push(`[Error reading ${id}: ${error.message}]`)
      }
    }

    if (okCount === 0 && firstError) throw firstError
    return parts.join('\n\n---\n\n')
  }

  /** Notes, last edited first: all of them, or those of one folder (and its subfolders). */
  async recent(limit = 10, folder?: string): Promise<string> {
    await this.need('read')
    const reach = await this.reach()
    const within = folder?.trim() ? this.folderRef(reach, folder) : null
    const want = Math.min(Math.max(limit, 1), 50)
    const page = await this.repo.listNotes({
      limit: reach.folderIds ? 200 : want + 20,
      ...(within ? { filter: { folderId: within.id } } : {}),
    })
    const items = page.items.filter((n) => !n.skill && this.sees(reach, n)).slice(0, want)
    if (!items.length) {
      return within ? `No notes in "${this.folderPath(reach, within.id)}".` : 'No notes yet.'
    }
    return items
      .map(
        (n) =>
          `- ${title(n)} (id: ${n.id}, in ${this.folderPath(reach, n.folderId)}, edited ${iso(n.updatedAt)})${n.excerpt ? `\n  ${n.excerpt}` : ''}`,
      )
      .join('\n')
  }

  async folders(): Promise<string> {
    await this.need('read')
    const reach = await this.reach()
    const lines: string[] = []
    if (!reach.folderIds) lines.push(`(no folder): ${(await this.repo.counts()).inbox} notes`)
    for (const f of reach.folders) {
      if (!this.seesFolder(reach, f.id)) continue
      const sharedTag = f.shared || f.access ? ' [shared]' : ''
      lines.push(`${this.folderPath(reach, f.id)}${sharedTag} (id: ${f.id}): ${f.noteCount} notes`)
    }
    if (reach.noteIds.size) lines.push(`+ ${reach.noteIds.size} single notes shared with this app`)
    return lines.join('\n') || 'No folders.'
  }

  /** Where a new note or a moved one may go: a visible folder, or none only with full reach. */
  private target(reach: Reach, folder: string | null | undefined): string | null {
    if (folder?.trim()) return this.folderRef(reach, folder).id
    if (reach.folderIds) {
      throw new Error(
        'This app can only use some folders. Pass one of them as `folder` (see list_folders).',
      )
    }
    return null
  }

  async create(content: string, folder?: string): Promise<string> {
    await this.need('write')
    if (!content.trim()) throw new Error('The note is empty.')
    if (parseSkill(content)) {
      throw new AccessError(
        'Cannot create an Agent Skill directly with create_note. Create skills in Fixnote or propose edits to existing ones with propose_skill_edit.',
      )
    }
    assertNoProtectedReferences(content)
    const reach = await this.reach()
    const folderId = this.target(reach, folder)
    const { result } = await this.track(
      this.meta('create', `Created a note: ${firstLine(content)}`),
      [],
      async () => {
        const note = await this.repo.createNote({ content, folderId })
        return { note, created: [note.id] }
      },
    )
    const where = this.folderPath(reach, result.note.folderId)
    const location = result.note.folderId ? `${where} (folder id: ${result.note.folderId})` : where
    return `Saved "${title(result.note)}" (id: ${result.note.id}) in ${location}.`
  }

  async append(id: string, content: string): Promise<string> {
    await this.need('write')
    const note = await this.visibleNote(await this.reach(), id)
    if (!content.trim()) throw new Error('Nothing to append.')
    assertNoProtectedReferences(content)
    const deduped = dedupeAppend(note.content, content)
    if (deduped.kind === 'duplicate') {
      return `Already present at the end of "${title(note)}" (no changes made).`
    }
    const nextContent = `${note.content.trimEnd()}\n\n${deduped.text}`
    if (parseSkill(nextContent)) {
      throw new AccessError(
        'Cannot turn a note into an Agent Skill with append_to_note. Use propose_skill_edit instead.',
      )
    }
    await this.track(this.meta('append', `Added to "${title(note)}"`), [id], async () => {
      await this.repo.updateContent(id, nextContent, {
        base: note.content,
        fromAgent: true,
      })
      return {}
    })
    return `Added to "${title(note)}".`
  }

  /** Replaces the whole text of a note. */
  async update(id: string, content: string): Promise<string> {
    await this.need('write')
    const note = await this.visibleNote(await this.reach(), id)
    if (!content.trim()) throw new Error('The new text is empty. To remove the note, delete it.')
    if (parseSkill(content)) {
      throw new AccessError(
        'Cannot turn a note into an Agent Skill with update_note. Use propose_skill_edit instead.',
      )
    }
    if (protectedReferenceMatches(note.content).length) {
      throw new AccessError(
        'This note contains protected fragments. Use edit_note on regular text.',
      )
    }
    assertNoProtectedReferences(content)
    if (/<!--\s*collapsed fixnote-app\b/i.test(content)) {
      throw new Error(
        'Cannot write a collapsed fixnote-app placeholder marker into a note. Read the widget section with get_note(section: ...) or use edit_note on other text.',
      )
    }
    await this.track(this.meta('update', `Rewrote "${title(note)}"`), [id], async () => {
      await this.repo.updateContent(id, content, { base: note.content, fromAgent: true })
      return {}
    })
    return `Updated "${title(note)}".`
  }

  /** Replaces one exact passage of a note (it must occur once), leaving the rest as it is. */
  async edit(id: string, find: string, replace: string): Promise<string> {
    return this.editBatch(id, [{ find, replace }])
  }

  /**
   * Atomically applies 1 to 20 exact replacements in order. If any edit fails to match uniquely or
   * touches a protected fragment, nothing is written and an error identifies the failing edit.
   */
  async editBatch(id: string, edits: readonly NoteEdit[]): Promise<string> {
    await this.need('write')
    if (!edits.length) throw new Error('Give at least one edit (`find` + `replace`, or `edits`).')
    if (edits.length > 20) throw new Error('At most 20 edits can be applied in one edit_note call.')
    const note = await this.visibleNote(await this.reach(), id)
    let cur = note.content
    let totalPatchChars = 0

    for (let i = 0; i < edits.length; i++) {
      const { find, replace } = edits[i]!
      const prefix = edits.length > 1 ? `Edit #${i + 1}: ` : ''
      if (!find) throw new Error(`${prefix}Give the exact text to replace (\`find\`).`)
      const at = cur.indexOf(find)
      if (at < 0) {
        throw new Error(
          `${prefix}The text to replace was not found in "${title(note)}". Read the note with get_note and copy the passage exactly.`,
        )
      }
      if (cur.indexOf(find, at + 1) >= 0) {
        throw new Error(`${prefix}The text to replace occurs more than once. Include more of it.`)
      }
      const refs = protectedReferenceMatches(cur)
      if (refs.some((m) => at < m.index + m[0].length && at + find.length > m.index)) {
        throw new AccessError(
          `${prefix}The edit overlaps a protected fragment. Edit only regular text.`,
        )
      }
      if (/<!--\s*collapsed fixnote-app\b/i.test(replace)) {
        throw new Error(
          `${prefix}Cannot write a collapsed fixnote-app placeholder marker into a note. Use the full fixnote-app block or edit other text.`,
        )
      }
      if (createsAdjacentDuplicate(cur, at, find, replace)) {
        throw new Error(
          `${prefix}This edit would duplicate existing text right next to the replacement. Include the overlapping lines in \`find\` or pass only the new text in \`replace\`.`,
        )
      }
      const next = cur.slice(0, at) + replace + cur.slice(at + find.length)
      if (protectedReferenceMatches(next).length !== refs.length) {
        throw new AccessError(
          `${prefix}Protected fragments can only be changed in the note editor.`,
        )
      }
      totalPatchChars += find.length + replace.length
      cur = next
    }

    if (!cur.trim()) throw new Error('The note would be empty. To remove the note, delete it.')
    if (parseSkill(cur)) {
      throw new AccessError(
        'Cannot turn a note into an Agent Skill with edit_note. Use propose_skill_edit instead.',
      )
    }
    const summary =
      edits.length === 1
        ? `Edited "${title(note)}"`
        : `Applied ${edits.length} edits to "${title(note)}"`
    await this.track(this.meta('update', summary), [id], async () => {
      await this.repo.updateContent(id, cur, { base: note.content, fromAgent: true })
      return {}
    })
    // Conservative savings vs full-note rewrite (`update_note`): output tokens saved.
    const saved = Math.max(0, cur.length - totalPatchChars)
    if (saved >= 200) this.recordSavings({ category: 'edit_note', savedChars: saved, noteId: id })
    return edits.length === 1
      ? `Edited "${title(note)}".`
      : `Applied ${edits.length} edits to "${title(note)}".`
  }

  async move(id: string, folder: string | null): Promise<string> {
    await this.need('write')
    const reach = await this.reach()
    const note = await this.visibleNote(reach, id)
    const folderId = this.target(reach, folder)
    if (folderId !== note.folderId) assertNoProtectedReferences(note.content)
    const where = this.folderPath(reach, folderId)
    await this.track(this.meta('move', `Moved "${title(note)}" to ${where}`), [id], async () => {
      await this.repo.moveNote(id, folderId)
      return {}
    })
    return `Moved "${title(note)}" to ${where}.`
  }

  async remove(id: string): Promise<string> {
    await this.need('full')
    const note = await this.visibleNote(await this.reach(), id)
    assertNoProtectedReferences(note.content)
    await this.track(this.meta('delete', `Deleted "${title(note)}"`), [id], async () => {
      await this.repo.deleteNote(id)
      return {}
    })
    return `Deleted "${title(note)}". The user can bring it back from the AI activity log.`
  }

  async createFolder(name: string, parent?: string): Promise<string> {
    await this.need('write')
    const reach = await this.reach()
    const clean = name.trim()
    if (!clean) throw new Error('The folder name is empty.')
    const parentId = parent?.trim() ? this.folderRef(reach, parent).id : null
    if (!parentId && reach.folderIds) {
      throw new Error(
        'This app can only use some folders: create the new folder inside one of them.',
      )
    }
    const existing = reach.folders.find(
      (f) =>
        this.seesFolder(reach, f.id) &&
        (f.parentId ?? null) === parentId &&
        f.name.trim().toLocaleLowerCase() === clean.toLocaleLowerCase(),
    )
    if (existing) {
      return `Folder "${existing.name}" already exists (id: ${existing.id}, path: ${this.folderPath(reach, existing.id)}).`
    }
    const { result } = await this.track(
      this.meta('folder', `Created the folder "${clean}"`),
      [],
      async () => {
        const folder = await this.repo.createFolder(clean, parentId)
        // A folder made inside a shared one is shared too (the scope covers subfolders).
        return { folder, createdFolders: [folder.id] }
      },
    )
    return `Created the folder "${result.folder.name}" (id: ${result.folder.id}).`
  }

  async renameFolder(folder: string, name: string): Promise<string> {
    await this.need('write')
    const f = this.folderRef(await this.reach(), folder)
    if (!name.trim()) throw new Error('The folder name is empty.')
    await this.track(
      this.meta('folder', `Renamed the folder "${f.name}" to "${name.trim()}"`),
      [],
      async () => {
        await this.repo.renameFolder(f.id, name)
        return {}
      },
      [f.id],
    )
    return `Renamed "${f.name}" to "${name.trim()}".`
  }

  /** Deletes a folder and its subfolders; their notes stay, without a folder. */
  async deleteFolder(folder: string): Promise<string> {
    await this.need('full')
    const f = this.folderRef(await this.reach(), folder)
    const subtree = await this.repo.folderSubtree(f.id)
    const notes = await this.db.query<{ id: string; protected: number }>(
      `SELECT id, instr(content, '⟦fixnote-private:v1:') AS protected
         FROM notes WHERE deleted_at IS NULL AND folder_id IN (${subtree.map(() => '?').join(',')})`,
      subtree,
    )
    if (notes.some((n) => n.protected))
      throw new AccessError(
        'This folder contains protected passages. Change its sharing in Fixnote.',
      )
    await this.track(
      this.meta('folder', `Deleted the folder "${f.name}"`),
      notes.map((n) => n.id),
      async () => {
        await this.repo.deleteFolder(f.id)
        return {}
      },
      subtree,
    )
    return `Deleted the folder "${f.name}"${subtree.length > 1 ? ` and ${subtree.length - 1} folders inside it` : ''}. Its ${notes.length} notes were kept, now without a folder.`
  }

  /** The daily note of `date` (YYYY-MM-DD, default today); with `append`, adds to it first. */
  async daily(date?: string, append?: string): Promise<string> {
    if (append) assertNoProtectedReferences(append)
    const day = date ?? localDate()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Use a date like 2026-09-25.')
    const reach = await this.reach()
    // Daily notes have no folder: only a client with the whole library sees them.
    if (reach.folderIds) throw new AccessError(this.opts.gate.dailyHidden)
    if (append?.trim()) {
      await this.need('write')
      const existing = await this.dailyNote(day)
      if (existing) {
        const check = dedupeAppend(existing.content, append)
        if (check.kind === 'duplicate') {
          return `Already present at the end of daily note ${day} (id: ${existing.id}).`
        }
      }
      const { result } = await this.track(
        this.meta('append', `Added to the daily note ${day}`),
        existing ? [existing.id] : [],
        async () => {
          const note = existing ?? (await this.repo.getOrCreateDaily(day, () => `# ${day}`))
          const deduped = dedupeAppend(note.content, append)
          const toAdd = deduped.kind === 'append' ? deduped.text : append.trim()
          const updated = `${note.content.trimEnd()}\n\n${toAdd}`
          await this.repo.updateContent(note.id, updated, {
            base: note.content,
            fromAgent: true,
          })
          return { id: note.id, len: updated.length, created: existing ? [] : [note.id] }
        },
      )
      const confirmation = `Added to daily note ${day} (id: ${result.id}). Call daily_note(date="${day}") to read the full note.`
      const saved = Math.max(0, result.len - confirmation.length)
      if (saved >= 200) {
        this.recordSavings({ category: 'daily_append', savedChars: saved, noteId: result.id })
      }
      return confirmation
    }
    await this.need('read')
    const note = await this.dailyNote(day)
    return note ? this.describe(reach, note) : `There is no daily note for ${day}.`
  }

  private async dailyNote(day: string): Promise<Note | null> {
    const [row] = await this.db.query<{ id: string }>(
      `SELECT id FROM notes WHERE type = 'daily' AND daily_date = ? AND deleted_at IS NULL`,
      [day],
    )
    return row ? this.repo.getNote(row.id) : null
  }

  // ── Agent Skills (SEP-2640 + Outbox) ──────────────────────────────────────

  /** SEP-2640 `skills/list`: catalog of isolated Agent Skills with SHA-256 digests. */
  async skillsList(projectFolder?: string): Promise<SkillManifest[]> {
    await this.need('read')
    const reach = await this.reach()
    const within = projectFolder?.trim() ? this.folderRef(reach, projectFolder) : null
    return new SkillStore(this.db).listCatalog({
      scope: reach.scope,
      projectFolderId: within?.id ?? null,
    })
  }

  /** SEP-2640 `skills/get`: manifest for a single skill by URI or slug. */
  async skillsGet(uriOrSlug: string): Promise<SkillManifest | null> {
    await this.need('read')
    const reach = await this.reach()
    return new SkillStore(this.db).getManifest(uriOrSlug, { scope: reach.scope })
  }

  /** SEP-2640 `resources/read` for `skill://<slug>/SKILL.md`. */
  async skillsRead(
    uri: string,
  ): Promise<{ uri: string; mimeType: string; text: string; sha256: string } | null> {
    await this.need('read')
    const reach = await this.reach()
    const store = new SkillStore(this.db)
    const res = await store.readResource(uri, { scope: reach.scope })
    if (res) {
      const slug = res.uri.replace(/^skill:\/\//, '').split('/')[0]
      if (slug) await store.recordUsage(slug, this.opts.provider()).catch(() => undefined)
    }
    return res
  }

  /** Fallback tool `list_skills` for MCP clients without native SEP-2640 support. */
  async listSkills(folder?: string): Promise<string> {
    const skills = await this.skillsList(folder)
    if (!skills.length) return 'No Agent Skills available.'
    return skills
      .map(
        (s, i) =>
          `${i + 1}. ${s.name} (slug: ${s.slug}, v${s.version}, ${s.scope}, uri: ${s.uri})${s.description ? `\n   ${s.description}` : ''}`,
      )
      .join('\n\n')
  }

  /** Fallback tool `get_skill` for MCP clients without native SEP-2640 support. */
  async getSkill(slugOrUri: string): Promise<string> {
    const manifest = await this.skillsGet(slugOrUri)
    if (!manifest) throw new Error(`No Agent Skill found for "${slugOrUri}".`)
    const res = await this.skillsRead(manifest.uri)
    if (!res) throw new Error(`No Agent Skill found for "${slugOrUri}".`)
    return res.text
  }

  /** Outbox tool `propose_skill_edit`: queues a proposed skill change for human approval. */
  async proposeSkillEdit(slug: string, content: string, reason: string): Promise<string> {
    await this.need('write')
    assertNoProtectedReferences(content)
    const reach = await this.reach()
    const store = new SkillStore(this.db)
    const existing = await store.getManifest(slug, { scope: reach.scope })
    const proposal = await store.propose({
      noteId: existing?.noteId ?? null,
      slug: existing?.slug ?? slug,
      name: existing?.name,
      proposedContent: content,
      reason,
      clientName: this.opts.provider(),
    })
    return `Queued skill proposal "${proposal.name}" (slug: ${proposal.slug}, proposal id: ${proposal.id}) in Fixnote Outbox for user approval. Skills are never modified without explicit confirmation.`
  }
}
