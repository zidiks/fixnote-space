import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Embedder } from '@fixnote/core'

export const BENCH_MODEL = 'Xenova/multilingual-e5-small'
export const BENCH_MODEL_ID = `${BENCH_MODEL}@q8`

interface CachedFile {
  modelId: string
  entries: Record<string, number[]>
}

function hashText(kind: 'query' | 'passage', text: string): string {
  return createHash('sha256').update(`${kind}\0${text}`).digest('base64url').slice(0, 22)
}

/**
 * Real `Xenova/multilingual-e5-small` (q8, mean pooling, normalized) running in Node 22 via the
 * repo's `@huggingface/transformers`, backed by a content-addressed disk cache so repeated
 * benchmark runs stay fast while immediately re-embedding any changed chunk text.
 */
export function createNodeBenchEmbedder(
  repoRoot: string,
  cacheDir: string,
): Embedder & {
  saveCache(): void
  stats(): { hits: number; misses: number }
} {
  mkdirSync(cacheDir, { recursive: true })
  const cachePath = join(cacheDir, 'e5-small-q8-cache.json')
  const cache = new Map<string, Float32Array>()

  if (existsSync(cachePath)) {
    try {
      const parsed = JSON.parse(readFileSync(cachePath, 'utf8')) as CachedFile
      if (parsed.modelId === BENCH_MODEL_ID && parsed.entries) {
        for (const [k, arr] of Object.entries(parsed.entries)) {
          cache.set(k, new Float32Array(arr))
        }
      }
    } catch {
      // Corrupt cache — rebuild cleanly.
    }
  }

  let dirty = false
  let hits = 0
  let misses = 0

  type Extractor = (
    texts: string[],
    opts: { pooling: 'mean'; normalize: true },
  ) => Promise<{ dims: number[]; data: Float32Array; dispose?: () => void }>

  let extractorPromise: Promise<Extractor> | null = null

  async function loadExtractor(): Promise<Extractor> {
    if (extractorPromise) return extractorPromise
    extractorPromise = (async () => {
      const modPath = resolve(
        repoRoot,
        'packages/platform-web/node_modules/@huggingface/transformers/dist/transformers.node.mjs',
      )
      const mod = (await import(pathToFileURL(modPath).href)) as {
        env: { cacheDir: string }
        pipeline: (task: string, model: string, opts: { dtype: string }) => Promise<Extractor>
      }
      mod.env.cacheDir = join(cacheDir, 'hf-models')
      return await mod.pipeline('feature-extraction', BENCH_MODEL, { dtype: 'q8' })
    })()
    return extractorPromise
  }

  const BATCH = 24

  return {
    modelId: BENCH_MODEL_ID,
    dimensions: 384,
    async ready() {},

    async embed(texts: readonly string[], kind: 'query' | 'passage'): Promise<Float32Array[]> {
      if (!texts.length) return []
      const keys = texts.map((t) => hashText(kind, t))
      const results: (Float32Array | null)[] = keys.map((k) => {
        const hit = cache.get(k)
        if (hit) {
          hits++
          return hit
        }
        return null
      })

      const missingIdx: number[] = []
      const missingPrefixed: string[] = []
      for (let i = 0; i < texts.length; i++) {
        if (!results[i]) {
          misses++
          missingIdx.push(i)
          missingPrefixed.push(`${kind}: ${texts[i]}`)
        }
      }

      if (missingIdx.length) {
        const extractor = await loadExtractor()
        for (let start = 0; start < missingPrefixed.length; start += BATCH) {
          const slice = missingPrefixed.slice(start, start + BATCH)
          const output = await extractor(slice, { pooling: 'mean', normalize: true })
          try {
            const [rows, dims] = output.dims as [number, number]
            const data = output.data
            for (let r = 0; r < rows; r++) {
              const vec = new Float32Array(data.slice(r * dims, (r + 1) * dims))
              const origIndex = missingIdx[start + r] as number
              results[origIndex] = vec
              cache.set(keys[origIndex] as string, vec)
              dirty = true
            }
          } finally {
            output.dispose?.()
          }
        }
      }

      return results as Float32Array[]
    },

    saveCache() {
      if (!dirty) return
      const entries: Record<string, number[]> = {}
      for (const [k, v] of cache.entries()) entries[k] = Array.from(v)
      writeFileSync(cachePath, JSON.stringify({ modelId: BENCH_MODEL_ID, entries }))
      dirty = false
    },

    stats() {
      return { hits, misses }
    },
  }
}
