import type { SqlDriver, SqlRow } from '../platform'
import { diffLines } from './diff'
import { deriveTitle } from './markdown'

export type NoteRevisionSource = 'edit' | 'collab' | 'sync' | 'ai' | 'restore'

export interface NoteRevision {
  id: string
  noteId: string
  content: string
  title: string
  source: NoteRevisionSource
  author: string
  createdAt: number
  addedLines?: number | null
  removedLines?: number | null
}

interface RevisionRow extends SqlRow {
  id: string
  note_id: string
  content: string
  title: string
  source: string
  author: string
  created_at: number
  started_at: number | null
  added_lines: number | null
  removed_lines: number | null
}

type Tx = Pick<SqlDriver, 'execute' | 'query'>

/** Rapid local edits coalesce while gaps stay under 60s and total bucket span stays under 5 min. */
export const REVISION_FREEZE_IDLE_MS = 60_000
export const REVISION_FREEZE_SPAN_MS = 5 * 60_000
const LARGE_EDIT_CHARS = 200
export const MAX_REVISIONS_PER_NOTE = 50

export function countLineDelta(before: string, after: string): { added: number; removed: number } {
  if (before === after) return { added: 0, removed: 0 }
  let added = 0
  let removed = 0
  for (const part of diffLines(before, after)) {
    if (part.kind === 'same') continue
    const n = part.text.split('\n').length - 1
    if (part.kind === 'add') added += n
    else removed += n
  }
  return { added, removed }
}

const toRevision = (r: RevisionRow): NoteRevision => ({
  id: r.id,
  noteId: r.note_id,
  content: r.content,
  title: r.title,
  source: r.source as NoteRevisionSource,
  author: r.author,
  createdAt: Number(r.created_at),
  addedLines: r.added_lines == null ? null : Number(r.added_lines),
  removedLines: r.removed_lines == null ? null : Number(r.removed_lines),
})

/**
 * Records a snapshot of a note's text inside an active transaction.
 * - Captures the prior non-empty content as an initial baseline if no revisions exist yet, so the
 *   user can always restore back to the state before the first tracked edit.
 * - Uses a fixed-span edit bucket (up to 60s idle or 5m total span from `started_at`) so typing
 *   does not spam rows, while always creating distinct checkpoints for remote collab/sync, AI
 *   edits, restores, and large edits.
 * - Precomputes `added_lines` / `removed_lines` so the History UI never recomputes O(N) diffs on
 *   every render.
 * - Marks locally authored revisions `dirty = 1` for cloud upload (pushed once the bucket freezes);
 *   locally synthesized `sync` / `collab` echoes default to `dirty = 0`.
 * - Keeps at most `MAX_REVISIONS_PER_NOTE` snapshots per note.
 */
export async function recordRevision(
  tx: Tx,
  opts: {
    noteId: string
    previousContent: string
    previousAt: number
    content: string
    source: NoteRevisionSource
    author?: string
    dirty?: boolean
    now: number
    newId?: () => string
  },
): Promise<void> {
  if (opts.content === opts.previousContent) return
  if (!opts.content.trim() && !opts.previousContent.trim()) return
  const makeId = opts.newId ?? (() => crypto.randomUUID())
  const author = opts.author ?? ''
  const dirty = (opts.dirty ?? (opts.source !== 'sync' && opts.source !== 'collab')) ? 1 : 0

  const recent = await tx.query<RevisionRow>(
    `SELECT id, note_id, content, title, source, author, created_at, started_at, added_lines, removed_lines
       FROM note_revisions
      WHERE note_id = ?
      ORDER BY created_at DESC, rowid DESC
      LIMIT 2`,
    [opts.noteId],
  )
  const latest = recent[0]
  const prior = recent[1]

  if (!latest && opts.previousContent.trim()) {
    const baselineAt = Math.min(opts.previousAt, Math.max(0, opts.now - 1))
    await tx.execute(
      `INSERT INTO note_revisions
         (id, note_id, content, title, source, author, created_at, started_at, dirty, local_rev, added_lines, removed_lines)
       VALUES (?, ?, ?, ?, 'edit', '', ?, ?, ?, 1, 0, 0)`,
      [
        makeId(),
        opts.noteId,
        opts.previousContent,
        deriveTitle(opts.previousContent),
        baselineAt,
        baselineAt,
        dirty,
      ],
    )
  }

  if (latest && latest.content === opts.content) return

  const bucketStart = latest ? Number(latest.started_at ?? latest.created_at) : opts.now
  const canCoalesce =
    latest &&
    opts.source === 'edit' &&
    latest.source === 'edit' &&
    latest.author === author &&
    opts.now - Number(latest.created_at) < REVISION_FREEZE_IDLE_MS &&
    opts.now - bucketStart < REVISION_FREEZE_SPAN_MS &&
    Math.abs(opts.content.length - latest.content.length) < LARGE_EDIT_CHARS

  if (canCoalesce) {
    const baseText = prior ? prior.content : opts.previousContent
    const delta = countLineDelta(baseText, opts.content)
    await tx.execute(
      `UPDATE note_revisions
          SET content = ?, title = ?, created_at = ?, started_at = COALESCE(started_at, ?),
              dirty = 1, local_rev = local_rev + 1, added_lines = ?, removed_lines = ?
        WHERE id = ?`,
      [
        opts.content,
        deriveTitle(opts.content),
        opts.now,
        bucketStart,
        delta.added,
        delta.removed,
        latest.id,
      ],
    )
    return
  }

  const delta = countLineDelta(latest ? latest.content : opts.previousContent, opts.content)
  await tx.execute(
    `INSERT INTO note_revisions
       (id, note_id, content, title, source, author, created_at, started_at, dirty, local_rev, added_lines, removed_lines)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    [
      makeId(),
      opts.noteId,
      opts.content,
      deriveTitle(opts.content),
      opts.source,
      author,
      opts.now,
      opts.now,
      dirty,
      delta.added,
      delta.removed,
    ],
  )

  await pruneRevisions(tx, opts.noteId)
}

async function pruneRevisions(tx: Tx, noteId: string) {
  await tx.execute(
    `DELETE FROM note_revisions
      WHERE note_id = ?
        AND id NOT IN (
          SELECT id FROM note_revisions
           WHERE note_id = ?
           ORDER BY created_at DESC, rowid DESC
           LIMIT ?
        )`,
    [noteId, noteId, MAX_REVISIONS_PER_NOTE],
  )
}

/** Reads and caches per-note revision history snapshots (`note_revisions`). */
export class NoteHistory {
  constructor(private readonly db: SqlDriver) {}

  async list(noteId: string, limit = MAX_REVISIONS_PER_NOTE): Promise<NoteRevision[]> {
    const rows = await this.db.query<RevisionRow>(
      `SELECT id, note_id, content, title, source, author, created_at, started_at, added_lines, removed_lines
         FROM note_revisions
        WHERE note_id = ?
        ORDER BY created_at DESC, rowid DESC
        LIMIT ?`,
      [noteId, limit],
    )
    return rows.map(toRevision)
  }

  async get(id: string): Promise<NoteRevision | null> {
    const [row] = await this.db.query<RevisionRow>(
      `SELECT id, note_id, content, title, source, author, created_at, started_at, added_lines, removed_lines
         FROM note_revisions
        WHERE id = ?`,
      [id],
    )
    return row ? toRevision(row) : null
  }

  /**
   * Merges revisions pulled from the cloud into local SQLite (`dirty = 0`).
   * Preserves any unpushed local dirty row with the same id, and cleans up redundant local
   * `sync`/`collab` echo rows whose content matches an authoritative cloud revision.
   */
  async mergeRemote(
    noteId: string,
    revisions: readonly {
      id: string
      content: string
      source: NoteRevisionSource
      author: string
      createdAt: number
    }[],
  ): Promise<void> {
    if (!revisions.length) return
    await this.db.transaction(async (tx) => {
      for (const rev of revisions) {
        const [existing] = await tx.query<{ dirty: number }>(
          'SELECT dirty FROM note_revisions WHERE id = ?',
          [rev.id],
        )
        if (existing?.dirty === 1) continue
        await tx.execute(
          `INSERT INTO note_revisions
             (id, note_id, content, title, source, author, created_at, started_at, dirty, local_rev)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1)
           ON CONFLICT (id) DO UPDATE SET
             content = excluded.content,
             title = excluded.title,
             source = excluded.source,
             author = excluded.author,
             created_at = excluded.created_at,
             dirty = 0`,
          [
            rev.id,
            noteId,
            rev.content,
            deriveTitle(rev.content),
            rev.source,
            rev.author,
            rev.createdAt,
            rev.createdAt,
          ],
        )
        // Drop redundant locally synthesized sync/collab echoes with identical text near this revision.
        await tx.execute(
          `DELETE FROM note_revisions
            WHERE note_id = ? AND id != ? AND dirty = 0 AND author = ''
              AND source IN ('sync', 'collab') AND content = ?`,
          [noteId, rev.id, rev.content],
        )
      }
      await pruneRevisions(tx, noteId)
    })
  }
}
