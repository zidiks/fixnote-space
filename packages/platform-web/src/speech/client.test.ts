import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSpeechTranscriber } from './client'
import type { SpeechRequest, SpeechResponse } from './protocol'

class MockWorker {
  static instances: MockWorker[] = []
  static nextFailure: { error: string; poisoned?: boolean; device?: 'webgpu' | 'wasm' } | null =
    null
  static nextHang = false
  static nextCrashOnWebGpu = false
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
      if (data.op === 'transcribe' && MockWorker.nextHang) {
        MockWorker.nextHang = false
        this.onmessage?.({
          data: { kind: 'device', device: 'webgpu' },
        } as MessageEvent<SpeechResponse>)
        return
      }
      if (data.op === 'transcribe' && MockWorker.nextCrashOnWebGpu) {
        MockWorker.nextCrashOnWebGpu = false
        this.onmessage?.({
          data: { kind: 'device', device: 'webgpu' },
        } as MessageEvent<SpeechResponse>)
        this.onerror?.({ message: 'GPU process crashed' } as ErrorEvent)
        return
      }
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
    MockWorker.nextHang = false
    MockWorker.nextCrashOnWebGpu = false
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

  it('recovers from a hung WebGPU worker after timeout and falls back to WASM', async () => {
    MockWorker.nextHang = true
    const transcriber = createSpeechTranscriber()
    const promise = transcriber.transcribe(new Float32Array([0.1, -0.2]), {
      prefer: 'en',
      multilingual: true,
    })

    // Advance microtask so worker receives device:'webgpu' and hangs.
    await Promise.resolve()
    expect(MockWorker.instances).toHaveLength(1)
    expect(MockWorker.instances[0]?.terminated).toBe(false)

    // Progress ticks reset the inactivity watchdog so slow downloads do not time out.
    vi.advanceTimersByTime(60_000)
    MockWorker.instances[0]?.onmessage?.({
      data: { kind: 'progress', progress: 0.5 },
    } as MessageEvent<SpeechResponse>)
    vi.advanceTimersByTime(60_000)
    expect(MockWorker.instances[0]?.terminated).toBe(false)

    // Full 90s without progress triggers timeout, terminates worker, and retries with forceWasm.
    vi.advanceTimersByTime(30_000)
    const res = await promise
    expect(res.text).toBe('hello')
    expect(MockWorker.instances).toHaveLength(2)
    expect(MockWorker.instances[0]?.terminated).toBe(true)
    const retryReq = MockWorker.instances[1]?.posted.find((p) => p.data.op === 'transcribe')?.data
    expect(retryReq?.op === 'transcribe' && retryReq.forceWasm).toBe(true)
  })

  it('falls back to WASM when an uncaught worker crash happens while WebGPU is active', async () => {
    MockWorker.nextCrashOnWebGpu = true
    const transcriber = createSpeechTranscriber()
    const res = await transcriber.transcribe(new Float32Array([0.1, -0.2]), {
      prefer: 'en',
      multilingual: true,
    })

    expect(res.text).toBe('hello')
    expect(MockWorker.instances).toHaveLength(2)
    expect(MockWorker.instances[0]?.terminated).toBe(true)
    const retryReq = MockWorker.instances[1]?.posted.find((p) => p.data.op === 'transcribe')?.data
    expect(retryReq?.op === 'transcribe' && retryReq.forceWasm).toBe(true)
  })
})
