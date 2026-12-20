import type { SqlDriver, SqlRow } from '../platform'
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
}

interface RevisionRow extends SqlRow {
  id: string
  note_id: string
  content: string
  title: string
  source: string
  author: string
  created_at: number
}

type Tx = Pick<SqlDriver, 'execute' | 'query'>

/** Rapid local edits within this window coalesce into one revision unless the delta is large. */
const COALESCE_MS = 2 * 60_000
const LARGE_EDIT_CHARS = 200
export const MAX_REVISIONS_PER_NOTE = 50

const toRevision = (r: RevisionRow): NoteRevision => ({
  id: r.id,
  noteId: r.note_id,
  content: r.content,
  title: r.title,
  source: r.source as NoteRevisionSource,
  author: r.author,
  createdAt: Number(r.created_at),
})

/**
 * Records a snapshot of a note's text inside an active transaction.
 * - Captures the prior non-empty content as an initial baseline if no revisions exist yet, so the
 *   user can always restore back to the state before the first tracked edit.
 * - Coalesces rapid local edits (`source === 'edit'`) within 2 minutes so typing does not spam
 *   rows, while always creating distinct checkpoints for remote collab/sync, AI edits, restores,
 *   and large edits.
 * - Marks locally authored revisions `dirty = 1` for cloud upload; locally synthesized `sync` /
 *   `collab` echoes default to `dirty = 0` so the originating device uploads the authoritative row.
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

  const [latest] = await tx.query<RevisionRow>(
    `SELECT id, note_id, content, title, source, author, created_at
       FROM note_revisions
      WHERE note_id = ?
      ORDER BY created_at DESC, rowid DESC
      LIMIT 1`,
    [opts.noteId],
  )

  if (!latest && opts.previousContent.trim()) {
    const baselineAt = Math.min(opts.previousAt, Math.max(0, opts.now - 1))
    await tx.execute(
      `INSERT INTO note_revisions (id, note_id, content, title, source, author, created_at, dirty)
       VALUES (?, ?, ?, ?, 'edit', '', ?, ?)`,
      [
        makeId(),
        opts.noteId,
        opts.previousContent,
        deriveTitle(opts.previousContent),
        baselineAt,
        dirty,
      ],
    )
  }

  if (latest && latest.content === opts.content) return

  const canCoalesce =
    latest &&
    opts.source === 'edit' &&
    latest.source === 'edit' &&
    latest.author === author &&
    opts.now - Number(latest.created_at) < COALESCE_MS &&
    Math.abs(opts.content.length - latest.content.length) < LARGE_EDIT_CHARS

  if (canCoalesce) {
    await tx.execute(
      'UPDATE note_revisions SET content = ?, title = ?, created_at = ?, dirty = 1 WHERE id = ?',
      [opts.content, deriveTitle(opts.content), opts.now, latest.id],
    )
    return
  }

  await tx.execute(
    `INSERT INTO note_revisions (id, note_id, content, title, source, author, created_at, dirty)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      makeId(),
      opts.noteId,
      opts.content,
      deriveTitle(opts.content),
      opts.source,
      author,
      opts.now,
      dirty,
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
      `SELECT id, note_id, content, title, source, author, created_at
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
      `SELECT id, note_id, content, title, source, author, created_at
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
          `INSERT INTO note_revisions (id, note_id, content, title, source, author, created_at, dirty)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0)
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
