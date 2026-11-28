import { type McpScope, scopeFolderIds } from '../mcp'
import { transliterate } from '../notes/translit'
import type { SqlDriver } from '../platform'

export type SkillScope = 'global' | 'folder'

export interface SkillMeta {
  name: string
  slug: string
  description: string
  version: number
  scope: SkillScope
}

export interface ParsedSkill {
  meta: SkillMeta
  body: string
}

export interface SkillRevision {
  id: string
  noteId: string
  version: number
  content: string
  summary: string
  createdAt: number
}

export interface SkillProposal {
  id: string
  noteId: string | null
  slug: string
  name: string
  proposedContent: string
  reason: string
  clientName: string
  status: 'pending' | 'accepted' | 'rejected'
  createdAt: number
}

export interface SkillFileManifest {
  uri: string
  name: string
  size: number
  sha256: string
}

/** SEP-2640 (`io.modelcontextprotocol/skills`) skill catalog entry. */
export interface SkillManifest {
  uri: string
  name: string
  slug: string
  description: string
  version: number
  scope: SkillScope
  folderId: string | null
  noteId: string
  files: SkillFileManifest[]
}

/**
 * SQL predicate identifying a Skill note (`SKILL.md` with `fixnote: skill` in YAML frontmatter).
 * Derived from content like `LINK_SQL`, so E2EE sync and Yjs shared folders work with zero server
 * schema changes while strictly isolating skills from ordinary notes.
 */
export const SKILL_SQL = `(ltrim(n.content) LIKE '---%' AND instr(substr(ltrim(n.content), 1, 1400), 'fixnote: skill') > 0)`

export function slugifySkill(input: string): string {
  const latin = transliterate(input.trim()) ?? input.trim()
  const slug = latin
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return slug || 'skill'
}

function unquoteYaml(raw: string): string {
  const s = raw.trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\'/g, "'")
  }
  return s
}

function quoteYaml(val: string): string {
  const clean = val.replace(/\r?\n/g, ' ').trim()
  if (/[:#[\]{}&*!|>'"%@`]/.test(clean) || clean !== val.trim()) {
    return `"${clean.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  }
  return clean
}

function splitFrontmatter(
  markdown: string,
): { fields: Record<string, string>; body: string } | null {
  const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const trimmed = normalized.trimStart()
  if (!trimmed.startsWith('---\n')) return null
  const end = trimmed.indexOf('\n---', 4)
  if (end < 0) return null
  const afterClose = trimmed.slice(end + 4)
  if (afterClose.length > 0 && afterClose[0] !== '\n') return null
  const header = trimmed.slice(4, end)
  const fields: Record<string, string> = {}
  for (const line of header.split('\n')) {
    const m = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim())
    if (m?.[1]) fields[m[1].toLowerCase()] = unquoteYaml(m[2] ?? '')
  }
  const body = afterClose.replace(/^\n+/, '')
  return { fields, body }
}

/** Parses a Fixnote Skill note (`fixnote: skill` in YAML frontmatter), or null for normal notes. */
export function parseSkill(markdown: string): ParsedSkill | null {
  const parsed = splitFrontmatter(markdown)
  if (parsed?.fields.fixnote !== 'skill') return null
  const name = parsed.fields.name?.trim() || 'Untitled skill'
  const slug = slugifySkill(parsed.fields.slug || name)
  const description = parsed.fields.description?.trim() || ''
  const v = Number.parseInt(parsed.fields.version ?? '1', 10)
  const version = Number.isFinite(v) && v >= 1 ? v : 1
  const scope: SkillScope = parsed.fields.scope === 'folder' ? 'folder' : 'global'
  return {
    meta: { name, slug, description, version, scope },
    body: parsed.body,
  }
}

/**
 * Parses an externally imported `SKILL.md` (Claude Code, Cursor, GitHub) even when it does not
 * carry `fixnote: skill`, turning it into a valid Fixnote Skill.
 */
export function parseImportedSkill(markdown: string, fallbackName = 'Imported skill'): ParsedSkill {
  const parsed = splitFrontmatter(markdown)
  if (parsed && (parsed.fields.name || parsed.fields.description)) {
    const name = parsed.fields.name?.trim() || fallbackName
    const slug = slugifySkill(parsed.fields.slug || name)
    const description = parsed.fields.description?.trim() || ''
    const v = Number.parseInt(parsed.fields.version ?? '1', 10)
    const version = Number.isFinite(v) && v >= 1 ? v : 1
    const scope: SkillScope = parsed.fields.scope === 'folder' ? 'folder' : 'global'
    return { meta: { name, slug, description, version, scope }, body: parsed.body }
  }
  const heading = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim()
  const name = heading || fallbackName
  return {
    meta: {
      name,
      slug: slugifySkill(name),
      description: '',
      version: 1,
      scope: 'global',
    },
    body: markdown.trim(),
  }
}

/** Formats a Skill as standard `SKILL.md` with YAML frontmatter. */
export function formatSkillMarkdown(meta: SkillMeta, body: string): string {
  const slug = slugifySkill(meta.slug || meta.name)
  const lines = [
    '---',
    `name: ${quoteYaml(meta.name.trim() || 'Untitled skill')}`,
    `slug: ${slug}`,
    `description: ${quoteYaml(meta.description)}`,
    `version: ${Math.max(1, Math.floor(meta.version || 1))}`,
    `scope: ${meta.scope === 'folder' ? 'folder' : 'global'}`,
    'fixnote: skill',
    '---',
  ]
  const cleanBody = body.replace(/^\n+/, '').trimEnd()
  return cleanBody ? `${lines.join('\n')}\n\n${cleanBody}\n` : `${lines.join('\n')}\n`
}

export function skillUri(slug: string, file = 'SKILL.md'): string {
  return `skill://${slugifySkill(slug)}/${file}`
}

export function parseSkillUri(uri: string): { slug: string; file: string } | null {
  const m = /^skill:\/\/([a-z0-9-]+)\/(.+)$/.exec(uri.trim())
  if (!m?.[1] || !m[2]) return null
  return { slug: m[1], file: m[2] }
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Local storage for Skill version snapshots and Outbox proposals (`skill_revisions`, `skill_proposals`). */
export class SkillStore {
  constructor(
    private readonly db: SqlDriver,
    private readonly now: () => number = Date.now,
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  async recordRevision(
    noteId: string,
    version: number,
    content: string,
    summary = '',
  ): Promise<SkillRevision> {
    const rev: SkillRevision = {
      id: this.newId(),
      noteId,
      version,
      content,
      summary,
      createdAt: this.now(),
    }
    await this.db.execute(
      `INSERT INTO skill_revisions (id, note_id, version, content, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [rev.id, rev.noteId, rev.version, rev.content, rev.summary, rev.createdAt],
    )
    return rev
  }

  async listRevisions(noteId: string, limit = 30): Promise<SkillRevision[]> {
    const rows = await this.db.query<{
      id: string
      note_id: string
      version: number
      content: string
      summary: string
      created_at: number
    }>(
      `SELECT id, note_id, version, content, summary, created_at
         FROM skill_revisions WHERE note_id = ?
        ORDER BY created_at DESC, version DESC LIMIT ?`,
      [noteId, limit],
    )
    return rows.map((r) => ({
      id: r.id,
      noteId: r.note_id,
      version: Number(r.version),
      content: r.content,
      summary: r.summary,
      createdAt: Number(r.created_at),
    }))
  }

  /** Agent Outbox: queues a proposed edit or new skill for explicit human review. */
  async propose(input: {
    noteId: string | null
    slug: string
    name?: string
    proposedContent: string
    reason: string
    clientName: string
  }): Promise<SkillProposal> {
    const parsed =
      parseSkill(input.proposedContent) ??
      parseImportedSkill(input.proposedContent, input.name || input.slug)
    const normalizedContent = formatSkillMarkdown(
      { ...parsed.meta, slug: slugifySkill(input.slug || parsed.meta.slug) },
      parsed.body,
    )
    const proposal: SkillProposal = {
      id: this.newId(),
      noteId: input.noteId,
      slug: slugifySkill(input.slug || parsed.meta.slug),
      name: input.name?.trim() || parsed.meta.name,
      proposedContent: normalizedContent,
      reason: input.reason.trim(),
      clientName: input.clientName.trim() || 'MCP client',
      status: 'pending',
      createdAt: this.now(),
    }
    await this.db.execute(
      `INSERT INTO skill_proposals (id, note_id, slug, name, proposed_content, reason, client_name, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [
        proposal.id,
        proposal.noteId,
        proposal.slug,
        proposal.name,
        proposal.proposedContent,
        proposal.reason,
        proposal.clientName,
        proposal.createdAt,
      ],
    )
    return proposal
  }

  async listProposals(
    status: 'pending' | 'accepted' | 'rejected' | 'all' = 'pending',
  ): Promise<SkillProposal[]> {
    const where = status === 'all' ? '' : 'WHERE status = ?'
    const rows = await this.db.query<{
      id: string
      note_id: string | null
      slug: string
      name: string
      proposed_content: string
      reason: string
      client_name: string
      status: string
      created_at: number
    }>(
      `SELECT id, note_id, slug, name, proposed_content, reason, client_name, status, created_at
         FROM skill_proposals ${where}
        ORDER BY created_at DESC LIMIT 100`,
      status === 'all' ? [] : [status],
    )
    return rows.map((r) => ({
      id: r.id,
      noteId: r.note_id,
      slug: r.slug,
      name: r.name,
      proposedContent: r.proposed_content,
      reason: r.reason,
      clientName: r.client_name,
      status: r.status as SkillProposal['status'],
      createdAt: Number(r.created_at),
    }))
  }

  async pendingProposalCount(): Promise<number> {
    const [row] = await this.db.query<{ n: number }>(
      "SELECT count(*) AS n FROM skill_proposals WHERE status = 'pending'",
    )
    return Number(row?.n ?? 0)
  }

  async resolveProposal(id: string, status: 'accepted' | 'rejected'): Promise<void> {
    await this.db.execute('UPDATE skill_proposals SET status = ? WHERE id = ?', [status, id])
  }

  /**
   * Lists visible Skills as SEP-2640 manifests (`io.modelcontextprotocol/skills`), strictly isolated
   * to `SKILL_SQL` notes and filtered by `mcpScope` (and optional project `folderId`).
   */
  async listCatalog(
    opts: { scope?: McpScope | null; projectFolderId?: string | null } = {},
  ): Promise<SkillManifest[]> {
    const rows = await this.db.query<{
      id: string
      folder_id: string | null
      content: string
    }>(
      `SELECT n.id, n.folder_id, n.content FROM notes n
        WHERE n.deleted_at IS NULL AND ${SKILL_SQL}
        ORDER BY n.edited_at DESC`,
    )
    const folders = await this.db.query<{ id: string; parent_id: string | null }>(
      'SELECT id, parent_id FROM folders WHERE deleted_at IS NULL',
    )
    const allowedFolders = opts.scope
      ? scopeFolderIds(
          opts.scope,
          folders.map((f) => ({ id: f.id, parentId: f.parent_id })),
        )
      : null
    const allowedNotes = opts.scope && opts.scope.kind === 'some' ? new Set(opts.scope.notes) : null

    const projectSubtree = opts.projectFolderId
      ? scopeFolderIds(
          { kind: 'some', folders: [opts.projectFolderId], notes: [] },
          folders.map((f) => ({ id: f.id, parentId: f.parent_id })),
        )
      : null

    const out: SkillManifest[] = []
    const seenSlugs = new Set<string>()

    for (const row of rows) {
      if (allowedFolders && allowedNotes) {
        const inFolder = row.folder_id !== null && allowedFolders.has(row.folder_id)
        if (!inFolder && !allowedNotes.has(row.id)) continue
      }
      const parsed = parseSkill(row.content)
      if (!parsed) continue
      if (
        projectSubtree &&
        parsed.meta.scope === 'folder' &&
        (!row.folder_id || !projectSubtree.has(row.folder_id))
      ) {
        continue
      }
      if (seenSlugs.has(parsed.meta.slug)) continue
      seenSlugs.add(parsed.meta.slug)

      const bytes = new TextEncoder().encode(row.content)
      const uri = skillUri(parsed.meta.slug, 'SKILL.md')
      out.push({
        uri,
        name: parsed.meta.name,
        slug: parsed.meta.slug,
        description: parsed.meta.description,
        version: parsed.meta.version,
        scope: parsed.meta.scope,
        folderId: row.folder_id,
        noteId: row.id,
        files: [
          {
            uri,
            name: 'SKILL.md',
            size: bytes.byteLength,
            sha256: await sha256Hex(bytes),
          },
        ],
      })
    }
    return out
  }

  async getManifest(
    uriOrSlug: string,
    opts: { scope?: McpScope | null; projectFolderId?: string | null } = {},
  ): Promise<SkillManifest | null> {
    const parsedUri = parseSkillUri(uriOrSlug)
    const wantSlug = parsedUri ? parsedUri.slug : slugifySkill(uriOrSlug)
    const catalog = await this.listCatalog(opts)
    return catalog.find((s) => s.slug === wantSlug || s.uri === uriOrSlug) ?? null
  }

  async readResource(
    uri: string,
    opts: { scope?: McpScope | null; projectFolderId?: string | null } = {},
  ): Promise<{ uri: string; mimeType: string; text: string; sha256: string } | null> {
    const parsedUri = parseSkillUri(uri)
    if (parsedUri?.file !== 'SKILL.md') return null
    const manifest = await this.getManifest(parsedUri.slug, opts)
    if (!manifest) return null
    const [row] = await this.db.query<{ content: string }>(
      `SELECT content FROM notes n WHERE n.id = ? AND n.deleted_at IS NULL AND ${SKILL_SQL}`,
      [manifest.noteId],
    )
    if (!row) return null
    return {
      uri: manifest.uri,
      mimeType: 'text/markdown',
      text: row.content,
      sha256: await sha256Hex(row.content),
    }
  }
}
