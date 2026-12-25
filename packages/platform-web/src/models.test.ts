import { afterEach, describe, expect, it, vi } from 'vitest'
import { localModels } from './models'

describe('localModels.has', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('checks cache keys without calling cache.match() or reading blobs', async () => {
    const match = vi.fn()
    const cachesByName: Record<string, { keys: () => Promise<Request[]>; match: typeof match }> = {
      'transformers-cache': {
        keys: vi.fn(
          async () =>
            [
              {
                url: 'https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/model.onnx',
              },
              {
                url: 'https://huggingface.co/onnx-community/partial-only/resolve/main/config.json',
              },
              {
                url: 'https://huggingface.co/onnx-community/partial-only/resolve/main/tokenizer.json',
              },
            ] as Request[],
        ),
        match,
      },
      'fixnote-ocr': {
        keys: vi.fn(
          async () =>
            [
              {
                url: 'https://cdn.jsdelivr.net/npm/tessdata/eng/4.0.0_best_int/eng.traineddata.gz',
              },
            ] as Request[],
        ),
        match,
      },
    }
    vi.stubGlobal('caches', {
      open: vi.fn(async (name: string) => cachesByName[name]),
    })

    expect(await localModels.has?.('Xenova/multilingual-e5-small')).toBe(true)
    // Found in first cache: never opened second cache and never called match().
    expect(cachesByName['fixnote-ocr']?.keys).not.toHaveBeenCalled()
    expect(match).not.toHaveBeenCalled()

    expect(await localModels.has?.('tessdata')).toBe(true)
    expect(await localModels.has?.('onnx-community/partial-only')).toBe(false)
    expect(await localModels.has?.('missing/model')).toBe(false)
    expect(match).not.toHaveBeenCalled()
  })

  it('returns false when CacheStorage is unavailable', async () => {
    const prev = globalThis.caches
    // @ts-expect-error testing missing global caches
    delete globalThis.caches
    try {
      expect(await localModels.has?.('Xenova/multilingual-e5-small')).toBe(false)
    } finally {
      Object.defineProperty(globalThis, 'caches', { value: prev, configurable: true })
    }
  })
})

describe('localModels.inspect', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('inspects all models in one pass using content-length without reading blobs', async () => {
    const blobSpy = vi.fn(async () => new Blob([new Uint8Array(123)]))
    const responses = new Map<string, Response>([
      [
        'https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/model.onnx',
        {
          headers: new Headers({ 'content-length': '118000000' }),
          blob: blobSpy,
        } as unknown as Response,
      ],
      [
        'https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/config.json',
        {
          headers: new Headers({ 'content-length': '512' }),
          blob: blobSpy,
        } as unknown as Response,
      ],
      [
        'https://huggingface.co/onnx-community/whisper-small/resolve/main/encoder.onnx',
        {
          headers: new Headers(),
          blob: blobSpy,
        } as unknown as Response,
      ],
      [
        'https://huggingface.co/onnx-community/partial/resolve/main/config.json',
        {
          headers: new Headers({ 'content-length': '1024' }),
          blob: blobSpy,
        } as unknown as Response,
      ],
    ])
    const open = vi.fn(async (name: string) => {
      if (name === 'fixnote-ocr') throw new Error('Cache temporarily locked')
      return {
        keys: vi.fn(async () => [...responses.keys()].map((url) => ({ url }) as Request)),
        match: vi.fn(async (req: Request) => responses.get(req.url)),
      }
    })
    vi.stubGlobal('caches', { open })

    const result = await localModels.inspect?.([
      'Xenova/multilingual-e5-small',
      'onnx-community/whisper-small',
      'onnx-community/partial',
      '@tesseract.js-data',
    ])

    expect(open).toHaveBeenCalledTimes(2)
    expect(blobSpy).not.toHaveBeenCalled()
    expect(result).toEqual({
      'Xenova/multilingual-e5-small': { installed: true, bytes: 118_000_512 },
      // Missing content-length still reports installed without hanging on blob().
      'onnx-community/whisper-small': { installed: true, bytes: null },
      // Partial metadata without a weight file is treated as not installed.
      'onnx-community/partial': { installed: false, bytes: 0 },
      // Locked second cache degrades gracefully instead of rejecting.
      '@tesseract.js-data': { installed: false, bytes: 0 },
    })
  })
})
