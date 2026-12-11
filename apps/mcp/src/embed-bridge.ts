import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Embedder, Indexer, type SqlDriver } from '@fixnote/core'

const DEFAULT_MODEL_ID = 'Xenova/multilingual-e5-small@q8'
const BRIDGE_FILE = 'embed-bridge.json'
const TIMEOUT_MS = 6500

interface BridgeInfo {
  port: number
  token: string
  pid?: number
}

function readBridgeInfo(dataDir: string): BridgeInfo | null {
  try {
    const raw = JSON.parse(readFileSync(join(dataDir, BRIDGE_FILE), 'utf8')) as Partial<BridgeInfo>
    if (
      typeof raw.port === 'number' &&
      Number.isInteger(raw.port) &&
      raw.port > 0 &&
      raw.port <= 65535 &&
      typeof raw.token === 'string' &&
      raw.token.length >= 16
    ) {
      return { port: raw.port, token: raw.token, pid: raw.pid }
    }
    return null
  } catch {
    return null
  }
}

/**
 * Loopback Embedder for the local MCP binary (`fixnote-mcp`).
 * Calls the running Fixnote Desktop app on `127.0.0.1` to embed ONLY the incoming search query
 * (~20 ms, zero ONNX bloat inside the Node SEA binary), while vectors are read directly from
 * `fixnote.db`'s `chunks` table via SQLite. When Fixnote Desktop is closed or the semantic index is
 * off, `embed()` rejects cleanly and `retrieve()` falls back silently to coverage-gated FTS5.
 */
export function createLoopbackEmbedder(
  dataDir: string,
  opts: { modelId?: string; timeoutMs?: number } = {},
): Embedder {
  let modelId = opts.modelId ?? DEFAULT_MODEL_ID
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS

  return {
    get modelId() {
      return modelId
    },
    dimensions: 384,
    async ready() {},

    async embed(texts: readonly string[], _kind: 'query' | 'passage'): Promise<Float32Array[]> {
      const info = readBridgeInfo(dataDir)
      if (!info) throw new Error('Fixnote Desktop embed bridge is not running.')
      const out: Float32Array[] = []
      for (const query of texts) {
        const res = await fetch(`http://127.0.0.1:${info.port}/embed`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Fixnote-Token': info.token,
          },
          body: JSON.stringify({ query }),
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!res.ok) throw new Error(`Embed bridge returned HTTP ${res.status}`)
        const data = (await res.json()) as { modelId?: string; vector?: number[] }
        if (!Array.isArray(data.vector) || data.vector.length === 0) {
          throw new Error('Embed bridge returned an invalid vector.')
        }
        if (typeof data.modelId === 'string' && data.modelId.trim()) {
          modelId = data.modelId.trim()
        }
        out.push(new Float32Array(data.vector))
      }
      return out
    },
  }
}

/**
 * Event-driven Indexer for long-lived Local MCP processes: keeps the in-memory vector cache warm
 * indefinitely while `fixnote.db` is unchanged, and invalidates immediately when another process
 * (Fixnote Desktop) or this connection actually modifies the `chunks` table.
 *
 * Uses O(1) SQLite change counters (`PRAGMA data_version` for cross-process WAL commits and
 * `total_changes()` for same-connection writes), only inspecting the lightweight `chunks`
 * signature when a write actually occurred.
 */
class WatchfulIndexer extends Indexer {
  private lastDbRev: string | null = null
  private lastChunksSig: string | null = null

  constructor(
    private readonly sql: SqlDriver,
    embedder: Embedder,
  ) {
    super(sql, embedder)
  }

  private async dbRevision(): Promise<string | null> {
    try {
      const [dv] = await this.sql.query<{ data_version: number }>('PRAGMA data_version')
      const [tc] = await this.sql.query<{ c: number }>('SELECT total_changes() AS c')
      return `${Number(dv?.data_version ?? 0)}:${Number(tc?.c ?? 0)}`
    } catch {
      return null
    }
  }

  private async chunksSignature(): Promise<string> {
    const [row] = await this.sql.query<{
      chunk_cnt: number
      indexed_notes: number
      max_idx: number
      sum_idx: number
    }>(
      `SELECT
         (SELECT count(*) FROM chunks) AS chunk_cnt,
         (SELECT count(*) FROM notes WHERE deleted_at IS NULL AND indexed_at IS NOT NULL) AS indexed_notes,
         (SELECT coalesce(max(indexed_at), 0) FROM notes WHERE deleted_at IS NULL) AS max_idx,
         (SELECT coalesce(sum(indexed_at), 0) FROM notes WHERE deleted_at IS NULL) AS sum_idx`,
    )
    return `${Number(row?.chunk_cnt ?? 0)}:${Number(row?.indexed_notes ?? 0)}:${Number(row?.max_idx ?? 0)}:${Number(row?.sum_idx ?? 0)}`
  }

  override async all() {
    const rev = await this.dbRevision()
    if (rev === null) {
      // Non-SQLite or custom driver fallback: keep behavior safe by reloading on demand.
      this.clearCache()
      return super.all()
    }
    if (this.lastDbRev === null) {
      this.lastDbRev = rev
      this.lastChunksSig = await this.chunksSignature()
      return super.all()
    }
    if (rev !== this.lastDbRev) {
      this.lastDbRev = rev
      const sig = await this.chunksSignature()
      if (sig !== this.lastChunksSig) {
        this.lastChunksSig = sig
        this.clearCache()
      }
    }
    return super.all()
  }
}

/**
 * Lazily provides an `Indexer` backed by the Desktop loopback bridge when `<dataDir>/embed-bridge.json`
 * is present. Uses SQLite change detection (`PRAGMA data_version`) instead of a blind timer so
 * warm searches never reload unchanged vectors and freshly indexed notes are visible immediately.
 */
export function createLoopbackSemanticProvider(
  db: SqlDriver,
  dataDir: string,
): () => Indexer | null {
  let cached: Indexer | null = null

  return () => {
    const info = readBridgeInfo(dataDir)
    if (!info) {
      cached = null
      return null
    }
    if (!cached) {
      cached = new WatchfulIndexer(db, createLoopbackEmbedder(dataDir))
    }
    return cached
  }
}
