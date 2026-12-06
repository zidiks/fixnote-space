import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Embedder, Indexer, type SqlDriver } from '@fixnote/core'

const DEFAULT_MODEL_ID = 'Xenova/multilingual-e5-small@q8'
const BRIDGE_FILE = 'embed-bridge.json'
const TIMEOUT_MS = 2000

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
 * Lazily provides an `Indexer` backed by the Desktop loopback bridge when `<dataDir>/embed-bridge.json`
 * is present. Clears its in-memory vector cache after `CACHE_TTL_MS` so new chunks indexed by
 * Desktop become visible to long-lived MCP processes without restarting.
 */
export function createLoopbackSemanticProvider(
  db: SqlDriver,
  dataDir: string,
): () => Indexer | null {
  let cached: Indexer | null = null
  let cachedAt = 0
  const CACHE_TTL_MS = 15_000

  return () => {
    const info = readBridgeInfo(dataDir)
    if (!info) {
      cached = null
      return null
    }
    if (!cached) {
      cached = new Indexer(db, createLoopbackEmbedder(dataDir))
      cachedAt = Date.now()
    } else if (Date.now() - cachedAt > CACHE_TTL_MS) {
      cached.clearCache()
      cachedAt = Date.now()
    }
    return cached
  }
}
