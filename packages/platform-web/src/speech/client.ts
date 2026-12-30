import {
  type ProgressListener,
  RUSSIAN_SPEECH_MODEL,
  SPEECH_MODELS,
  type Transcriber,
} from '@fixnote/core'
import { createIdleTimer } from '../idle'
import type { SpeechBody, SpeechResponse } from './protocol'

type Result = Extract<SpeechResponse, { kind: 'result'; ok: true }>

const SAMPLE_RATE = 16_000
const IDLE_VISIBLE_MS = 8 * 60_000
const IDLE_HIDDEN_MS = 60_000
/** Max silence from the worker during a transcription call (reset on download progress) before treating it as hung. */
const TRANSCRIBE_TIMEOUT_MS = 90_000

/** Decodes any recording the browser can play (webm/opus, ogg, mp3, wav) to 16 kHz mono. */
export async function decodeAudio(audio: Blob): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, 1, SAMPLE_RATE)
  const buffer = await ctx.decodeAudioData(await audio.arrayBuffer())
  if (buffer.numberOfChannels === 1) return buffer.getChannelData(0)
  const out = new Float32Array(buffer.length)
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < data.length; i++)
      out[i] = (out[i] ?? 0) + (data[i] ?? 0) / buffer.numberOfChannels
  }
  return out
}

const MODEL_KEY = 'fixnote.speech-model'
const LANGUAGE_KEY = 'fixnote.speech-language'
const MODEL_IDS: string[] = Object.values(SPEECH_MODELS).map((m) => m.id)

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    // no storage (private window)
    return null
  }
}

const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // the choice lasts until the app closes
  }
}

/** The Whisper model the person picked in Settings, if they did. */
function storedModel(): string | null {
  const id = read(MODEL_KEY)
  return id && MODEL_IDS.includes(id) ? id : null
}

/** The app's language (App.tsx keeps it on <html lang>). */
const pageLanguage = () =>
  (globalThis.document?.documentElement.lang || globalThis.navigator?.language || 'en').slice(0, 2)

/**
 * Until the person picks one: `accurate` with WebGPU and a Russian interface (Whisper then only
 * hears the other languages, which a small model gets wrong), else `fast`. Known at once, so
 * Settings shows it right away; without a GPU adapter after all, the worker runs it on the CPU.
 */
function defaultModel(): string {
  const gpu = typeof navigator !== 'undefined' && 'gpu' in navigator
  return pageLanguage() === 'ru' && gpu ? SPEECH_MODELS.accurate.id : SPEECH_MODELS.fast.id
}

class SpeechWorkerError extends Error {
  constructor(
    message: string,
    readonly poisoned?: boolean,
    readonly device?: 'webgpu' | 'wasm',
  ) {
    super(message)
  }
}

/**
 * Speech recognition in a dedicated worker, shared by the web and desktop apps: GigaAM for
 * Russian, Whisper for other languages, Silero VAD in front of both. Nothing leaves the device;
 * the models are fetched once and then served from the browser cache.
 */
export function createSpeechTranscriber(): Transcriber {
  let worker: Worker | null = null
  let nextId = 1
  let epoch = 0
  let keepAlive = false
  let forceWasm = false
  let activeDevice: 'webgpu' | 'wasm' | undefined
  let transcribeWatchdog: ReturnType<typeof setTimeout> | null = null
  const pending = new Map<
    number,
    { op: SpeechBody['op']; resolve: (v: Result) => void; reject: (e: Error) => void }
  >()
  const listeners = new Set<ProgressListener>()
  const loads = new Map<string, Promise<void>>()
  let model = storedModel() ?? defaultModel()

  const clearWatchdog = () => {
    if (transcribeWatchdog !== null) {
      clearTimeout(transcribeWatchdog)
      transcribeWatchdog = null
    }
  }

  const hasPendingTranscribe = () => {
    for (const p of pending.values()) {
      if (p.op === 'transcribe') return true
    }
    return false
  }

  const armWatchdog = () => {
    clearWatchdog()
    if (!hasPendingTranscribe()) return
    transcribeWatchdog = setTimeout(() => {
      transcribeWatchdog = null
      if (!hasPendingTranscribe()) return
      const device = activeDevice
      if (device === 'webgpu') forceWasm = true
      fail(new SpeechWorkerError('Speech worker timed out', true, device))
    }, TRANSCRIBE_TIMEOUT_MS)
  }

  const idle = createIdleTimer({
    visibleMs: IDLE_VISIBLE_MS,
    hiddenMs: IDLE_HIDDEN_MS,
    isLive: () => worker !== null && !keepAlive,
    onIdle: () => transcriber.unload?.(),
  })

  const killWorker = () => {
    clearWatchdog()
    worker?.terminate()
    worker = null
    activeDevice = undefined
    loads.clear()
  }

  const start = () => {
    if (worker) return worker
    const w = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
      name: 'fixnote-speech',
    })
    worker = w
    w.onmessage = (e: MessageEvent<SpeechResponse>) => {
      if (worker !== w) return
      const msg = e.data
      if (msg.kind === 'progress') {
        if (hasPendingTranscribe()) armWatchdog()
        for (const l of listeners) l(msg.progress)
        return
      }
      if (msg.kind === 'device') {
        activeDevice = msg.device
        return
      }
      if (msg.kind === 'evicted') {
        loads.delete(msg.model)
        return
      }
      const p = pending.get(msg.id)
      if (!p) return
      pending.delete(msg.id)
      if (msg.ok) {
        if (msg.device) activeDevice = msg.device
        armWatchdog()
        p.resolve(msg)
        return
      }
      const device = msg.device ?? activeDevice
      const err = new SpeechWorkerError(msg.error, msg.poisoned, device)
      if (msg.poisoned) {
        // WebGPU context loss (common in backgrounded macOS WKWebView) or ONNX poison:
        // fall back to CPU/WASM and terminate the worker so the next call starts clean.
        if (device === 'webgpu') forceWasm = true
        const rest = [...pending.values()]
        pending.clear()
        killWorker()
        p.reject(err)
        for (const other of rest) other.reject(err)
      } else {
        armWatchdog()
        p.reject(err)
      }
    }
    w.onerror = (e) => {
      if (worker !== w) return
      const device = activeDevice
      if (device === 'webgpu') forceWasm = true
      fail(new SpeechWorkerError(e.message || 'Speech worker failed', true, device))
    }
    w.onmessageerror = () => {
      if (worker !== w) return
      const device = activeDevice
      if (device === 'webgpu') forceWasm = true
      fail(new SpeechWorkerError('Speech worker stopped responding', true, device))
    }
    if (keepAlive) {
      w.postMessage({ id: nextId++, op: 'keepAlive', active: true })
    }
    return w
  }

  /** Every open request fails and the next one starts a fresh worker. */
  const fail = (error: Error) => {
    idle.cancel()
    const open = [...pending.values()]
    pending.clear()
    killWorker()
    for (const p of open) p.reject(error)
  }

  const call = (body: SpeechBody, transfer: Transferable[] = []) =>
    new Promise<Result>((resolve, reject) => {
      const id = nextId++
      pending.set(id, { op: body.op, resolve, reject })
      if (body.op === 'transcribe') armWatchdog()
      start().postMessage({ ...body, id }, transfer)
    })

  /** The language the next dictation will likely be in. */
  const expected = (prefer?: string, multilingual?: boolean) =>
    multilingual
      ? (prefer ?? read(LANGUAGE_KEY) ?? pageLanguage())
      : (read(LANGUAGE_KEY) ?? prefer ?? pageLanguage())

  const prepare = (id: string, onProgress?: ProgressListener) => {
    idle.begin()
    let loading = loads.get(id)
    if (!loading) {
      const current = call({
        op: 'init',
        model: id,
        ...(forceWasm ? { forceWasm: true } : {}),
      }).then(() => undefined)
      loading = current
      loads.set(id, current)
      current.catch(() => {
        if (loads.get(id) === current) loads.delete(id)
      })
    }
    if (onProgress) {
      listeners.add(onProgress)
      const done = () => listeners.delete(onProgress)
      loading.then(done, done)
    }
    return loading.finally(() => idle.end())
  }

  const transcriber: Transcriber = {
    get modelId() {
      return model
    },
    local: true,
    ready(onProgress) {
      return prepare(expected() === 'ru' ? RUSSIAN_SPEECH_MODEL.id : model, onProgress)
    },
    prepare,
    setKeepAlive(active) {
      if (keepAlive === active) return
      keepAlive = active
      if (active) {
        idle.cancel()
      } else if (worker) {
        idle.begin()
        idle.end()
      }
      if (worker) {
        void call({ op: 'keepAlive', active }).catch(() => undefined)
      }
    },
    setModel(id) {
      if (id === model || !MODEL_IDS.includes(id)) return
      model = id
      loads.delete(id)
      write(MODEL_KEY, id)
    },
    unload() {
      epoch++
      forceWasm = false
      fail(new Error('The speech model was removed'))
    },
    async transcribe(audio, opts) {
      idle.begin()
      const myEpoch = epoch
      try {
        const rawSamples = audio instanceof Float32Array ? audio : await decodeAudio(audio)
        const started = performance.now()
        const runOnce = () => {
          const samples = rawSamples.slice()
          return call(
            {
              op: 'transcribe',
              whisper: model,
              audio: samples,
              ...(opts?.language
                ? { language: opts.language }
                : { prefer: expected(opts?.prefer, opts?.multilingual) }),
              ...(opts?.languages ? { languages: opts.languages } : {}),
              ...(opts?.prompt ? { prompt: opts.prompt } : {}),
              ...(opts?.multilingual ? { multilingual: true } : {}),
              ...(forceWasm ? { forceWasm: true } : {}),
            },
            [samples.buffer],
          )
        }
        let res: Result
        try {
          res = await runOnce()
        } catch (err) {
          // Worker crashed or poisoned (e.g. WebGPU device lost or WASM OOM): retry once on a
          // freshly respawned worker (already switched to WASM if WebGPU failed).
          if (myEpoch !== epoch || !(err instanceof SpeechWorkerError && err.poisoned)) throw err
          res = await runOnce()
        }
        const text = res.text ?? ''
        const language = res.language ?? opts?.language ?? 'auto'
        // Don't let multilingual call chunks hijack single-language dictation's remembered language.
        if (text && language !== 'auto' && !opts?.multilingual) write(LANGUAGE_KEY, language)
        return {
          text,
          language,
          durationMs: Math.round(performance.now() - started),
          ...(res.model ? { modelId: res.model } : {}),
        }
      } finally {
        idle.end()
      }
    },
  }
  return transcriber
}
