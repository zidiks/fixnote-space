import { attachmentIds } from '../attachments'
import { ImageTexts } from '../attachments/image-text'
import { LINK_SQL, linkDescriptionOf, linkUrlOf } from '../links/note'
import type { SqlDriver, SqlRow, SqlValue } from '../platform'
import { containsProtectedReference } from '../privacy/reference'
import { type ProtectionChange, receivedProtection, scrubProtectedCopies } from '../privacy/scrub'
import { parseSkill, SKILL_SQL } from '../skills'
import { merge3, unionLines } from '../sync/merge'
import { addTasks, type DailyTask, openTaskItems } from './daily'
import { type NoteRevisionSource, recordRevision } from './history'
import { deriveExcerpt, deriveTitle, taskProgress, toPlainText } from './markdown'
import { applyTaskRule, dueRecurringTasks, type Recurrence } from './recurrence'
import { buildFtsQuery } from './search'
import {
  type ConflictChoice,
  type Counts,
  type Folder,
  type FolderKindCounts,
  type LinkFolder,
  MARK_END,
  MARK_START,
  type Note,
  type NoteCursor,
  type NoteFilter,
  type NoteFolderLink,
  type NotePage,
  type NoteSort,
  type NoteSummary,
  type NoteType,
  type SearchHit,
  type SyncConflict,
} from './types'

type Tx = Pick<SqlDriver, 'execute' | 'query'>

interface FolderRow extends SqlRow {
  id: string
  parent_id: string | null
  name: string
  sort: number
  note_count: number
  shared_role: string | null
}

async function syncNoteAttachments(tx: Tx, noteId: string, content: string): Promise<void> {
  await tx.execute('DELETE FROM note_attachments WHERE note_id = ?', [noteId])
  if (!content.includes('attachment:')) return
  const ids = attachmentIds(content)
  for (const attId of ids) {
    await tx.execute(
      'INSERT OR IGNORE INTO note_attachments (note_id, attachment_id) VALUES (?, ?)',
      [noteId, attId],
    )
  }
}

const FOLDER_COUNTS_CTE = `WITH folder_counts(folder_id, cnt) AS (
  SELECT folder_id, count(DISTINCT note_id) AS cnt FROM (
    SELECT n.folder_id AS folder_id, n.id AS note_id FROM notes n
     WHERE n.deleted_at IS NULL AND n.folder_id IS NOT NULL
    UNION ALL
    SELECT nf.folder_id AS folder_id, nf.note_id AS note_id FROM note_folders nf
      JOIN notes n ON n.id = nf.note_id AND n.deleted_at IS NULL
  ) GROUP BY folder_id
)`

const FOLDER_COLUMNS = `f.id, f.parent_id, f.name, COALESCE(fo.sort, f.sort) AS sort,
  COALESCE(fc.cnt, 0) AS note_count,
  sf.role AS shared_role`

function foldersFromRows(rows: FolderRow[]): Folder[] {
  const byId = new Map(rows.map((r) => [r.id, r]))
  // The nearest shared ancestor decides access, including unshared children of a shared folder.
  const access = (id: string): Folder['access'] => {
    const seen = new Set<string>()
    for (let at = byId.get(id); at && !seen.has(at.id); at = byId.get(at.parent_id ?? '')) {
      seen.add(at.id)
      if (at.shared_role) return at.shared_role as Folder['access']
    }
    return null
  }
  return rows.map((r) => ({
    id: r.id,
    parentId: r.parent_id,
    name: r.name,
    sort: Number(r.sort),
    noteCount: Number(r.note_count),
    shared: (r.shared_role as Folder['shared']) ?? null,
    access: access(r.id),
  }))
}

export interface RepoOptions {
  now?: () => number
  newId?: () => string
  /** First line of a conflict copy (see updateContent). */
  conflictHeading?: (at: number) => string
}

interface NoteRow extends SqlRow {
  id: string
  folder_id: string | null
  extra_folder_ids: string | null
  link_folder_id: string | null
  type: string
  daily_date: string | null
  title: string
  body: string
  pinned_at: number | null
  shared_id: string | null
  shared_role: string | null
  shared_folder_id: string | null
  created_at: number
  updated_at: number
}

/**
 * Someone shared this note or folder with this account to view only: it cannot be changed, moved,
 * deleted or added to from here (the app, the assistant, MCP and imports all write through the
 * repo). The shared-notes sync itself writes what the server has with `fromSharing`.
 */
export class ReadOnlyError extends Error {
  constructor() {
    super('Shared with you to view only')
    this.name = 'ReadOnlyError'
  }
}

/** Writes made by the shared-notes sync (the server's text), allowed on view-only notes. */
export interface SharingWrite {
  fromSharing?: boolean
}

/** Enough of the note to compute excerpt and task progress for cards. */
const PREVIEW_CHARS = 4000

const SUMMARY_COLUMNS = `
  n.id, n.folder_id, n.type, n.daily_date, n.title, n.pinned_at, n.shared_id, n.created_at,
  n.edited_at AS updated_at,
  (SELECT group_concat(nf.folder_id, ',') FROM note_folders nf WHERE nf.note_id = n.id) AS extra_folder_ids,
  (SELECT lfi.link_folder_id
     FROM link_folder_items lfi
     JOIN link_folders lf ON lf.id = lfi.link_folder_id AND lf.deleted_at IS NULL
    WHERE lfi.note_id = COALESCE(n.shared_id, n.id)) AS link_folder_id,
  (SELECT d.role FROM shared_docs d WHERE d.shared_id = n.shared_id) AS shared_role,
  (SELECT d.folder_shared_id FROM shared_docs d WHERE d.shared_id = n.shared_id) AS shared_folder_id`

function collectFolderIds(primary: string | null, extra: string | null): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  if (primary) {
    out.push(primary)
    seen.add(primary)
  }
  if (extra) {
    for (const id of extra.split(',')) {
      if (id && !seen.has(id)) {
        out.push(id)
        seen.add(id)
      }
    }
  }
  return out
}

function toSummary(row: NoteRow): NoteSummary {
  const body = row.body ?? ''
  const parsedSkill = parseSkill(body)
  const url = parsedSkill ? null : linkUrlOf(body)
  const folderIds = collectFolderIds(row.folder_id, row.extra_folder_ids)
  return {
    ...(url ? { url, linkFolderId: row.link_folder_id ?? null } : {}),
    ...(parsedSkill ? { skill: parsedSkill.meta } : {}),
    id: row.id,
    folderId: row.folder_id,
    ...(folderIds.length ? { folderIds } : {}),
    type: row.type as NoteType,
    dailyDate: row.daily_date,
    title: parsedSkill ? parsedSkill.meta.name : row.title,
    excerpt: parsedSkill
      ? parsedSkill.meta.description || deriveExcerpt(parsedSkill.body)
      : url
        ? linkDescriptionOf(body)
        : deriveExcerpt(body),
    tasks: parsedSkill ? null : taskProgress(body),
    cover: parsedSkill
      ? null
      : body.includes('![')
        ? (body.match(/!\[[^\]]*\]\(((?:attachment:|https?:\/\/)[^)\s]+)/)?.[1] ?? null)
        : null,
    pinnedAt: row.pinned_at === null ? null : Number(row.pinned_at),
    sharedId: row.shared_id ?? null,
    readOnly:
      row.shared_role === 'view' ||
      (Boolean(parsedSkill) && row.shared_role === 'edit' && Boolean(row.shared_folder_id)),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

/** A conflict copy's text without the "Conflict copy · date" line sync put on top. */
export function conflictCopyBody(content: string): string {
  const cut = content.indexOf('\n\n')
  return cut >= 0 ? content.slice(cut + 2) : ''
}

function filterSql(filter: NoteFilter): { cte: string; where: string[]; params: SqlValue[] } {
  let cte = ''
  const where = ['n.deleted_at IS NULL']
  const params: SqlValue[] = []
  if (filter.scope === 'inbox') {
    where.push(
      'n.folder_id IS NULL AND NOT EXISTS (SELECT 1 FROM note_folders nf WHERE nf.note_id = n.id)',
    )
  }
  if (filter.folderId) {
    // A folder shows what is in its subfolders too, at any depth, including multi-attached links/skills.
    // Compute the recursive subtree CTE once instead of twice per query.
    cte = `WITH RECURSIVE _sub_folder(id) AS (
      SELECT ? UNION SELECT f.id FROM folders f JOIN _sub_folder ON f.parent_id = _sub_folder.id
        WHERE f.deleted_at IS NULL
    ) `
    where.push(`(
      n.folder_id IN (SELECT id FROM _sub_folder)
      OR EXISTS (
        SELECT 1 FROM note_folders nf WHERE nf.note_id = n.id AND nf.folder_id IN (SELECT id FROM _sub_folder)
      )
    )`)
    params.push(filter.folderId)
  }
  if (filter.type) {
    where.push('n.type = ?')
    params.push(filter.type)
  }
  if (filter.links) {
    where.push(LINK_SQL)
    where.push(`NOT ${SKILL_SQL}`)
  }
  if (filter.linkFolderId === null) {
    where.push(
      `NOT EXISTS (SELECT 1 FROM link_folder_items lfi
         JOIN link_folders lf ON lf.id = lfi.link_folder_id AND lf.deleted_at IS NULL
        WHERE lfi.note_id = COALESCE(n.shared_id, n.id) AND lfi.link_folder_id IS NOT NULL)`,
    )
  } else if (typeof filter.linkFolderId === 'string') {
    where.push(
      `EXISTS (SELECT 1 FROM link_folder_items lfi
         JOIN link_folders lf ON lf.id = lfi.link_folder_id AND lf.deleted_at IS NULL
        WHERE lfi.note_id = COALESCE(n.shared_id, n.id) AND lfi.link_folder_id = ?)`,
    )
    params.push(filter.linkFolderId)
  }
  if (filter.skills) where.push(SKILL_SQL)
  if (filter.kind === 'skills') where.push(SKILL_SQL)
  else if (filter.kind === 'links') {
    where.push(LINK_SQL)
    where.push(`NOT ${SKILL_SQL}`)
  } else if (filter.kind === 'notes') {
    where.push(`NOT ${LINK_SQL}`)
    where.push(`NOT ${SKILL_SQL}`)
  }
  if (filter.ownership === 'personal') {
    where.push(
      'n.shared_id IS NULL AND NOT EXISTS (SELECT 1 FROM note_folders nf JOIN shared_folders sf ON sf.folder_id = nf.folder_id WHERE nf.note_id = n.id)',
    )
  } else if (filter.ownership === 'shared') {
    where.push(
      '(n.shared_id IS NOT NULL OR EXISTS (SELECT 1 FROM note_folders nf JOIN shared_folders sf ON sf.folder_id = nf.folder_id WHERE nf.note_id = n.id))',
    )
  }
  if (filter.pinned !== undefined) {
    where.push(filter.pinned ? 'n.pinned_at IS NOT NULL' : 'n.pinned_at IS NULL')
  }
  if (filter.updatedSince !== undefined) {
    where.push('n.edited_at >= ?')
    params.push(filter.updatedSince)
  }
  return { cte, where, params }
}

export class NotesRepo {
  private readonly now: () => number
  private readonly newId: () => string
  private readonly conflictHeading: (at: number) => string

  constructor(
    private readonly db: SqlDriver,
    opts: RepoOptions = {},
  ) {
    this.now = opts.now ?? Date.now
    this.newId = opts.newId ?? (() => crypto.randomUUID())
    this.conflictHeading =
      opts.conflictHeading ?? ((at) => `Conflict copy · ${new Date(at).toISOString().slice(0, 16)}`)
  }

  // ── Notes ──────────────────────────────────────────────────────────────────

  async createNote(
    input: {
      content: string
      folderId?: string | null
      type?: NoteType
      dailyDate?: string | null
      /** Keep the original dates (imports); defaults to now. */
      createdAt?: number
      updatedAt?: number
    } & SharingWrite,
  ): Promise<Note> {
    if (!input.fromSharing) {
      await this.assertWritableFolder(input.folderId ?? null, {
        isSkill: Boolean(parseSkill(input.content)),
      })
    }
    const id = this.newId()
    const ts = this.now()
    const created = input.createdAt ?? input.updatedAt ?? ts
    const updated = Math.max(input.updatedAt ?? created, created)
    await this.db.transaction(async (tx) => {
      await tx.execute(
        `INSERT INTO notes
           (id, folder_id, type, daily_date, title, content, search_text, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.folderId ?? null,
          input.type ?? 'text',
          input.dailyDate ?? null,
          deriveTitle(input.content),
          input.content,
          toPlainText(input.content),
          created,
          updated,
        ],
      )
      await syncNoteAttachments(tx, id, input.content)
    })
    return this.getNoteOrThrow(id)
  }

  async getNote(id: string): Promise<Note | null> {
    const [row] = await this.db.query<NoteRow & { content: string }>(
      `SELECT ${SUMMARY_COLUMNS}, n.content AS body, n.content
         FROM notes n WHERE n.id = ? AND n.deleted_at IS NULL`,
      [id],
    )
    return row ? { ...toSummary(row), content: row.content } : null
  }

  /** Batch-loads live note summaries in the order of `ids` (skipping missing/deleted rows). */
  async getNoteSummaries(ids: readonly string[]): Promise<NoteSummary[]> {
    const unique = [...new Set(ids.filter(Boolean))]
    if (!unique.length) return []
    const rows = await this.db.query<NoteRow>(
      `SELECT ${SUMMARY_COLUMNS}, substr(n.content, 1, ${PREVIEW_CHARS}) AS body
         FROM notes n
        WHERE n.deleted_at IS NULL AND n.id IN (${unique.map(() => '?').join(',')})`,
      unique,
    )
    const byId = new Map(rows.map((r) => [r.id, toSummary(r)]))
    return unique.map((id) => byId.get(id)).filter((n): n is NoteSummary => Boolean(n))
  }

  private async getNoteOrThrow(id: string): Promise<Note> {
    const note = await this.getNote(id)
    if (!note) throw new Error(`Note ${id} not found`)
    return note
  }

  /**
   * Saves new content. No-op (and no timestamp bump) when the content is unchanged.
   *
   * `base` is the text the edit started from. If the stored text changed since (sync applied a
   * change from another device while the user was typing), the two edits are merged three-way. If
   * they touch the same lines, the edit being typed wins and the other version is kept as a
   * separate conflict copy, so nothing is lost.
   *
   * `editedAt`: when the text was written, for a text that was written elsewhere (a shared note's
   * server copy); the note's time is then that, not now.
   */
  async updateContent(
    id: string,
    content: string,
    opts: {
      base?: string
      editedAt?: number
      onConflictCopy?: () => void
      protect?: ProtectionChange
      protectedSharedState?: { sharedId: string; state: Uint8Array }
      fromAgent?: boolean
      historySource?: NoteRevisionSource
      historyAuthor?: string
    } & SharingWrite = {},
  ): Promise<Note> {
    if (!opts.fromSharing) {
      await this.assertWritableNote(id, { isSkill: Boolean(parseSkill(content)) })
    }
    let conflictCopy = false
    await this.db.transaction(async (tx) => {
      const [row] = await tx.query<{
        content: string
        folder_id: string | null
        edited_at: number | null
        updated_at: number
      }>(
        'SELECT content, folder_id, edited_at, updated_at FROM notes WHERE id = ? AND deleted_at IS NULL',
        [id],
      )
      if (!row) return
      if (
        row.content !== opts.base &&
        (opts.protect || (opts.fromAgent && containsProtectedReference(row.content)))
      ) {
        throw new Error('The note changed. Read it again before saving.')
      }
      let next = content
      if (opts.base !== undefined && row.content !== opts.base && row.content !== content) {
        const merged = merge3(content, opts.base, row.content)
        if (merged !== null) next = merged
        else {
          await this.insertConflictCopy(tx, id, row.content, row.folder_id)
          conflictCopy = true
        }
      }
      if (next === row.content) return
      const ts = this.now()
      await tx.execute(
        `UPDATE notes SET content = ?, title = ?, search_text = ?, updated_at = ?, dirty = 1, local_rev = local_rev + 1
          WHERE id = ?`,
        [next, deriveTitle(next), toPlainText(next), ts, id],
      )
      await syncNoteAttachments(tx, id, next)
      await recordRevision(tx, {
        noteId: id,
        previousContent: row.content,
        previousAt: Number(row.edited_at ?? row.updated_at),
        content: next,
        source:
          opts.historySource ?? (opts.fromSharing ? 'collab' : opts.fromAgent ? 'ai' : 'edit'),
        author: opts.historyAuthor,
        now: opts.editedAt ?? ts,
        newId: this.newId,
      })
      if (opts.protect) await scrubProtectedCopies(tx, id, opts.protect)
      else if (opts.fromSharing && containsProtectedReference(next)) {
        for (const protection of receivedProtection(row.content, next)) {
          await scrubProtectedCopies(tx, id, protection, false)
        }
      }
      if (opts.protectedSharedState) {
        const { sharedId, state } = opts.protectedSharedState
        const result = await tx.execute(
          "UPDATE shared_docs SET state = ?, projected = ?, dirty = 1 WHERE shared_id = ? AND role IN ('owner', 'admin', 'edit')",
          [state, next, sharedId],
        )
        if (!result.rowsAffected) throw new ReadOnlyError()
      }
      // Set after the text, so the trigger (which fills in edited_at when a writer leaves it as it
      // was) cannot take it back to now. A note is not made after its text was written.
      if (opts.editedAt !== undefined && next === content)
        await tx.execute(
          'UPDATE notes SET edited_at = ?, created_at = min(created_at, ?) WHERE id = ?',
          [opts.editedAt, opts.editedAt, id],
        )
    })
    if (conflictCopy) opts.onConflictCopy?.()
    return this.getNoteOrThrow(id)
  }

  private async insertConflictCopy(
    tx: Tx,
    noteId: string,
    content: string,
    folderId: string | null,
  ) {
    const id = this.newId()
    const ts = this.now()
    const text = `${this.conflictHeading(ts)}\n\n${content}`
    await tx.execute(
      'INSERT OR REPLACE INTO sync_conflicts (copy_id, note_id, created_at) VALUES (?, ?, ?)',
      [id, noteId, ts],
    )
    await tx.execute(
      `INSERT INTO notes (id, folder_id, type, title, content, search_text, created_at, updated_at)
       VALUES (?, ?, 'text', ?, ?, ?, ?, ?)`,
      [id, folderId, deriveTitle(text), text, toPlainText(text), ts, ts],
    )
    await syncNoteAttachments(tx, id, text)
  }

  async moveNote(id: string, folderId: string | null): Promise<void> {
    const [existing] = await this.db.query<{ content: string; folder_id: string | null }>(
      'SELECT content, folder_id FROM notes WHERE id = ? AND deleted_at IS NULL',
      [id],
    )
    const isSkill = Boolean(existing && parseSkill(existing.content))
    await this.assertWritableNote(id, { isSkill })
    await this.assertWritableFolder(folderId, { isSkill })
    const ts = this.now()
    await this.db.transaction(async (tx) => {
      await tx.execute(
        `UPDATE notes SET folder_id = ?, updated_at = ?, dirty = 1, local_rev = local_rev + 1
          WHERE id = ? AND deleted_at IS NULL AND folder_id IS NOT ?`,
        [folderId, ts, id, folderId],
      )
      if (existing?.folder_id && existing.folder_id !== folderId) {
        await tx.execute('DELETE FROM note_folders WHERE note_id = ? AND folder_id = ?', [
          id,
          existing.folder_id,
        ])
      }
      if (folderId) {
        await tx.execute(
          `INSERT OR IGNORE INTO note_folders (note_id, folder_id, created_at) VALUES (?, ?, ?)`,
          [id, folderId, ts],
        )
      }
    })
  }

  /** Returns all sidebar folder attachments for a note (primary `folder_id` + `note_folders`). */
  async listNoteFolders(noteId: string): Promise<NoteFolderLink[]> {
    const [note] = await this.db.query<{ folder_id: string | null; created_at: number }>(
      'SELECT folder_id, created_at FROM notes WHERE id = ? AND deleted_at IS NULL',
      [noteId],
    )
    if (!note) return []
    const rows = await this.db.query<{ folder_id: string; created_at: number }>(
      `SELECT nf.folder_id, nf.created_at
         FROM note_folders nf
         JOIN folders f ON f.id = nf.folder_id AND f.deleted_at IS NULL
        WHERE nf.note_id = ?
        ORDER BY nf.created_at ASC`,
      [noteId],
    )
    const map = new Map<string, number>()
    if (note.folder_id) map.set(note.folder_id, Number(note.created_at))
    for (const r of rows) map.set(r.folder_id, Number(r.created_at))
    return [...map.entries()].map(([folderId, createdAt]) => ({ folderId, createdAt }))
  }

  /**
   * Replaces the full set of sidebar folders attached to a skill or link.
   * Keeps the current primary `notes.folder_id` if still present, otherwise promotes the first
   * attached folder (or null when empty), and preserves `created_at` timestamps for existing links.
   */
  async setNoteFolders(noteId: string, folderIds: string[]): Promise<void> {
    const unique = [...new Set(folderIds.filter(Boolean))]
    const [existing] = await this.db.query<{ content: string; folder_id: string | null }>(
      'SELECT content, folder_id FROM notes WHERE id = ? AND deleted_at IS NULL',
      [noteId],
    )
    if (!existing) return
    const isSkill = Boolean(parseSkill(existing.content))
    await this.assertWritableNote(noteId, { isSkill })
    for (const fid of unique) {
      await this.assertWritableFolder(fid, { isSkill })
    }
    const nextPrimary =
      existing.folder_id && unique.includes(existing.folder_id)
        ? existing.folder_id
        : (unique[0] ?? null)
    if (nextPrimary !== existing.folder_id) {
      await this.assertWritableFolder(nextPrimary, { isSkill })
    }
    const ts = this.now()
    await this.db.transaction(async (tx) => {
      if (nextPrimary !== existing.folder_id) {
        await tx.execute(
          `UPDATE notes SET folder_id = ?, updated_at = ?, dirty = 1, local_rev = local_rev + 1
            WHERE id = ? AND deleted_at IS NULL`,
          [nextPrimary, ts, noteId],
        )
      }
      if (!unique.length) {
        await tx.execute('DELETE FROM note_folders WHERE note_id = ?', [noteId])
      } else {
        const placeholders = unique.map(() => '?').join(',')
        await tx.execute(
          `DELETE FROM note_folders WHERE note_id = ? AND folder_id NOT IN (${placeholders})`,
          [noteId, ...unique],
        )
        for (const fid of unique) {
          await tx.execute(
            `INSERT OR IGNORE INTO note_folders (note_id, folder_id, created_at) VALUES (?, ?, ?)`,
            [noteId, fid, ts],
          )
        }
      }
    })
  }

  /**
   * Pins a note to the top of Home and its folder, or unpins it. Not an edit: `updated_at` stays,
   * so the note keeps its place among recent notes once unpinned.
   */
  async setPinned(id: string, pinned: boolean): Promise<void> {
    const ts = this.now()
    await this.db.execute(
      `UPDATE notes SET pinned_at = ?, pin_updated_at = ?, dirty = 1, local_rev = local_rev + 1
        WHERE id = ? AND deleted_at IS NULL AND (pinned_at IS NULL) = ?`,
      [pinned ? ts : null, ts, id, pinned ? 1 : 0],
    )
  }

  /** Soft delete: the row stays for sync and undo. */
  async deleteNote(id: string, opts: SharingWrite = {}): Promise<void> {
    if (!opts.fromSharing) await this.assertWritableNote(id)
    const ts = this.now()
    await this.db.transaction(async (tx) => {
      await tx.execute(
        `UPDATE notes SET deleted_at = ?, updated_at = ?, indexed_at = NULL, indexed_hash = NULL, dirty = 1, local_rev = local_rev + 1
          WHERE id = ? AND deleted_at IS NULL`,
        [ts, ts, id],
      )
      await tx.execute('DELETE FROM chunks WHERE note_id = ?', [id])
    })
  }

  /** Throws ReadOnlyError for a note (or folder skill) this account may not modify. */
  async assertWritableNote(id: string, opts: { isSkill?: boolean } = {}): Promise<void> {
    const [row] = await this.db.query<{
      role: string
      folder_shared_id: string | null
      content: string
    }>(
      `SELECT d.role, d.folder_shared_id, n.content
         FROM notes n JOIN shared_docs d ON d.shared_id = n.shared_id
        WHERE n.id = ?`,
      [id],
    )
    if (!row) return
    if (row.role === 'view') throw new ReadOnlyError()
    const isSkill = opts.isSkill || Boolean(parseSkill(row.content))
    if (isSkill && row.role === 'edit' && row.folder_shared_id) throw new ReadOnlyError()
  }

  /** Throws ReadOnlyError for a folder (or one inside it) where this account may not write. */
  async assertWritableFolder(id: string | null, opts: { isSkill?: boolean } = {}): Promise<void> {
    if (!id) return
    const [row] = await this.db.query<{ role: string }>(
      `WITH RECURSIVE up(id, parent_id) AS (
          SELECT id, parent_id FROM folders WHERE id = ?
          UNION SELECT f.id, f.parent_id FROM folders f JOIN up ON f.id = up.parent_id)
        SELECT s.role FROM shared_folders s JOIN up ON s.folder_id = up.id LIMIT 1`,
      [id],
    )
    if (!row) return
    if (row.role === 'view') throw new ReadOnlyError()
    if (opts.isSkill && row.role === 'edit') throw new ReadOnlyError()
  }

  async restoreNote(id: string): Promise<void> {
    await this.assertWritableNote(id)
    await this.db.execute(
      `UPDATE notes SET deleted_at = NULL, updated_at = ?, dirty = 1, local_rev = local_rev + 1
        WHERE id = ? AND deleted_at IS NOT NULL`,
      [this.now(), id],
    )
  }

  /**
   * Keyset-paginated so infinite scroll stays stable while notes change. Newest edit first by
   * default; `created` puts the newest note first, `title` goes A to Z with untitled notes last.
   */
  async listNotes(
    opts: { filter?: NoteFilter; sort?: NoteSort; cursor?: NoteCursor | null; limit?: number } = {},
  ): Promise<NotePage> {
    const limit = Math.min(Math.max(opts.limit ?? 30, 1), 200)
    const sort = opts.sort ?? 'edited'
    const { cte, where, params } = filterSql(opts.filter ?? {})
    // Untitled notes sort after every title: a key that is never below a real one.
    const titleKey = `CASE WHEN n.title = '' THEN char(1114111) ELSE lower(n.title) END`
    const key = sort === 'title' ? titleKey : sort === 'created' ? 'n.created_at' : 'n.edited_at'
    const [before, order] = sort === 'title' ? ['>', 'ASC'] : ['<', 'DESC']
    if (opts.cursor) {
      where.push(`(${key} ${before} ? OR (${key} = ? AND n.id ${before} ?))`)
      params.push(opts.cursor.key, opts.cursor.key, opts.cursor.id)
    }
    const rows = await this.db.query<NoteRow & { sort_key: number | string }>(
      `${cte}SELECT ${SUMMARY_COLUMNS}, substr(n.content, 1, ${PREVIEW_CHARS}) AS body, ${key} AS sort_key
         FROM notes n WHERE ${where.join(' AND ')}
        ORDER BY ${key} ${order}, n.id ${order} LIMIT ?`,
      [...params, limit + 1],
    )
    const items = rows.slice(0, limit).map(toSummary)
    const last = rows[limit - 1]
    return {
      items,
      nextCursor: rows.length > limit && last ? { key: last.sort_key, id: last.id } : null,
    }
  }

  async search(
    input: string,
    opts: { limit?: number; filter?: NoteFilter } = {},
  ): Promise<SearchHit[]> {
    const match = buildFtsQuery(input)
    if (!match) return []
    const { cte, where, params } = filterSql(opts.filter ?? {})
    const cteParams = opts.filter?.folderId ? [opts.filter.folderId] : []
    const whereParams = opts.filter?.folderId ? params.slice(1) : params
    const rows = await this.db.query<NoteRow & { snip: string }>(
      `${cte}SELECT ${SUMMARY_COLUMNS}, substr(n.content, 1, ${PREVIEW_CHARS}) AS body,
              snippet(notes_fts, 1, '${MARK_START}', '${MARK_END}', '…', 12) AS snip
         FROM notes_fts JOIN notes n ON n.rowid = notes_fts.rowid
        WHERE notes_fts MATCH ? AND ${where.join(' AND ')}
        ORDER BY bm25(notes_fts, 4.0, 1.0), n.edited_at DESC
        LIMIT ?`,
      [...cteParams, match, ...whereParams, opts.limit ?? 20],
    )
    const hits = rows.map((row) => ({ note: toSummary(row), snippet: row.snip ?? '' }))
    // Then notes whose images say it (text read on this device), after those that say it in words.
    const limit = opts.limit ?? 20
    if (hits.length >= limit) return hits
    const seen = new Set(hits.map((h) => h.note.id))
    const pictured = (
      await new ImageTexts(this.db).matchNotes(match, {
        limit,
        mark: [MARK_START, MARK_END],
      })
    ).filter((m) => !seen.has(m.noteId))
    if (!pictured.length) return hits
    const extra = await this.db.query<NoteRow>(
      `${cte}SELECT ${SUMMARY_COLUMNS}, substr(n.content, 1, ${PREVIEW_CHARS}) AS body
         FROM notes n
        WHERE n.id IN (${pictured.map(() => '?').join(',')}) AND ${where.join(' AND ')}`,
      [...cteParams, ...pictured.map((m) => m.noteId), ...whereParams],
    )
    const byId = new Map(extra.map((r) => [r.id, r]))
    for (const m of pictured) {
      const row = byId.get(m.noteId)
      if (row && hits.length < limit) hits.push({ note: toSummary(row), snippet: m.snippet })
    }
    return hits
  }

  /**
   * The daily note for a local date (`YYYY-MM-DD`), created from `template` on first open.
   * Safe to call concurrently: the unique index keeps one note per day.
   */
  /** Content of every live note (for duplicate checks on import). */
  async allContents(): Promise<string[]> {
    const rows = await this.db.query<{ content: string }>(
      'SELECT content FROM notes WHERE deleted_at IS NULL',
    )
    return rows.map((r) => r.content)
  }

  async hasDaily(date: string): Promise<boolean> {
    return (await this.findDaily(date)) !== null
  }

  async getOrCreateDaily(date: string, template: () => string): Promise<Note> {
    const existing = await this.findDaily(date)
    if (existing) return existing
    try {
      const note = await this.createNote({ content: template(), type: 'daily', dailyDate: date })
      return (await this.addRecurringTasks(note.id)) ?? note
    } catch (err) {
      const raced = await this.findDaily(date)
      if (raced) return raced
      throw err
    }
  }

  /**
   * Adds the repeating tasks due on a daily note's date (see recurrence.ts) that it does not have
   * yet. Returns the updated note, or null when nothing was added.
   */
  async addRecurringTasks(noteId: string): Promise<Note | null> {
    const note = await this.getNote(noteId)
    if (!note?.dailyDate) return null
    const earlier = await this.db.query<{ content: string }>(
      `SELECT content FROM notes WHERE type = 'daily' AND daily_date < ? AND deleted_at IS NULL
        ORDER BY daily_date DESC LIMIT 120`,
      [note.dailyDate],
    )
    const due = dueRecurringTasks(
      earlier.map((r) => r.content),
      note.dailyDate,
    )
    const next = addTasks(note.content, due)
    if (next === note.content) return null
    return this.updateContent(note.id, next, { base: note.content })
  }

  /**
   * Carries a changed repeat of task `text` (set in the daily note of `date`) into the daily notes
   * after it that exist already. Returns the notes that changed.
   */
  async applyRecurrence(date: string, text: string, rule: Recurrence | null): Promise<Note[]> {
    const rows = await this.db.query<{
      id: string
      daily_date: string
      content: string
      edited_at: number | null
      updated_at: number
    }>(
      `SELECT id, daily_date, content, edited_at, updated_at FROM notes
        WHERE type = 'daily' AND daily_date > ? AND deleted_at IS NULL
        ORDER BY daily_date LIMIT 400`,
      [date],
    )
    const updates: { id: string; prev: string; prevAt: number; next: string }[] = []
    for (const r of rows) {
      if (!r.daily_date) continue
      const next = applyTaskRule(r.content, r.daily_date, text, rule)
      if (next !== r.content) {
        updates.push({
          id: r.id,
          prev: r.content,
          prevAt: Number(r.edited_at ?? r.updated_at),
          next,
        })
      }
    }
    if (!updates.length) return []
    const ts = this.now()
    await this.db.transaction(async (tx) => {
      for (const u of updates) {
        await tx.execute(
          `UPDATE notes SET content = ?, title = ?, search_text = ?, updated_at = ?, dirty = 1, local_rev = local_rev + 1
            WHERE id = ? AND deleted_at IS NULL`,
          [u.next, deriveTitle(u.next), toPlainText(u.next), ts, u.id],
        )
        await syncNoteAttachments(tx, u.id, u.next)
        await recordRevision(tx, {
          noteId: u.id,
          previousContent: u.prev,
          previousAt: u.prevAt,
          content: u.next,
          source: 'edit',
          now: ts,
          newId: this.newId,
        })
      }
    })
    const changed: Note[] = []
    for (const u of updates) {
      const n = await this.getNote(u.id)
      if (n) changed.push(n)
    }
    return changed
  }

  /** The nearest daily note before or after `date` (YYYY-MM-DD) that exists. */
  async adjacentDaily(
    date: string,
    direction: 'before' | 'after',
  ): Promise<{ id: string; dailyDate: string } | null> {
    const [row] = await this.db.query<{ id: string; daily_date: string }>(
      direction === 'before'
        ? `SELECT id, daily_date FROM notes WHERE type = 'daily' AND daily_date < ?
             AND deleted_at IS NULL ORDER BY daily_date DESC LIMIT 1`
        : `SELECT id, daily_date FROM notes WHERE type = 'daily' AND daily_date > ?
             AND deleted_at IS NULL ORDER BY daily_date ASC LIMIT 1`,
      [date],
    )
    return row ? { id: row.id, dailyDate: row.daily_date } : null
  }

  /**
   * Earlier daily notes strictly before `date` (YYYY-MM-DD) that still have unfinished tasks,
   * returned oldest first. Bounded by `since` and `limit` so ancient abandoned notes don't pile up.
   */
  async earlierDailyWithOpenTasks(
    date: string,
    opts: { since?: string; limit?: number } = {},
  ): Promise<{ id: string; dailyDate: string; tasks: DailyTask[] }[]> {
    const limit = opts.limit ?? 30
    const rows = opts.since
      ? await this.db.query<{ id: string; daily_date: string; content: string }>(
          `SELECT id, daily_date, content FROM notes
            WHERE type = 'daily' AND daily_date < ? AND daily_date >= ? AND deleted_at IS NULL
              AND shared_id IS NULL
            ORDER BY daily_date DESC LIMIT ?`,
          [date, opts.since, limit],
        )
      : await this.db.query<{ id: string; daily_date: string; content: string }>(
          `SELECT id, daily_date, content FROM notes
            WHERE type = 'daily' AND daily_date < ? AND deleted_at IS NULL
              AND shared_id IS NULL
            ORDER BY daily_date DESC LIMIT ?`,
          [date, limit],
        )
    const out: { id: string; dailyDate: string; tasks: DailyTask[] }[] = []
    for (const row of rows) {
      const tasks = openTaskItems(row.content)
      if (tasks.length) out.push({ id: row.id, dailyDate: row.daily_date, tasks })
    }
    return out.reverse()
  }

  private async findDaily(date: string): Promise<Note | null> {
    const [row] = await this.db.query<{ id: string }>(
      'SELECT id FROM notes WHERE daily_date = ? AND deleted_at IS NULL',
      [date],
    )
    return row ? this.getNote(row.id) : null
  }

  async counts(): Promise<Counts> {
    const [row] = await this.db.query<{
      all: number
      inbox: number
      daily: number
      links: number
      skills: number
    }>(
      `SELECT count(*) AS "all",
              coalesce(sum(n.folder_id IS NULL), 0) AS inbox,
              coalesce(sum(n.type = 'daily'), 0) AS daily,
              coalesce(sum(${LINK_SQL} AND NOT ${SKILL_SQL}), 0) AS links,
              coalesce(sum(${SKILL_SQL}), 0) AS skills
         FROM notes n WHERE n.deleted_at IS NULL`,
    )
    return {
      all: Number(row?.all ?? 0),
      inbox: Number(row?.inbox ?? 0),
      daily: Number(row?.daily ?? 0),
      links: Number(row?.links ?? 0),
      skills: Number(row?.skills ?? 0),
    }
  }

  /** The sidebar and list header share one query, and one IPC round trip on desktop. */
  async navigation(): Promise<{ counts: Counts; folders: Folder[] }> {
    const rows = await this.db.query<
      FolderRow & { all: number; inbox: number; daily: number; links: number; skills: number }
    >(
      `${FOLDER_COUNTS_CTE}
       SELECT ${FOLDER_COLUMNS}, totals.* FROM (
         SELECT count(*) AS "all", coalesce(sum(n.folder_id IS NULL), 0) AS inbox,
                coalesce(sum(n.type = 'daily'), 0) AS daily,
                coalesce(sum(${LINK_SQL} AND NOT ${SKILL_SQL}), 0) AS links,
                coalesce(sum(${SKILL_SQL}), 0) AS skills
           FROM notes n WHERE n.deleted_at IS NULL
       ) totals
       LEFT JOIN folders f ON f.deleted_at IS NULL
       LEFT JOIN folder_counts fc ON fc.folder_id = f.id
       LEFT JOIN shared_folders sf ON sf.folder_id = f.id
       LEFT JOIN folder_order fo ON fo.folder_key = COALESCE(sf.shared_id, f.id)
       ORDER BY COALESCE(fo.sort, f.sort), f.name COLLATE NOCASE`,
    )
    const row = rows[0]
    return {
      counts: {
        all: Number(row?.all ?? 0),
        inbox: Number(row?.inbox ?? 0),
        daily: Number(row?.daily ?? 0),
        links: Number(row?.links ?? 0),
        skills: Number(row?.skills ?? 0),
      },
      // A LEFT JOIN still returns the aggregate row when there are no folders.
      folders: foldersFromRows(rows.filter((r) => r.id !== null)),
    }
  }

  /** Counts of notes, links, and skills inside a folder subtree (to show kind chips only when 2+ kinds exist). */
  async folderKinds(folderId: string): Promise<FolderKindCounts> {
    const [row] = await this.db.query<{ notes: number; links: number; skills: number }>(
      `WITH RECURSIVE sub(id) AS (
         SELECT ? UNION SELECT f.id FROM folders f JOIN sub ON f.parent_id = sub.id
           WHERE f.deleted_at IS NULL
       )
       SELECT coalesce(sum(NOT ${LINK_SQL} AND NOT ${SKILL_SQL}), 0) AS notes,
              coalesce(sum(${LINK_SQL} AND NOT ${SKILL_SQL}), 0) AS links,
              coalesce(sum(${SKILL_SQL}), 0) AS skills
         FROM notes n
        WHERE n.deleted_at IS NULL
          AND (n.folder_id IN (SELECT id FROM sub)
               OR EXISTS (SELECT 1 FROM note_folders nf WHERE nf.note_id = n.id AND nf.folder_id IN (SELECT id FROM sub)))`,
      [folderId],
    )
    return {
      notes: Number(row?.notes ?? 0),
      links: Number(row?.links ?? 0),
      skills: Number(row?.skills ?? 0),
    }
  }

  /** Counts of personal vs shared items in the Links or Skills section (to show chips only when shared items exist). */
  async sectionOwnership(
    section: 'links' | 'skills',
    folderId?: string,
  ): Promise<{ personal: number; shared: number }> {
    const kindSql = section === 'skills' ? SKILL_SQL : `${LINK_SQL} AND NOT ${SKILL_SQL}`
    const params: SqlValue[] = []
    let cte = ''
    let folderSql = ''
    if (folderId) {
      cte = `WITH RECURSIVE sub(id) AS (
        SELECT ? UNION SELECT f.id FROM folders f JOIN sub ON f.parent_id = sub.id
          WHERE f.deleted_at IS NULL
      ) `
      folderSql = ` AND (n.folder_id IN (SELECT id FROM sub)
        OR EXISTS (SELECT 1 FROM note_folders nf WHERE nf.note_id = n.id AND nf.folder_id IN (SELECT id FROM sub)))`
      params.push(folderId)
    }
    const isSharedExpr = `(n.shared_id IS NOT NULL OR EXISTS (SELECT 1 FROM note_folders nf JOIN shared_folders sf ON sf.folder_id = nf.folder_id WHERE nf.note_id = n.id))`
    const [row] = await this.db.query<{ personal: number; shared: number }>(
      `${cte}SELECT coalesce(sum(NOT ${isSharedExpr}), 0) AS personal,
              coalesce(sum(${isSharedExpr}), 0) AS shared
         FROM notes n WHERE n.deleted_at IS NULL AND ${kindSql}${folderSql}`,
      params,
    )
    return {
      personal: Number(row?.personal ?? 0),
      shared: Number(row?.shared ?? 0),
    }
  }

  /** Folders that hold saved links, with how many (the topics of the Links list). */
  async linkFolders(): Promise<{ folderId: string | null; count: number }[]> {
    const rows = await this.db.query<{ folder_id: string | null; cnt: number }>(
      `SELECT n.folder_id, count(*) AS cnt FROM notes n
        WHERE n.deleted_at IS NULL AND ${LINK_SQL} AND NOT ${SKILL_SQL}
        GROUP BY n.folder_id ORDER BY cnt DESC`,
    )
    return rows.map((r) => ({ folderId: r.folder_id, count: Number(r.cnt) }))
  }

  // ── Personal Link Folders (Links module only) ──────────────────────────────

  async listLinkFolders(): Promise<LinkFolder[]> {
    const rows = await this.db.query<{
      id: string
      name: string
      sort: number
      link_count: number
    }>(
      `WITH link_counts(link_folder_id, cnt) AS (
         SELECT lfi.link_folder_id, count(*) AS cnt
           FROM link_folder_items lfi
           JOIN notes n ON COALESCE(n.shared_id, n.id) = lfi.note_id
          WHERE lfi.link_folder_id IS NOT NULL
            AND n.deleted_at IS NULL
            AND ${LINK_SQL} AND NOT ${SKILL_SQL}
          GROUP BY lfi.link_folder_id
       )
       SELECT lf.id, lf.name, lf.sort, COALESCE(lc.cnt, 0) AS link_count
         FROM link_folders lf
         LEFT JOIN link_counts lc ON lc.link_folder_id = lf.id
        WHERE lf.deleted_at IS NULL
        ORDER BY lf.sort ASC, lf.name COLLATE NOCASE ASC`,
    )
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      sort: Number(r.sort),
      linkCount: Number(r.link_count),
    }))
  }

  async createLinkFolder(name: string): Promise<LinkFolder> {
    const clean = name.trim()
    if (!clean) throw new Error('Folder name is empty')
    const id = this.newId()
    const ts = this.now()
    const [max] = await this.db.query<{ m: number | null }>(
      'SELECT max(sort) AS m FROM link_folders WHERE deleted_at IS NULL',
    )
    const sort = Number(max?.m ?? 0) + 1
    await this.db.execute(
      `INSERT INTO link_folders (id, name, sort, created_at, updated_at, sync_version, dirty, local_rev)
       VALUES (?, ?, ?, ?, ?, 0, 1, 1)`,
      [id, clean, sort, ts, ts],
    )
    return { id, name: clean, sort, linkCount: 0 }
  }

  async renameLinkFolder(id: string, name: string): Promise<void> {
    const clean = name.trim()
    if (!clean) throw new Error('Folder name is empty')
    await this.db.execute(
      `UPDATE link_folders
          SET name = ?, updated_at = ?, dirty = 1, local_rev = local_rev + 1
        WHERE id = ? AND deleted_at IS NULL AND name IS NOT ?`,
      [clean, this.now(), id, clean],
    )
  }

  async reorderLinkFolders(orderedIds: string[]): Promise<void> {
    if (!orderedIds.length) return
    const ts = this.now()
    await this.db.transaction(async (tx) => {
      for (let i = 0; i < orderedIds.length; i++) {
        const id = orderedIds[i]
        if (!id) continue
        await tx.execute(
          `UPDATE link_folders
              SET sort = ?, updated_at = ?, dirty = 1, local_rev = local_rev + 1
            WHERE id = ? AND deleted_at IS NULL AND sort IS NOT ?`,
          [i + 1, ts, id, i + 1],
        )
      }
    })
  }

  async setNoteLinkFolder(noteId: string, linkFolderId: string | null): Promise<void> {
    const [noteRow] = await this.db.query<{ key: string }>(
      'SELECT COALESCE(shared_id, id) AS key FROM notes WHERE id = ?',
      [noteId],
    )
    const key = noteRow?.key ?? noteId
    const ts = this.now()
    if (!linkFolderId) {
      await this.db.execute(
        `UPDATE link_folder_items
            SET link_folder_id = NULL, updated_at = ?, dirty = 1, local_rev = local_rev + 1
          WHERE note_id = ? AND link_folder_id IS NOT NULL`,
        [ts, key],
      )
      return
    }
    await this.db.execute(
      `INSERT INTO link_folder_items (note_id, link_folder_id, updated_at, sync_version, dirty, local_rev)
       VALUES (?, ?, ?, 0, 1, 1)
       ON CONFLICT (note_id) DO UPDATE SET
         link_folder_id = excluded.link_folder_id,
         updated_at = excluded.updated_at,
         dirty = 1,
         local_rev = link_folder_items.local_rev + 1`,
      [key, linkFolderId, ts],
    )
  }

  /**
   * Soft-deletes a personal link folder and soft-deletes its writable links (view-only shared links
   * are left untouched and fall back to Personal). Never touches sidebar workspace folders or notes.
   */
  async deleteLinkFolder(id: string): Promise<{ deletedLinks: number }> {
    const ts = this.now()
    return this.db.transaction(async (tx) => {
      const linkRows = await tx.query<{ id: string; role: string | null }>(
        `SELECT n.id, (SELECT d.role FROM shared_docs d WHERE d.shared_id = n.shared_id) AS role
           FROM link_folder_items lfi
           JOIN notes n ON COALESCE(n.shared_id, n.id) = lfi.note_id
          WHERE lfi.link_folder_id = ?
            AND n.deleted_at IS NULL
            AND ${LINK_SQL} AND NOT ${SKILL_SQL}`,
        [id],
      )
      let deletedLinks = 0
      for (const r of linkRows) {
        if (r.role === 'view') continue
        await tx.execute(
          `UPDATE notes SET deleted_at = ?, updated_at = ?, indexed_at = NULL, indexed_hash = NULL, dirty = 1, local_rev = local_rev + 1
            WHERE id = ? AND deleted_at IS NULL`,
          [ts, ts, r.id],
        )
        await tx.execute('DELETE FROM chunks WHERE note_id = ?', [r.id])
        deletedLinks++
      }
      await tx.execute(
        `UPDATE link_folder_items
            SET link_folder_id = NULL, updated_at = ?, dirty = 1, local_rev = local_rev + 1
          WHERE link_folder_id = ?`,
        [ts, id],
      )
      await tx.execute(
        `UPDATE link_folders
            SET deleted_at = ?, updated_at = ?, dirty = 1, local_rev = local_rev + 1
          WHERE id = ? AND deleted_at IS NULL`,
        [ts, ts, id],
      )
      return { deletedLinks }
    })
  }

  // ── Folders ────────────────────────────────────────────────────────────────

  async listFolders(): Promise<Folder[]> {
    const rows = await this.db.query<FolderRow>(
      `${FOLDER_COUNTS_CTE}
       SELECT ${FOLDER_COLUMNS}
         FROM folders f
         LEFT JOIN folder_counts fc ON fc.folder_id = f.id
         LEFT JOIN shared_folders sf ON sf.folder_id = f.id
         LEFT JOIN folder_order fo ON fo.folder_key = COALESCE(sf.shared_id, f.id)
        WHERE f.deleted_at IS NULL
        ORDER BY COALESCE(fo.sort, f.sort), f.name COLLATE NOCASE`,
    )
    return foldersFromRows(rows)
  }

  async createFolder(name: string, parentId: string | null = null): Promise<Folder> {
    await this.assertWritableFolder(parentId)
    const clean = name.trim()
    if (!clean) throw new Error('Folder name is empty')
    const id = this.newId()
    const ts = this.now()
    const [max] = await this.db.query<{ m: number | null }>(
      `SELECT max(COALESCE(fo.sort, f.sort)) AS m
         FROM folders f
         LEFT JOIN shared_folders sf ON sf.folder_id = f.id
         LEFT JOIN folder_order fo ON fo.folder_key = COALESCE(sf.shared_id, f.id)
        WHERE f.parent_id IS ? AND f.deleted_at IS NULL`,
      [parentId],
    )
    const sort = Number(max?.m ?? 0) + 1
    // Inside someone else's shared folder: part of their folder, not of this account's own.
    const [parent] = parentId
      ? await this.db.query<{ shared_id: string | null }>(
          'SELECT shared_id FROM folders WHERE id = ?',
          [parentId],
        )
      : []
    await this.db.execute(
      `INSERT INTO folders (id, parent_id, name, sort, created_at, updated_at, shared_id, dirty)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, parentId, clean, sort, ts, ts, parent?.shared_id ?? null, parent?.shared_id ? 0 : 1],
    )
    return { id, parentId, name: clean, sort, noteCount: 0, shared: null, access: null }
  }

  async renameFolder(id: string, name: string): Promise<void> {
    await this.assertWritableFolder(id)
    const clean = name.trim()
    if (!clean) throw new Error('Folder name is empty')
    await this.db.execute(
      `UPDATE folders SET name = ?, updated_at = ?,
              dirty = CASE WHEN shared_id IS NULL THEN 1 ELSE 0 END, local_rev = local_rev + 1
        WHERE id = ? AND name IS NOT ?`,
      [clean, this.now(), id, clean],
    )
  }

  /**
   * Moves a folder to a new parent (`null` = root) and optionally updates explicit per-account
   * sibling order in the same transaction. Enforces cycle prevention, write permissions, and
   * shared-folder boundaries (personal folders stay personal; subfolders of a shared folder stay
   * within that same shared folder so private notes are never accidentally shared).
   */
  async moveFolder(id: string, parentId: string | null, orderedIds?: string[]): Promise<void> {
    if (id === parentId) throw new Error('Cannot move folder into itself')
    await this.assertWritableFolder(id)
    await this.assertWritableFolder(parentId)
    const [folder] = await this.db.query<{
      id: string
      parent_id: string | null
      shared_id: string | null
    }>('SELECT id, parent_id, shared_id FROM folders WHERE id = ? AND deleted_at IS NULL', [id])
    if (!folder) throw new Error(`Folder ${id} not found`)

    // Root shared folders stay top-level (they can be reordered via `reorderFolders`).
    const [isSharedRoot] = await this.db.query<{ folder_id: string }>(
      'SELECT folder_id FROM shared_folders WHERE folder_id = ?',
      [id],
    )
    if (isSharedRoot && parentId !== null) {
      throw new Error('Cannot move a shared folder inside another folder')
    }

    if (parentId !== null) {
      const [target] = await this.db.query<{ id: string }>(
        'SELECT id FROM folders WHERE id = ? AND deleted_at IS NULL',
        [parentId],
      )
      if (!target) throw new Error(`Target folder ${parentId} not found`)

      // Cycle check: target cannot be a descendant of `id`.
      const [cycle] = await this.db.query<{ id: string }>(
        `WITH RECURSIVE up(id, parent_id) AS (
            SELECT id, parent_id FROM folders WHERE id = ?
            UNION SELECT f.id, f.parent_id FROM folders f JOIN up ON f.id = up.parent_id)
          SELECT id FROM up WHERE id = ? LIMIT 1`,
        [parentId, id],
      )
      if (cycle) throw new Error('Cannot move a folder into its own subfolder')
    }

    // Enforce shared-folder boundary: personal <-> personal, or within the same shared folder.
    const sharedRootId = async (folderId: string | null): Promise<string | null> => {
      if (!folderId) return null
      const [row] = await this.db.query<{ shared_id: string }>(
        `WITH RECURSIVE up(id, parent_id) AS (
            SELECT id, parent_id FROM folders WHERE id = ?
            UNION SELECT f.id, f.parent_id FROM folders f JOIN up ON f.id = up.parent_id)
          SELECT s.shared_id FROM shared_folders s JOIN up ON s.folder_id = up.id LIMIT 1`,
        [folderId],
      )
      return row?.shared_id ?? null
    }
    const [sourceShared, targetShared] = await Promise.all([
      sharedRootId(id),
      sharedRootId(parentId),
    ])
    if (sourceShared !== targetShared) {
      throw new Error('Cannot move a folder across shared folder boundaries')
    }

    const ts = this.now()
    await this.db.transaction(async (tx) => {
      if (folder.parent_id !== parentId) {
        await tx.execute(
          `UPDATE folders SET parent_id = ?, updated_at = ?,
                  dirty = CASE WHEN shared_id IS NULL THEN 1 ELSE 0 END, local_rev = local_rev + 1
            WHERE id = ? AND deleted_at IS NULL`,
          [parentId, ts, id],
        )
      }

      if (orderedIds?.length) {
        for (let i = 0; i < orderedIds.length; i++) {
          const sibId = orderedIds[i]
          if (!sibId) continue
          const [row] = await tx.query<{
            id: string
            shared_id: string | null
            folder_key: string
          }>(
            `SELECT f.id, f.shared_id, COALESCE(sf.shared_id, f.id) AS folder_key
               FROM folders f
               LEFT JOIN shared_folders sf ON sf.folder_id = f.id
              WHERE f.id = ? AND f.deleted_at IS NULL`,
            [sibId],
          )
          if (!row) continue
          const sort = i + 1
          await tx.execute(
            `INSERT INTO folder_order (folder_key, sort, updated_at, sync_version, dirty, local_rev)
             VALUES (?, ?, ?, 0, 1, 1)
             ON CONFLICT (folder_key) DO UPDATE SET
               sort = excluded.sort,
               updated_at = excluded.updated_at,
               dirty = 1,
               local_rev = folder_order.local_rev + 1`,
            [row.folder_key, sort, ts],
          )
          if (row.shared_id === null) {
            await tx.execute(
              `UPDATE folders SET sort = ?, updated_at = ?, dirty = 1, local_rev = local_rev + 1
                WHERE id = ? AND deleted_at IS NULL AND shared_id IS NULL AND sort IS NOT ?`,
              [sort, ts, sibId, sort],
            )
          }
        }
      } else if (folder.parent_id !== parentId) {
        const [max] = await tx.query<{ m: number | null }>(
          `SELECT max(COALESCE(fo.sort, f.sort)) AS m
             FROM folders f
             LEFT JOIN shared_folders sf ON sf.folder_id = f.id
             LEFT JOIN folder_order fo ON fo.folder_key = COALESCE(sf.shared_id, f.id)
            WHERE f.parent_id IS ? AND f.id != ? AND f.deleted_at IS NULL`,
          [parentId, id],
        )
        const sort = Number(max?.m ?? 0) + 1
        const [row] = await tx.query<{ shared_id: string | null; folder_key: string }>(
          `SELECT f.shared_id, COALESCE(sf.shared_id, f.id) AS folder_key
             FROM folders f
             LEFT JOIN shared_folders sf ON sf.folder_id = f.id
            WHERE f.id = ? AND f.deleted_at IS NULL`,
          [id],
        )
        if (row) {
          await tx.execute(
            `INSERT INTO folder_order (folder_key, sort, updated_at, sync_version, dirty, local_rev)
             VALUES (?, ?, ?, 0, 1, 1)
             ON CONFLICT (folder_key) DO UPDATE SET
               sort = excluded.sort,
               updated_at = excluded.updated_at,
               dirty = 1,
               local_rev = folder_order.local_rev + 1`,
            [row.folder_key, sort, ts],
          )
          if (row.shared_id === null) {
            await tx.execute(
              `UPDATE folders SET sort = ?, updated_at = ?, dirty = 1, local_rev = local_rev + 1
                WHERE id = ? AND deleted_at IS NULL AND shared_id IS NULL AND sort IS NOT ?`,
              [sort, ts, id, sort],
            )
          }
        }
      }
    })
  }

  /**
   * Persists explicit sibling folder order (`sort = 1, 2, …`) for this account only.
   * Stored in `folder_order` keyed by canonical folder key (`COALESCE(sf.shared_id, f.id)`),
   * so reordering personal, shared, or view-only folders syncs across this user's devices
   * without affecting any other collaborator's sidebar order.
   */
  async reorderFolders(orderedIds: string[]): Promise<void> {
    if (!orderedIds.length) return
    const ts = this.now()
    await this.db.transaction(async (tx) => {
      for (let i = 0; i < orderedIds.length; i++) {
        const id = orderedIds[i]
        if (!id) continue
        const [row] = await tx.query<{
          id: string
          shared_id: string | null
          folder_key: string
        }>(
          `SELECT f.id, f.shared_id, COALESCE(sf.shared_id, f.id) AS folder_key
             FROM folders f
             LEFT JOIN shared_folders sf ON sf.folder_id = f.id
            WHERE f.id = ? AND f.deleted_at IS NULL`,
          [id],
        )
        if (!row) continue
        const sort = i + 1
        await tx.execute(
          `INSERT INTO folder_order (folder_key, sort, updated_at, sync_version, dirty, local_rev)
           VALUES (?, ?, ?, 0, 1, 1)
           ON CONFLICT (folder_key) DO UPDATE SET
             sort = excluded.sort,
             updated_at = excluded.updated_at,
             dirty = 1,
             local_rev = folder_order.local_rev + 1`,
          [row.folder_key, sort, ts],
        )
        // Personal folders also update `folders.sort` for backward compatibility with older servers;
        // shared member folders (`shared_id IS NOT NULL`) never touch `folders` or shared layout.
        if (row.shared_id === null) {
          await tx.execute(
            `UPDATE folders SET sort = ?, updated_at = ?, dirty = 1, local_rev = local_rev + 1
              WHERE id = ? AND deleted_at IS NULL AND shared_id IS NULL AND sort IS NOT ?`,
            [sort, ts, id, sort],
          )
        }
      }
    })
  }

  /**
   * Deletes all saved link notes inside a folder (and its subfolders) without touching regular
   * notes or skills. If the folder has no remaining non-link notes or subfolders, deletes the
   * folder too. Returns how many links were deleted and whether the folder itself was removed.
   */
  async deleteFolderLinks(id: string): Promise<{ deletedLinks: number; removedFolder: boolean }> {
    await this.assertWritableFolder(id)
    const ts = this.now()
    return this.db.transaction(async (tx) => {
      const subtree = `WITH RECURSIVE sub(id) AS (
          SELECT ? UNION SELECT f.id FROM folders f JOIN sub ON f.parent_id = sub.id
            WHERE f.deleted_at IS NULL)
        SELECT id FROM sub`
      const linkRows = await tx.query<{ id: string; role: string | null }>(
        `SELECT n.id, (SELECT d.role FROM shared_docs d WHERE d.shared_id = n.shared_id) AS role
           FROM notes n
          WHERE n.deleted_at IS NULL AND n.folder_id IN (${subtree})
            AND ${LINK_SQL} AND NOT ${SKILL_SQL}`,
        [id],
      )
      let deletedLinks = 0
      for (const r of linkRows) {
        if (r.role === 'view') continue
        await tx.execute(
          `UPDATE notes SET deleted_at = ?, updated_at = ?, indexed_at = NULL, indexed_hash = NULL, dirty = 1, local_rev = local_rev + 1
            WHERE id = ? AND deleted_at IS NULL`,
          [ts, ts, r.id],
        )
        await tx.execute('DELETE FROM chunks WHERE note_id = ?', [r.id])
        deletedLinks++
      }
      const [otherNotes] = await tx.query<{ cnt: number }>(
        `SELECT count(*) AS cnt FROM notes n
          WHERE n.deleted_at IS NULL AND n.folder_id IN (${subtree})`,
        [id],
      )
      const hasOtherNotes = Number(otherNotes?.cnt ?? 0) > 0
      if (!hasOtherNotes) {
        await tx.execute(
          `UPDATE folders SET deleted_at = ?, updated_at = ?,
                  dirty = CASE WHEN shared_id IS NULL THEN 1 ELSE 0 END, local_rev = local_rev + 1
            WHERE id IN (${subtree}) AND deleted_at IS NULL`,
          [ts, ts, id],
        )
      }
      return { deletedLinks, removedFolder: !hasOtherNotes }
    })
  }

  /** Brings back a deleted folder (its notes are not moved back; undo does that note by note). */
  async restoreFolder(id: string): Promise<void> {
    await this.assertWritableFolder(id)
    await this.db.execute(
      `UPDATE folders SET deleted_at = NULL, updated_at = ?,
              dirty = CASE WHEN shared_id IS NULL THEN 1 ELSE 0 END, local_rev = local_rev + 1
        WHERE id = ? AND deleted_at IS NOT NULL`,
      [this.now(), id],
    )
  }

  /** Unsettled sync conflicts (optionally those of one note or copy), newest first. */
  async conflicts(noteId?: string): Promise<SyncConflict[]> {
    const rows = await this.db.query<{ copy_id: string; note_id: string; created_at: number }>(
      `SELECT c.copy_id, c.note_id, c.created_at FROM sync_conflicts c
         JOIN notes n ON n.id = c.note_id AND n.deleted_at IS NULL
         JOIN notes k ON k.id = c.copy_id AND k.deleted_at IS NULL
        ${noteId ? 'WHERE c.note_id = ? OR c.copy_id = ?' : ''}
        ORDER BY c.created_at DESC`,
      noteId ? [noteId, noteId] : [],
    )
    return rows.map((r) => ({
      noteId: r.note_id,
      copyId: r.copy_id,
      createdAt: Number(r.created_at),
    }))
  }

  /**
   * Settles a conflict: the note keeps its text, takes the copy's, or gets both combined (shared
   * lines once); the copy is then deleted (to the trash, like any note). `both` keeps the two notes.
   */
  async settleConflict(copyId: string, choice: ConflictChoice): Promise<void> {
    const [row] = await this.db.query<{ note_id: string }>(
      'SELECT note_id FROM sync_conflicts WHERE copy_id = ?',
      [copyId],
    )
    if (!row) return
    const [note, copy] = await Promise.all([this.getNote(row.note_id), this.getNote(copyId)])
    if (note && copy && (choice === 'copy' || choice === 'combined')) {
      const theirs = conflictCopyBody(copy.content)
      const next = choice === 'copy' ? theirs : unionLines(note.content, theirs)
      await this.updateContent(note.id, next, { base: note.content })
    }
    if (copy && choice !== 'both') await this.deleteNote(copyId)
    await this.db.execute('DELETE FROM sync_conflicts WHERE copy_id = ?', [copyId])
  }

  /** The folder and all folders inside it, at any depth. */
  async folderSubtree(id: string): Promise<string[]> {
    const rows = await this.db.query<{ id: string }>(
      `WITH RECURSIVE sub(id) AS (
          SELECT ? UNION SELECT f.id FROM folders f JOIN sub ON f.parent_id = sub.id
            WHERE f.deleted_at IS NULL)
        SELECT id FROM sub`,
      [id],
    )
    return rows.map((r) => r.id)
  }

  /**
   * Removes a folder and its subfolders. Their notes are never deleted with them: for personal
   * folders they move back to Inbox; for a subfolder inside a shared folder they move up to its
   * parent folder so they stay shared with the team.
   */
  async deleteFolder(id: string, opts: SharingWrite = {}): Promise<void> {
    if (!opts.fromSharing) await this.assertWritableFolder(id)
    const ts = this.now()
    const [folder] = await this.db.query<{ parent_id: string | null }>(
      'SELECT parent_id FROM folders WHERE id = ? AND deleted_at IS NULL',
      [id],
    )
    const [isRootShared] = await this.db.query<{ shared_id: string }>(
      'SELECT shared_id FROM shared_folders WHERE folder_id = ?',
      [id],
    )
    let fallbackFolderId: string | null = null
    if (folder?.parent_id && !isRootShared) {
      const [ancestorShared] = await this.db.query<{ shared_id: string }>(
        `WITH RECURSIVE up(id, parent_id) AS (
            SELECT id, parent_id FROM folders WHERE id = ?
            UNION SELECT f.id, f.parent_id FROM folders f JOIN up ON f.id = up.parent_id)
          SELECT s.shared_id FROM shared_folders s JOIN up ON s.folder_id = up.id LIMIT 1`,
        [folder.parent_id],
      )
      if (ancestorShared) fallbackFolderId = folder.parent_id
    }
    await this.db.transaction(async (tx) => {
      const subtree = `WITH RECURSIVE sub(id) AS (
          SELECT ? UNION SELECT f.id FROM folders f JOIN sub ON f.parent_id = sub.id)
        SELECT id FROM sub`
      await tx.execute(
        `UPDATE notes SET folder_id = ?, updated_at = ?,
                dirty = CASE WHEN shared_id IS NULL THEN 1 ELSE dirty END, local_rev = local_rev + 1
          WHERE folder_id IN (${subtree})`,
        [fallbackFolderId, ts, id],
      )
      await tx.execute(`DELETE FROM note_folders WHERE folder_id IN (${subtree})`, [id])
      await tx.execute(
        `UPDATE folders SET deleted_at = ?, updated_at = ?,
                dirty = CASE WHEN shared_id IS NULL THEN 1 ELSE 0 END, local_rev = local_rev + 1
          WHERE id IN (${subtree}) AND deleted_at IS NULL`,
        [ts, ts, id],
      )
    })
  }
}
