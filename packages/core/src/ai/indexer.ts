import { collapseLargeDetails } from '../notes/sections'
import type { Embedder, SqlDriver, SqlRow } from '../platform'
import { parseSkill } from '../skills'
import { CHUNKS_VERSION, chunkNote, contentHash, formatChunkForEmbedding } from './chunk'
import { fromBlob, normalize, toBlob } from './vectors'

const MODEL_KEY = 'index.model'

export interface IndexedChunk {
  noteId: string
  ord: number
  vector: Float32Array
}

/**
 * Keeps passage embeddings in step with note content, a few notes at a time, and serves them from
 * memory for search. Embeddings are local to each device.
 */
export class Indexer {
  private cache: Map<string, IndexedChunk[]> | null = null

  constructor(
    private readonly db: SqlDriver,
    private readonly embedder: Embedder,
  ) {}

  invalidate(noteId?: string) {
    if (noteId) this.cache?.delete(noteId)
    else this.cache = null
  }

  /** Releases the in-memory vector cache (e.g. when idle or hidden in tray). */
  clearCache(): void {
    this.cache = null
  }

  /** Clears everything if the embedding model or the passages changed since the last run. */
  async prepare(): Promise<void> {
    const [row] = await this.db.query<{ value: string }>('SELECT value FROM kv WHERE key = ?', [
      MODEL_KEY,
    ])
    const current = `${this.embedder.modelId}#chunks${CHUNKS_VERSION}`
    if (row?.value === current) return
    await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM chunks')
      await tx.execute('UPDATE notes SET indexed_at = NULL, indexed_hash = NULL')
      await tx.execute(
        'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        [MODEL_KEY, current],
      )
    })
    this.cache = null
  }

  /** Notes whose content changed since they were last embedded. */
  async pendingCount(): Promise<number> {
    const [row] = await this.db.query<{ n: number }>(
      `SELECT count(*) AS n FROM notes
        WHERE deleted_at IS NULL AND (indexed_at IS NULL OR indexed_at < updated_at)`,
    )
    return Number(row?.n ?? 0)
  }

  /** Embeds up to `batch` stale notes. Returns how many are still waiting. */
  async indexSome(batch = 8): Promise<number> {
    const rows = await this.db.query<{
      id: string
      title: string
      content: string
      indexed_hash: string | null
      updated_at: number
    }>(
      `SELECT id, title, content, indexed_hash, updated_at FROM notes
        WHERE deleted_at IS NULL AND (indexed_at IS NULL OR indexed_at < updated_at)
        ORDER BY updated_at DESC LIMIT ?`,
      [batch],
    )
    for (const row of rows) {
      const hash = contentHash(row.content)
      const stamp = Number(row.updated_at)
      if (hash === row.indexed_hash) {
        await this.db.execute('UPDATE notes SET indexed_at = ? WHERE id = ?', [stamp, row.id])
        continue
      }
      // Agent Skills are strictly isolated from note search: keep zero chunks for them.
      // Collapse huge <details> blocks (e.g. raw 18KB meeting transcripts) before semantic chunking
      // so conversational filler does not create hub vectors; full verbatim text stays in FTS5.
      const isSkill = parseSkill(row.content.slice(0, 1400)) !== null
      const indexableContent = collapseLargeDetails(row.content).text
      const chunks = isSkill ? [] : chunkNote(indexableContent)
      const vectors = chunks.length
        ? (
            await this.embedder.embed(
              chunks.map((c) => formatChunkForEmbedding(c, { title: row.title })),
              'passage',
            )
          ).map(normalize)
        : []
      const written = await this.db.transaction(async (tx) => {
        const [current] = await tx.query<{ content: string }>(
          'SELECT content FROM notes WHERE id = ? AND deleted_at IS NULL',
          [row.id],
        )
        if (current?.content !== row.content) return false
        await tx.execute('DELETE FROM chunks WHERE note_id = ?', [row.id])
        for (const [i, c] of chunks.entries()) {
          await tx.execute(
            'INSERT INTO chunks (note_id, ord, text, model, embedding) VALUES (?, ?, ?, ?, ?)',
            [row.id, c.ord, c.text, this.embedder.modelId, toBlob(vectors[i] as Float32Array)],
          )
        }
        // Stamp with the version we read: an edit made meanwhile stays stale and is picked up again.
        await tx.execute('UPDATE notes SET indexed_at = ?, indexed_hash = ? WHERE id = ?', [
          stamp,
          hash,
          row.id,
        ])
        return true
      })
      if (!written) continue
      this.cache?.set(
        row.id,
        chunks.map((c, i) => ({
          noteId: row.id,
          ord: c.ord,
          vector: vectors[i] as Float32Array,
        })),
      )
    }
    return this.pendingCount()
  }

  /** All live passages' vectors, loaded once and kept current by `indexSome`. */
  async all(): Promise<Map<string, IndexedChunk[]>> {
    if (this.cache) return this.cache
    const rows = await this.db.query<
      SqlRow & { note_id: string; ord: number; embedding: Uint8Array }
    >(
      `SELECT c.note_id, c.ord, c.embedding FROM chunks c
         JOIN notes n ON n.id = c.note_id
        WHERE c.model = ? AND n.deleted_at IS NULL
        ORDER BY c.note_id, c.ord`,
      [this.embedder.modelId],
    )
    const map = new Map<string, IndexedChunk[]>()
    for (const r of rows) {
      const list = map.get(r.note_id) ?? []
      list.push({
        noteId: r.note_id,
        ord: Number(r.ord),
        vector: fromBlob(r.embedding),
      })
      map.set(r.note_id, list)
    }
    this.cache = map
    return map
  }

  /** Loads chunk texts on demand for top semantic hits, keyed by `${noteId}:${ord}`. */
  async loadTexts(hits: readonly { noteId: string; ord: number }[]): Promise<Map<string, string>> {
    const out = new Map<string, string>()
    if (!hits.length) return out
    const seen = new Set<string>()
    const unique: { noteId: string; ord: number }[] = []
    for (const h of hits) {
      const key = `${h.noteId}:${h.ord}`
      if (seen.has(key)) continue
      seen.add(key)
      unique.push(h)
    }
    const BATCH = 200
    for (let i = 0; i < unique.length; i += BATCH) {
      const slice = unique.slice(i, i + BATCH)
      const conds = slice.map(() => '(c.note_id = ? AND c.ord = ?)').join(' OR ')
      const params: (string | number)[] = [this.embedder.modelId]
      for (const h of slice) params.push(h.noteId, h.ord)
      const rows = await this.db.query<SqlRow & { note_id: string; ord: number; text: string }>(
        `SELECT c.note_id, c.ord, c.text FROM chunks c
           JOIN notes n ON n.id = c.note_id
          WHERE c.model = ? AND n.deleted_at IS NULL AND (${conds})`,
        params,
      )
      for (const r of rows) out.set(`${r.note_id}:${Number(r.ord)}`, r.text)
    }
    return out
  }

  async embedQuery(text: string): Promise<Float32Array> {
    const [v] = await this.embedder.embed([text], 'query')
    return normalize(v as Float32Array)
  }
}
