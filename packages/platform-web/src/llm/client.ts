import {
  type DeviceHardware,
  LOCAL_LLM_MODELS,
  type LocalLlm,
  type LocalLlmRuntime,
  type LocalLlmStatus,
  type ProgressListener,
} from '@fixnote/core'
import { createIdleTimer } from '../idle'
import type { LlmBody, LlmResponse, LocalChatMessage } from './protocol'

const IDLE_VISIBLE_MS = 12 * 60_000
const IDLE_HIDDEN_MS = 90_000
const IDLE_BENCHMARK_MS = 60_000
const BENCHMARK_TIMEOUT_MS = 20_000
const CONNECT_TIMEOUT_MS = 30_000
const DOWNLOAD_STALL_TIMEOUT_MS = 45_000
const COMPILE_TIMEOUT_MS = 60_000

/** Models > 2 GB (Qwen3 4B) require WebGPU; smaller models (0.6B, Gemma 3 1B) also run on CPU/WASM. */
function canRunOnWasm(modelId: string): boolean {
  for (const info of Object.values(LOCAL_LLM_MODELS)) {
    if (info.id === modelId) return info.approxBytes <= 1.2e9
  }
  return true
}

class WorkerCallError extends Error {
  constructor(
    message: string,
    readonly device?: 'webgpu' | 'wasm',
    readonly oom?: boolean,
    readonly poisoned?: boolean,
  ) {
    super(message)
  }
}

class UnloadedError extends Error {
  readonly unloaded = true
  constructor(message = 'The local model was stopped') {
    super(message)
  }
}

/**
 * A language model in a dedicated worker (transformers.js, WebGPU when there is one), the same on
 * the web and in the desktop app. Its `fetch` answers like an OpenAI chat endpoint, so the rest of
 * the app (assistant, AI edits, Tidy, call summaries) uses it like any other provider.
 */
export function createLocalLlm(): LocalLlm {
  let worker: Worker | null = null
  let nextId = 1
  let epoch = 0
  let loadedModelId: string | null = null
  let activeOps = 0
  let lastEmitted: LocalLlmRuntime = { modelId: null, busy: false }
  let afterBenchmark = false
  /** Remember WebGPU failure across clean worker restarts for this session. */
  let forceWasm = false
  const pending = new Map<
    number,
    {
      resolve: (stats: Stats) => void
      reject: (e: Error) => void
      onText?: (t: string) => void
    }
  >()
  const listeners = new Set<ProgressListener>()
  const statusListeners = new Set<(status: LocalLlmStatus) => void>()
  const runtimeListeners = new Set<(state: LocalLlmRuntime) => void>()

  const currentRuntime = (): LocalLlmRuntime => ({
    modelId: worker ? loadedModelId : null,
    busy: worker !== null && activeOps > 0,
  })

  const emitRuntime = () => {
    const next = currentRuntime()
    if (next.modelId === lastEmitted.modelId && next.busy === lastEmitted.busy) return
    lastEmitted = next
    for (const l of runtimeListeners) l(next)
  }

  const idle = createIdleTimer({
    visibleMs: IDLE_VISIBLE_MS,
    hiddenMs: IDLE_HIDDEN_MS,
    isLive: () => worker !== null,
    onIdle: () => llm.unload(),
  })

  const killWorker = () => {
    worker?.terminate()
    worker = null
    loadedModelId = null
    activeOps = 0
    emitRuntime()
  }

  const start = () => {
    if (worker) return worker
    worker = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
      name: 'fixnote-llm',
    })
    worker.onmessage = (e: MessageEvent<LlmResponse>) => {
      const msg = e.data
      if (msg.kind === 'progress') {
        for (const l of listeners) l(msg.progress)
        if (msg.status) {
          for (const s of statusListeners) s(msg.status)
        }
        return
      }
      const p = pending.get(msg.id)
      if (!p) return
      if (msg.kind === 'text') {
        p.onText?.(msg.text)
        return
      }
      pending.delete(msg.id)
      if (msg.ok) {
        p.resolve({ tokens: msg.tokens ?? 0, ms: msg.ms ?? 0, device: msg.device })
      } else {
        // transformers.js poisons its module-level webInitChain/webInferenceChain on any ONNX error;
        // terminate the worker immediately so the next call starts clean.
        if (msg.poisoned) killWorker()
        p.reject(new WorkerCallError(msg.error, msg.device, msg.oom, msg.poisoned))
      }
    }
    worker.onerror = (e) => fail(new Error(e.message || 'The local model stopped'))
    worker.onmessageerror = () => fail(new Error('The local model worker stopped responding'))
    return worker
  }

  const fail = (error: Error) => {
    idle.cancel()
    afterBenchmark = false
    const open = [...pending.values()]
    pending.clear()
    killWorker()
    for (const p of open) p.reject(error)
  }

  const call = (body: LlmBody, onText?: (t: string) => void, signal?: AbortSignal) =>
    new Promise<Stats>((resolve, reject) => {
      const id = nextId++
      const stop = () => worker?.postMessage({ op: 'stop', id: 0, targetId: id })
      signal?.addEventListener('abort', stop, { once: true })
      const finishOp = () => {
        activeOps = Math.max(0, activeOps - 1)
        emitRuntime()
      }
      pending.set(id, {
        resolve: (stats) => {
          signal?.removeEventListener('abort', stop)
          finishOp()
          resolve(stats)
        },
        reject: (err) => {
          signal?.removeEventListener('abort', stop)
          finishOp()
          reject(err)
        },
        ...(onText ? { onText } : {}),
      })
      const w = start()
      if ('model' in body) loadedModelId = body.model
      activeOps++
      emitRuntime()
      w.postMessage({ ...body, id })
    })

  /** Runs `run` with a main-thread watchdog that catches synchronous C++/WASM/WebGPU deadlocks. */
  const withLoadWatchdog = async <T>(
    run: () => Promise<T>,
    onProgress?: ProgressListener,
    onStatus?: (status: LocalLlmStatus) => void,
  ): Promise<T> => {
    if (onProgress) listeners.add(onProgress)
    let watchdog: ReturnType<typeof setTimeout> | undefined
    let currentStage: LocalLlmStatus['stage'] = 'connecting'
    const clearWatchdog = () => {
      if (watchdog !== undefined) {
        clearTimeout(watchdog)
        watchdog = undefined
      }
    }
    const armWatchdog = (stage: LocalLlmStatus['stage']) => {
      currentStage = stage
      clearWatchdog()
      const ms =
        stage === 'downloading'
          ? DOWNLOAD_STALL_TIMEOUT_MS
          : stage === 'connecting' || stage === 'fallback'
            ? CONNECT_TIMEOUT_MS
            : COMPILE_TIMEOUT_MS
      watchdog = setTimeout(() => {
        fail(
          new Error(
            currentStage === 'downloading'
              ? 'Model download stalled (no data received for 45s)'
              : `Model initialization timed out during ${currentStage}`,
          ),
        )
      }, ms)
    }
    const trackStatus = (status: LocalLlmStatus) => {
      armWatchdog(status.stage)
      onStatus?.(status)
    }
    statusListeners.add(trackStatus)
    armWatchdog('connecting')
    try {
      return await run()
    } finally {
      clearWatchdog()
      if (onProgress) listeners.delete(onProgress)
      statusListeners.delete(trackStatus)
    }
  }

  const loadWithFallback = async (
    model: string,
    onProgress?: ProgressListener,
    onStatus?: (status: LocalLlmStatus) => void,
  ) => {
    const myEpoch = epoch
    try {
      await withLoadWatchdog(() => call({ op: 'load', model, forceWasm }), onProgress, onStatus)
    } catch (err) {
      // Never respawn a worker after an explicit unload/cancel/stop.
      if (myEpoch !== epoch || err instanceof UnloadedError) throw err
      // Clean-worker WebGPU -> WASM fallback for models that fit in 32-bit WASM.
      if (!forceWasm && canRunOnWasm(model)) {
        forceWasm = true
        killWorker()
        const fb: LocalLlmStatus = { stage: 'fallback', progress: 0, device: 'wasm' }
        onStatus?.(fb)
        for (const s of statusListeners) s(fb)
        await withLoadWatchdog(
          () => call({ op: 'load', model, forceWasm: true }),
          onProgress,
          onStatus,
        )
        return
      }
      throw err
    }
  }

  const generateWithRecovery = async (
    model: string,
    messages: LocalChatMessage[],
    opts: { maxTokens: number; temperature: number },
    onText: (t: string) => void,
    signal?: AbortSignal,
  ): Promise<Stats> => {
    // Disarm load watchdog once the first token streams (long generations are allowed to run).
    let streamed = false
    let watchdog: ReturnType<typeof setTimeout> | undefined
    const clearWatchdog = () => {
      if (watchdog !== undefined) {
        clearTimeout(watchdog)
        watchdog = undefined
      }
    }
    const arm = (ms: number, label: string) => {
      clearWatchdog()
      if (streamed) return
      watchdog = setTimeout(() => fail(new Error(label)), ms)
    }
    const trackStatus = (status: LocalLlmStatus) => {
      if (streamed) return
      arm(
        status.stage === 'downloading' ? DOWNLOAD_STALL_TIMEOUT_MS : COMPILE_TIMEOUT_MS,
        `Local model timed out during ${status.stage}`,
      )
    }
    statusListeners.add(trackStatus)
    const wrappedText = (t: string) => {
      if (!streamed) {
        streamed = true
        clearWatchdog()
      }
      onText(t)
    }
    const runOnce = (compactPromptCap = false) =>
      call(
        { op: 'generate', model, messages, ...opts, forceWasm, compactPromptCap },
        wrappedText,
        signal,
      )

    const myEpoch = epoch
    try {
      try {
        return await runOnce(false)
      } catch (err) {
        if (myEpoch !== epoch || err instanceof UnloadedError || signal?.aborted || streamed)
          throw err
        const wErr = err instanceof WorkerCallError ? err : null
        // Out of VRAM on WebGPU -> clean worker restart on WASM (for models that fit WASM).
        if (!forceWasm && wErr?.oom && canRunOnWasm(model)) {
          forceWasm = true
          killWorker()
          return await runOnce(false)
        }
        // Already on WASM and OOM -> clean worker restart with compact prompt cap.
        if (forceWasm && wErr?.oom) {
          killWorker()
          return await runOnce(true)
        }
        throw err
      }
    } finally {
      clearWatchdog()
      statusListeners.delete(trackStatus)
    }
  }

  const llm: LocalLlm = {
    load(model, onProgress, onStatus) {
      afterBenchmark = false
      idle.begin()
      return loadWithFallback(model, onProgress, onStatus).finally(() =>
        idle.end(afterBenchmark ? IDLE_BENCHMARK_MS : undefined),
      )
    },
    onStatus(cb) {
      statusListeners.add(cb)
      return () => {
        statusListeners.delete(cb)
      }
    },
    runtime: currentRuntime,
    onRuntime(cb) {
      runtimeListeners.add(cb)
      return () => {
        runtimeListeners.delete(cb)
      }
    },
    async benchmark(model) {
      afterBenchmark = true
      idle.begin()
      const ac = new AbortController()
      let hardTimer: ReturnType<typeof setTimeout> | undefined
      const softTimer = setTimeout(() => ac.abort(), BENCHMARK_TIMEOUT_MS)
      try {
        // Short 16-token probe with a hard cap so a slow WASM/WebKit run never hangs installation.
        const { tokens, ms } = await Promise.race([
          generateWithRecovery(
            model,
            [{ role: 'user', content: 'Write one short sentence about notes.' }],
            { maxTokens: 16, temperature: 0 },
            () => undefined,
            ac.signal,
          ),
          new Promise<never>((_, reject) => {
            hardTimer = setTimeout(
              () => reject(new Error('Benchmark timed out')),
              BENCHMARK_TIMEOUT_MS + 4_000,
            )
          }),
        ])
        return tokens && ms ? (tokens / ms) * 1000 : 0
      } finally {
        clearTimeout(softTimer)
        if (hardTimer !== undefined) clearTimeout(hardTimer)
        idle.end(afterBenchmark ? IDLE_BENCHMARK_MS : undefined)
      }
    },
    hardware,
    unload() {
      epoch++
      forceWasm = false
      fail(new UnloadedError())
    },
    fetch: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        model: string
        messages: { role: string; content?: unknown }[]
        max_tokens?: number
        temperature?: number
      }
      const messages = toLocal(body.messages)
      const encoder = new TextEncoder()
      let closed = false
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (data: unknown) => {
            if (closed) return
            try {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`))
            } catch {
              closed = true
            }
          }
          const close = () => {
            if (closed) return
            closed = true
            try {
              controller.close()
            } catch {
              // Already closed/cancelled.
            }
          }
          afterBenchmark = false
          idle.begin()
          generateWithRecovery(
            body.model,
            messages,
            { maxTokens: body.max_tokens ?? 1024, temperature: body.temperature ?? 0.3 },
            (text) => send({ choices: [{ delta: { content: text } }] }),
            init?.signal ?? undefined,
          )
            .then(
              () => {
                if (!closed) {
                  try {
                    controller.enqueue(encoder.encode('data: [DONE]\n\n'))
                  } catch {
                    closed = true
                  }
                }
                close()
              },
              (err: unknown) => {
                send({ error: { message: err instanceof Error ? err.message : String(err) } })
                close()
              },
            )
            .finally(() => idle.end(afterBenchmark ? IDLE_BENCHMARK_MS : undefined))
        },
        cancel() {
          closed = true
        },
      })
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
    }) as typeof fetch,
  }
  return llm
}

type Stats = { tokens: number; ms: number; device?: 'webgpu' | 'wasm' | undefined }

/** What the app can learn of the hardware here (DeviceHardware, core/device-fit). */
async function hardware(): Promise<DeviceHardware> {
  type GpuDevice = { destroy?: () => void }
  type Adapter = {
    isFallbackAdapter?: boolean
    info?: { vendor?: string; architecture?: string; description?: string }
    features?: { has(name: string): boolean }
    limits?: { maxBufferSize?: number }
    requestDevice?: () => Promise<GpuDevice>
  }
  const nav = navigator as Navigator & {
    gpu?: { requestAdapter(): Promise<Adapter | null> }
    deviceMemory?: number
    userAgentData?: { platform?: string }
  }
  let adapter: Adapter | null = null
  let usableGpu = false
  try {
    adapter = (await nav.gpu?.requestAdapter()) ?? null
    if (adapter && !adapter.isFallbackAdapter) {
      if (typeof adapter.requestDevice === 'function') {
        const device = await adapter.requestDevice()
        device.destroy?.()
      }
      usableGpu = true
    }
  } catch {
    adapter = null
    usableGpu = false
  }
  const info = adapter?.info ?? {}
  const vendor = `${info.vendor ?? ''} ${info.architecture ?? ''} ${info.description ?? ''}`
    .toLowerCase()
    .trim()
  const mac = /mac/i.test(nav.userAgentData?.platform ?? navigator.userAgent)
  return {
    gpu: usableGpu,
    // A Mac whose GPU is from Apple is Apple Silicon (Intel Macs report intel or amd).
    appleSilicon: usableGpu && mac && /apple|metal-3/.test(vendor),
    discreteGpu: usableGpu && /nvidia|radeon|\barc\b/.test(vendor),
    memoryGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    cores: navigator.hardwareConcurrency || 4,
    shaderF16: usableGpu ? Boolean(adapter?.features?.has('shader-f16')) : false,
    maxBufferBytes:
      usableGpu && typeof adapter?.limits?.maxBufferSize === 'number'
        ? adapter.limits.maxBufferSize
        : null,
  }
}

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map((p) => (typeof p === 'object' && p && 'text' in p ? String(p.text) : ''))
          .join('')
      : ''

/**
 * Chat messages as a small model's template takes them: no tool roles (the app's tool results
 * become plain notes from the user), no empty turns, one system message first, and strictly
 * alternating user/assistant turns starting with `user` (required by Gemma 3's chat template).
 */
export function toLocal(messages: { role: string; content?: unknown }[]): LocalChatMessage[] {
  const out: LocalChatMessage[] = []
  for (const m of messages) {
    const text = textOf(m.content).trim()
    if (!text) continue
    const role =
      m.role === 'system' && !out.length ? 'system' : m.role === 'assistant' ? 'assistant' : 'user'
    // Strict alternation templates (Gemma 3) reject a conversation that starts with `assistant`.
    const hasNonSystem = out.some((item) => item.role !== 'system')
    if (role === 'assistant' && !hasNonSystem) continue
    const content = m.role === 'tool' ? `Result from the notes:\n${text}` : text
    const last = out.at(-1)
    // Two turns of one side in a row confuse small models: they are joined.
    if (last && last.role === role && role !== 'system') last.content += `\n\n${content}`
    else out.push({ role, content })
  }
  return out
}
