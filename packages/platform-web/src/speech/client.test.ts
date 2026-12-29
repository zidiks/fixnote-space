import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSpeechTranscriber } from './client'
import type { SpeechRequest, SpeechResponse } from './protocol'

class MockWorker {
  static instances: MockWorker[] = []
  static nextFailure: { error: string; poisoned?: boolean; device?: 'webgpu' | 'wasm' } | null =
    null
  onmessage: ((e: MessageEvent<SpeechResponse>) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  onmessageerror: (() => void) | null = null
  readonly posted: { data: SpeechRequest; transfer?: Transferable[] }[] = []
  terminated = false

  constructor() {
    MockWorker.instances.push(this)
  }

  postMessage(data: SpeechRequest, transfer?: Transferable[]) {
    this.posted.push({ data, ...(transfer ? { transfer } : {}) })
    queueMicrotask(() => {
      if (this.terminated) return
      if (data.op === 'transcribe' && MockWorker.nextFailure) {
        const failure = MockWorker.nextFailure
        MockWorker.nextFailure = null
        this.onmessage?.({
          data: { kind: 'result', id: data.id, ok: false, ...failure },
        } as MessageEvent<SpeechResponse>)
        return
      }
      if (data.op === 'transcribe') {
        this.onmessage?.({
          data: {
            kind: 'result',
            id: data.id,
            ok: true,
            text: 'hello',
            language: data.prefer ?? 'en',
          },
        } as MessageEvent<SpeechResponse>)
      } else {
        this.onmessage?.({
          data: { kind: 'result', id: data.id, ok: true },
        } as MessageEvent<SpeechResponse>)
      }
    })
  }

  terminate() {
    this.terminated = true
  }
}

describe('createSpeechTranscriber', () => {
  beforeEach(() => {
    MockWorker.instances = []
    MockWorker.nextFailure = null
    vi.useFakeTimers()
    vi.stubGlobal('Worker', MockWorker)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('passes Float32Array PCM directly without instantiating OfflineAudioContext', async () => {
    const offlineCtor = vi.fn()
    vi.stubGlobal('OfflineAudioContext', offlineCtor)

    const transcriber = createSpeechTranscriber()
    const pcm = new Float32Array([0.1, -0.2, 0.3, -0.4])
    const res = await transcriber.transcribe(pcm, { language: 'en' })

    expect(offlineCtor).not.toHaveBeenCalled()
    expect(res.text).toBe('hello')
    expect(res.language).toBe('en')
    // Caller's buffer was copied before transfer, not detached.
    expect(pcm.length).toBe(4)
    const worker = MockWorker.instances[0]
    expect(worker?.posted[0]?.data.op).toBe('transcribe')
    if (worker?.posted[0]?.data.op === 'transcribe') {
      expect(worker.posted[0].data.audio).toBeInstanceOf(Float32Array)
      expect(Array.from(worker.posted[0].data.audio)).toEqual(Array.from(pcm))
      expect(worker.posted[0].transfer).toEqual([worker.posted[0].data.audio.buffer])
    }

    // Idle auto-unload after 8 minutes terminates worker.
    vi.advanceTimersByTime(8 * 60_000 - 1)
    expect(worker?.terminated).toBe(false)
    vi.advanceTimersByTime(1)
    expect(worker?.terminated).toBe(true)
  })

  it('restarts a poisoned worker on WASM fallback and automatically retries the chunk', async () => {
    MockWorker.nextFailure = {
      error: 'WebGPU device lost',
      poisoned: true,
      device: 'webgpu',
    }
    const transcriber = createSpeechTranscriber()
    const pcm = new Float32Array([0.2, -0.1, 0.3, -0.2])
    const res = await transcriber.transcribe(pcm, { prefer: 'en', multilingual: true })

    expect(res.text).toBe('hello')
    expect(MockWorker.instances).toHaveLength(2)
    expect(MockWorker.instances[0]?.terminated).toBe(true)
    expect(MockWorker.instances[1]?.terminated).toBe(false)
    const retryReq = MockWorker.instances[1]?.posted.find((p) => p.data.op === 'transcribe')?.data
    expect(retryReq?.op === 'transcribe' && retryReq.forceWasm).toBe(true)
    expect(retryReq?.op === 'transcribe' && retryReq.multilingual).toBe(true)
  })

  it('keeps the worker alive across idle windows while setKeepAlive(true) is active', async () => {
    const transcriber = createSpeechTranscriber()
    transcriber.setKeepAlive?.(true)
    await transcriber.transcribe(new Float32Array([0.1, 0.2]), {
      prefer: 'ru',
      multilingual: true,
    })
    const worker = MockWorker.instances[0]
    vi.advanceTimersByTime(15 * 60_000)
    expect(worker?.terminated).toBe(false)

    transcriber.setKeepAlive?.(false)
    vi.advanceTimersByTime(8 * 60_000)
    expect(worker?.terminated).toBe(true)
  })
})
