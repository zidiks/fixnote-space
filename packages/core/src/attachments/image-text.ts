import { buildFtsQuery } from '../notes/search'
import type { SqlDriver } from '../platform'
import { attachmentIds } from './index'

/** Images too small to hold text worth reading (icons, stickers). */
const MIN_BYTES = 8 * 1024

/** Document and spreadsheet MIME types whose text is extracted and indexed for search. */
const INDEXABLE_MIMES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/json',
  'application/xml',
  'application/rtf',
  'application/csv',
  'application/octet-stream',
] as const

const INDEXABLE_PLACEHOLDERS = INDEXABLE_MIMES.map(() => '?').join(', ')
const BACKFILL_KEY = 'note_attachments.backfilled'

/**
 * Text read from images (OCR) and document attachments (PDFs, Word, spreadsheets, text) on this
 * device. It is found by search together with the notes the attachments are in; each device reads
 * its own copies, nothing of it is synced.
 */
export class ImageTexts {
  constructor(
    private readonly db: SqlDriver,
    private readonly now: () => number = Date.now,
  ) {}

  /** Populates `note_attachments` once for pre-migration notes so joins avoid full table scans. */
  private async ensureBackfilled(): Promise<void> {
    const [flag] = await this.db.query<{ value: string }>('SELECT value FROM kv WHERE key = ?', [
      BACKFILL_KEY,
    ])
    if (flag?.value === '1') return
    const rows = await this.db.query<{ id: string; content: string }>(
      "SELECT id, content FROM notes WHERE instr(content, 'attachment:') > 0",
    )
    if (!rows.length) return
    await this.db.transaction(async (tx) => {
      for (const r of rows) {
        for (const attId of attachmentIds(r.content)) {
          await tx.execute(
            'INSERT OR IGNORE INTO note_attachments (note_id, attachment_id) VALUES (?, ?)',
            [r.id, attId],
          )
        }
      }
      await tx.execute(
        'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        [BACKFILL_KEY, '1'],
      )
    })
  }

  /** The text of an attachment: '' when it has none, null when it was not read yet. */
  async get(attachmentId: string): Promise<string | null> {
    const [row] = await this.db.query<{ text: string }>(
      'SELECT text FROM image_text WHERE attachment_id = ?',
      [attachmentId],
    )
    return row ? row.text : null
  }

  async set(attachmentId: string, text: string): Promise<void> {
    await this.db.execute(
      `INSERT INTO image_text (attachment_id, text, created_at) VALUES (?, ?, ?)
       ON CONFLICT (attachment_id) DO UPDATE SET text = excluded.text`,
      [attachmentId, text.trim(), this.now()],
    )
  }

  /** Images and indexable documents on this device, in notes, not read yet: newest first. */
  async pending(limit = 20): Promise<string[]> {
    await this.ensureBackfilled()
    const rows = await this.db.query<{ id: string }>(
      `SELECT a.id FROM attachments a
        WHERE (
            (a.mime LIKE 'image/%' AND a.mime <> 'image/svg+xml' AND a.size >= ?)
            OR a.mime LIKE 'text/%'
            OR a.mime IN (${INDEXABLE_PLACEHOLDERS})
          )
          AND NOT EXISTS (SELECT 1 FROM image_text t WHERE t.attachment_id = a.id)
          AND EXISTS (SELECT 1 FROM note_attachments na
                        JOIN notes n ON n.id = na.note_id
                       WHERE na.attachment_id = a.id AND n.deleted_at IS NULL)
        ORDER BY a.created_at DESC LIMIT ?`,
      [MIN_BYTES, ...INDEXABLE_MIMES, limit],
    )
    return rows.map((r) => r.id)
  }

  /**
   * Notes whose images say what `match` (an FTS query) looks for, best first, with the text that
   * matched (marked with `mark` around the words found).
   */
  async matchNotes(
    match: string,
    opts: { limit?: number; mark?: [string, string] } = {},
  ): Promise<{ noteId: string; attachmentId: string; snippet: string; text: string }[]> {
    await this.ensureBackfilled()
    const [open, close] = opts.mark ?? ['', '']
    const hits = await this.db.query<{
      attachment_id: string
      text: string
      snip: string
    }>(
      `SELECT t.attachment_id, t.text,
              snippet(image_text_fts, 0, ?, ?, '…', 12) AS snip
         FROM image_text_fts JOIN image_text t ON t.rowid = image_text_fts.rowid
        WHERE image_text_fts MATCH ?
        ORDER BY bm25(image_text_fts) LIMIT 40`,
      [open, close, match],
    )
    const out: { noteId: string; attachmentId: string; snippet: string; text: string }[] = []
    const seen = new Set<string>()
    for (const h of hits) {
      const notes = await this.db.query<{ id: string }>(
        `SELECT n.id FROM note_attachments na
           JOIN notes n ON n.id = na.note_id
          WHERE na.attachment_id = ? AND n.deleted_at IS NULL
          ORDER BY n.edited_at DESC`,
        [h.attachment_id],
      )
      for (const n of notes) {
        if (seen.has(n.id)) continue
        seen.add(n.id)
        out.push({ noteId: n.id, attachmentId: h.attachment_id, snippet: h.snip, text: h.text })
        if (out.length >= (opts.limit ?? 20)) return out
      }
    }
    return out
  }

  /** Same as `matchNotes`, from what the user typed. */
  search(input: string, limit = 20) {
    const match = buildFtsQuery(input)
    return match ? this.matchNotes(match, { limit }) : Promise.resolve([])
  }
}
