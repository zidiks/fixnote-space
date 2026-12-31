import { type McpScope, scopeFolderIds } from '../mcp'
import { transliterate } from '../notes/translit'
import type { SqlDriver } from '../platform'
import { redactProtectedReferences } from '../privacy/reference'

export type SkillScope = 'global' | 'folder'
export type SkillStatus = 'active' | 'draft'

export interface SkillMeta {
  name: string
  slug: string
  description: string
  version: number
  scope: SkillScope
  status: SkillStatus
}

export interface ParsedSkill {
  meta: SkillMeta
  body: string
}

export type SkillIssueCode =
  | 'broken_frontmatter'
  | 'missing_name'
  | 'missing_description'
  | 'empty_body'

export interface SkillIssue {
  code: SkillIssueCode
  severity: 'error' | 'warning'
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
  /** All attached sidebar folder IDs (many-to-many). */
  folderIds?: string[]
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
  // Fast path: 99%+ of notes do not start with YAML `---`; skip full-string regex copies.
  let start = markdown.charCodeAt(0) === 0xfeff ? 1 : 0
  while (start < markdown.length) {
    const ch = markdown.charCodeAt(start)
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13) start++
    else break
  }
  const lead = markdown.charCodeAt(start)
  if (
    lead <= 127 &&
    (lead !== 45 || markdown.charCodeAt(start + 1) !== 45 || markdown.charCodeAt(start + 2) !== 45)
  ) {
    return null
  }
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
  const status: SkillStatus = parsed.fields.status === 'draft' ? 'draft' : 'active'
  return {
    meta: { name, slug, description, version, scope, status },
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
    const status: SkillStatus = parsed.fields.status === 'draft' ? 'draft' : 'active'
    return { meta: { name, slug, description, version, scope, status }, body: parsed.body }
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
      status: 'active',
    },
    body: markdown.trim(),
  }
}

/** Formats a Skill as standard `SKILL.md` with YAML frontmatter. */
export function formatSkillMarkdown(
  meta: Omit<SkillMeta, 'status'> & { status?: SkillStatus },
  body: string,
): string {
  const slug = slugifySkill(meta.slug || meta.name)
  const lines = [
    '---',
    `name: ${quoteYaml(meta.name.trim() || 'Untitled skill')}`,
    `slug: ${slug}`,
    `description: ${quoteYaml(meta.description)}`,
    `version: ${Math.max(1, Math.floor(meta.version || 1))}`,
    `scope: ${meta.scope === 'folder' ? 'folder' : 'global'}`,
    ...(meta.status === 'draft' ? ['status: draft'] : []),
    'fixnote: skill',
    '---',
  ]
  const cleanBody = body.replace(/^\n+/, '').trimEnd()
  return cleanBody ? `${lines.join('\n')}\n\n${cleanBody}\n` : `${lines.join('\n')}\n`
}

/**
 * Validates a Skill's Markdown for structural or metadata issues (e.g. broken frontmatter after
 * manual edits, missing name/description, or empty instructions).
 */
export function lintSkill(markdown: string): SkillIssue[] {
  const issues: SkillIssue[] = []
  const parsed = parseSkill(markdown)
  if (!parsed) {
    issues.push({ code: 'broken_frontmatter', severity: 'error' })
    return issues
  }
  if (!parsed.meta.name.trim() || parsed.meta.name === 'Untitled skill') {
    issues.push({ code: 'missing_name', severity: 'error' })
  }
  if (!parsed.meta.description.trim()) {
    issues.push({ code: 'missing_description', severity: 'warning' })
  }
  if (!parsed.body.trim()) {
    issues.push({ code: 'empty_body', severity: 'warning' })
  }
  return issues
}

/**
 * Strips any accidental frontmatter block that a WYSIWYG editor mangled into a heading or
 * paragraph (e.g. `## name: ...\nslug: ...\nfixnote: skill`) anywhere in a skill body.
 */
export function stripMangledFrontmatter(body: string): string {
  const normalized = body.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  return normalized
    .replace(/^---+\s*\n(?:[\s\S]*?\n)?---+\s*\n+/, '')
    .replace(
      /(?:^|\n)(?:---+\s*\n+)?(?:#{1,3}\s*)?(?:name|slug|description|version|scope|status)\s*:[^\n]*(?:\n[a-z_]+\s*:[^\n]*){0,10}\nfixnote\s*:\s*skill[^\n]*(?:\n|$)/gi,
      '\n',
    )
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+/, '')
    .trimEnd()
}

/**
 * Repairs a broken or incomplete Skill note while preserving the user's instruction text:
 * rebuilds canonical YAML frontmatter, derives name from the first `# Heading` if missing,
 * and cleans up stray frontmatter artifacts if an editor mangled `---`.
 */
export function repairSkill(
  markdown: string,
  opts: { folderId?: string | null; fallbackName?: string } = {},
): string {
  const existing = parseSkill(markdown)
  let meta: SkillMeta
  let body: string
  if (existing) {
    meta = { ...existing.meta }
    body = stripMangledFrontmatter(existing.body)
  } else {
    const cleaned = stripMangledFrontmatter(markdown).trim()
    const imported = parseImportedSkill(cleaned, opts.fallbackName || 'Skill')
    meta = imported.meta
    body = imported.body
  }
  if (!meta.name.trim() || meta.name === 'Untitled skill') {
    const h1 = body.match(/^#\s+(.+)$/m)?.[1]?.trim()
    const firstNonEmpty = body
      .split('\n')
      .map((l) => l.replace(/^#+\s*/, '').trim())
      .find(Boolean)
    meta.name = h1 || firstNonEmpty?.slice(0, 60) || opts.fallbackName || 'Skill'
    meta.slug = slugifySkill(meta.name)
  }
  if (!meta.description.trim()) {
    const firstPara = body
      .replace(/^#[^\n]*\n+/, '')
      .split(/\n\n+/)
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .find((p) => p && !p.startsWith('#'))
    if (firstPara) meta.description = firstPara.slice(0, 140)
  }
  meta.scope = opts.folderId ? 'folder' : 'global'
  if (!body.trim()) body = `# ${meta.name}\n\n`
  return formatSkillMarkdown(meta, body)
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
    const linkRows = await this.db.query<{ note_id: string; folder_id: string }>(
      `SELECT nf.note_id, nf.folder_id FROM note_folders nf
         JOIN folders f ON f.id = nf.folder_id AND f.deleted_at IS NULL`,
    )
    const extraByNote = new Map<string, string[]>()
    for (const lr of linkRows) {
      const list = extraByNote.get(lr.note_id) ?? []
      list.push(lr.folder_id)
      extraByNote.set(lr.note_id, list)
    }
    const allowedFolders = opts.scope
      ? scopeFolderIds(
          opts.scope,
          folders.map((f) => ({ id: f.id, parentId: f.parent_id })),
        )
      : null
    const allowedNotes = opts.scope && opts.scope.kind === 'some' ? new Set(opts.scope.notes) : null

    const folderMap = new Map(folders.map((f) => [f.id, f.parent_id]))
    const projectSubtree = opts.projectFolderId
      ? scopeFolderIds(
          { kind: 'some', folders: [opts.projectFolderId], notes: [] },
          folders.map((f) => ({ id: f.id, parentId: f.parent_id })),
        )
      : null

    // Ancestor folders above `projectFolderId` (e.g. Company -> Project): child inherits parent skills,
    // with explicit priority: project folder (0) > project subfolder (1) > parent (2) > grandparent (3) > personal (1000).
    const ancestorDepth = new Map<string, number>()
    if (opts.projectFolderId) {
      let cur = folderMap.get(opts.projectFolderId) ?? null
      let depth = 1
      while (cur && !ancestorDepth.has(cur)) {
        ancestorDepth.set(cur, depth++)
        cur = folderMap.get(cur) ?? null
      }
    }

    const priorityOfOne = (folderId: string): number | null => {
      if (!opts.projectFolderId || !projectSubtree) return 0
      if (folderId === opts.projectFolderId) return 0
      if (projectSubtree.has(folderId)) return 1
      const anc = ancestorDepth.get(folderId)
      if (anc !== undefined) return 1 + anc
      return null
    }

    const priorityOf = (folderIds: string[]): number | null => {
      if (!opts.projectFolderId || !projectSubtree) return 0
      if (folderIds.length === 0) return 1000
      let best: number | null = null
      for (const fid of folderIds) {
        const p = priorityOfOne(fid)
        if (p !== null && (best === null || p < best)) best = p
      }
      return best
    }

    const candidates: {
      row: (typeof rows)[number]
      folderIds: string[]
      parsed: ParsedSkill
      priority: number
    }[] = []

    for (const row of rows) {
      const folderIds: string[] = []
      if (row.folder_id) folderIds.push(row.folder_id)
      for (const fid of extraByNote.get(row.id) ?? []) {
        if (!folderIds.includes(fid)) folderIds.push(fid)
      }
      if (allowedFolders && allowedNotes) {
        const inFolder = folderIds.some((fid) => allowedFolders.has(fid))
        if (!inFolder && !allowedNotes.has(row.id)) continue
      }
      const parsed = parseSkill(row.content)
      if (!parsed) continue
      // Draft skills stay private in Fixnote and are never exposed to external MCP agents.
      if (parsed.meta.status === 'draft') continue
      const priority = priorityOf(folderIds)
      if (priority === null) continue
      candidates.push({ row, folderIds, parsed, priority })
    }

    // Stable sort: more specific scope wins on slug collisions, preserving edited_at DESC within a layer.
    candidates.sort((a, b) => a.priority - b.priority)

    const out: SkillManifest[] = []
    const seenSlugs = new Set<string>()

    for (const { row, folderIds, parsed } of candidates) {
      // Folder placement is the source of truth for scope: no folders = personal/global, attached folders = folder.
      const effectiveScope: SkillScope = folderIds.length > 0 ? 'folder' : 'global'
      if (seenSlugs.has(parsed.meta.slug)) continue
      seenSlugs.add(parsed.meta.slug)

      const safeContent = redactProtectedReferences(row.content)
      const bytes = new TextEncoder().encode(safeContent)
      const uri = skillUri(parsed.meta.slug, 'SKILL.md')
      out.push({
        uri,
        name: redactProtectedReferences(parsed.meta.name),
        slug: parsed.meta.slug,
        description: redactProtectedReferences(parsed.meta.description),
        version: parsed.meta.version,
        scope: effectiveScope,
        folderId: row.folder_id ?? folderIds[0] ?? null,
        folderIds,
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
    const safeText = redactProtectedReferences(row.content)
    return {
      uri: manifest.uri,
      mimeType: 'text/markdown',
      text: safeText,
      sha256: await sha256Hex(safeText),
    }
  }

  /** Records one MCP read/use of a skill for 28-day usage analytics. */
  async recordUsage(slug: string, client = ''): Promise<void> {
    await this.db.execute(
      `INSERT INTO skill_usage (id, slug, client, used_at) VALUES (?, ?, ?, ?)`,
      [crypto.randomUUID(), slugifySkill(slug), client.slice(0, 120), this.now()],
    )
  }

  /** Returns 28-day (or custom window) usage count and last used timestamp for one skill. */
  async usageForSlug(
    slug: string,
    days = 28,
  ): Promise<{ count: number; lastUsedAt: number | null }> {
    const since = this.now() - days * 86_400_000
    const [row] = await this.db.query<{ cnt: number; last_at: number | null }>(
      `SELECT count(*) AS cnt, max(used_at) AS last_at FROM skill_usage WHERE slug = ? AND used_at >= ?`,
      [slugifySkill(slug), since],
    )
    return {
      count: Number(row?.cnt ?? 0),
      lastUsedAt: row?.last_at === null || row?.last_at === undefined ? null : Number(row.last_at),
    }
  }
}
