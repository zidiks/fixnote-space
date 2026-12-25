import type { LocalModelStatus, LocalModels } from '@fixnote/core'

/**
 * Where model files are kept: transformers.js's cache (its `env.cacheKey`, shared by all
 * workers) and the text recognition data (ocr/client.ts).
 */
const CACHES = ['transformers-cache', 'fixnote-ocr']

/** Actual model weight files (ignoring tiny metadata like config.json / tokenizer.json). */
const WEIGHT_FILE_RE = /\.(onnx|onnx_data(_\d+)?|bin|traineddata(\.gz)?)$/i

/** Hard cap for reading an unlabelled cached blob so a slow disk cache entry never stalls the UI. */
const BLOB_SIZE_TIMEOUT_MS = 2_500

const isWeightUrl = (url: string): boolean => {
  const path = url.split('?')[0] ?? url
  return WEIGHT_FILE_RE.test(path)
}

interface CacheEntry {
  cache: Cache
  request: Request
}

async function openCacheEntries(): Promise<CacheEntry[] | null> {
  if (!('caches' in globalThis)) return null
  const out: CacheEntry[] = []
  for (const name of CACHES) {
    try {
      const cache = await caches.open(name)
      const keys = await cache.keys()
      for (const request of keys) out.push({ cache, request })
    } catch {
      // One unavailable or locked cache never blocks reading the others.
    }
  }
  return out
}

async function measureEntryBytes(
  cache: Cache,
  request: Request,
  allowBlobFallback: boolean,
): Promise<number | null> {
  let response: Response | undefined
  try {
    response = await cache.match(request)
  } catch {
    return null
  }
  if (!response) return 0
  const length = Number(response.headers.get('content-length'))
  if (Number.isFinite(length) && length > 0) return length
  if (!allowBlobFallback) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const blob = await Promise.race([
      response.blob(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), BLOB_SIZE_TIMEOUT_MS)
      }),
    ])
    return blob ? blob.size : null
  } catch {
    return null
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function measureGroup(
  entries: CacheEntry[],
  allowBlobFallback: boolean,
): Promise<LocalModelStatus> {
  const hasWeight = entries.some(({ request }) => isWeightUrl(request.url))
  if (!hasWeight) return { installed: false, bytes: 0 }
  const sizes = await Promise.all(
    entries.map(({ cache, request }) => measureEntryBytes(cache, request, allowBlobFallback)),
  )
  let total = 0
  let missingWeightSize = false
  for (let i = 0; i < entries.length; i++) {
    const bytes = sizes[i]
    if (bytes === null || bytes === undefined) {
      if (isWeightUrl(entries[i]?.request.url ?? '')) missingWeightSize = true
    } else {
      total += bytes
    }
  }
  return {
    installed: true,
    bytes: !missingWeightSize && total > 0 ? total : null,
  }
}

export const localModels: LocalModels = {
  async has(modelId) {
    if (!('caches' in globalThis)) return false
    const needle = `/${modelId}/`
    for (const name of CACHES) {
      try {
        const cache = await caches.open(name)
        for (const request of await cache.keys()) {
          if (!request.url.includes(needle)) continue
          // Only treat a model as installed when at least one real weight file is cached, not just
          // config.json or tokenizer.json left behind by an aborted download.
          if (isWeightUrl(request.url)) return true
        }
      } catch {
        // Ignore a single unreadable cache and continue checking the rest.
      }
    }
    return false
  },
  async inspect(modelIds) {
    const result: Record<string, LocalModelStatus> = {}
    for (const id of modelIds) result[id] = { installed: false, bytes: 0 }
    const all = await openCacheEntries()
    if (!all) return result
    const byModel = new Map<string, CacheEntry[]>()
    for (const id of modelIds) byModel.set(id, [])
    for (const entry of all) {
      for (const id of modelIds) {
        if (entry.request.url.includes(`/${id}/`)) {
          byModel.get(id)?.push(entry)
        }
      }
    }
    await Promise.all(
      modelIds.map(async (id) => {
        const entries = byModel.get(id) ?? []
        // Header-only size check first: never stalls WebView2 CacheStorage reading 500MB blobs.
        result[id] = await measureGroup(entries, false)
      }),
    )
    return result
  },
  async size(modelId) {
    const all = await openCacheEntries()
    if (!all) return 0
    const needle = `/${modelId}/`
    const found = all.filter(({ request }) => request.url.includes(needle))
    const status = await measureGroup(found, true)
    return status.installed ? (status.bytes ?? 0) : 0
  },
  async remove(modelId) {
    const all = await openCacheEntries()
    if (!all) return
    const needle = `/${modelId}/`
    const matches = all.filter(({ request }) => request.url.includes(needle))
    await Promise.allSettled(matches.map(({ cache, request }) => cache.delete(request)))
  },
}
