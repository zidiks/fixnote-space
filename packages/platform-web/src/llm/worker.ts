/// <reference lib="webworker" />
import { LOCAL_LLM_MODELS, type LocalLlmStatus } from '@fixnote/core'
import {
  AutoModelForCausalLM,
  AutoTokenizer,
  DynamicCache,
  env,
  InterruptableStoppingCriteria,
  type PreTrainedModel,
  type PreTrainedTokenizer,
  Tensor,
  TextStreamer,
} from '@huggingface/transformers'
import { ortPaths } from '../ort'
import {
  isOomError,
  LOCAL_OOM_CODE,
  MAX_PROMPT_TOKENS,
  PREFILL_CHUNK,
  RETRY_WASM_PROMPT_TOKENS,
  trimTokenIds,
} from './budget'
import { installLargeResponsePatch } from './large-response'
import type { LlmRequest, LlmResponse } from './protocol'

declare const self: DedicatedWorkerGlobalScope

// Allow transformers.js to cache >2 GiB ONNX weight shards without Chromium's
// `Failed to construct 'Response': The ArrayBuffer/ArrayBufferView size exceeds the supported range`.
installLargeResponsePatch()

env.allowLocalModels = false
env.useBrowserCache = true
// Not a top-level await: a module worker still evaluating misses the first message in WebKit.
const runtime = (async () => {
  if (env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = await ortPaths()
})()

type Device = 'webgpu' | 'wasm'
type Loaded = { tokenizer: PreTrainedTokenizer; model: PreTrainedModel; device: Device }

/** One model in memory at a time; switching frees the other. */
let current: { id: string; loaded: Promise<Loaded> } | null = null
const stopping = new InterruptableStoppingCriteria()
let activeRequestId: number | null = null
const cancelledIds = new Set<number>()
/** Serializes all load/generate calls so concurrent messages never race on `stopping` or KV cache. */
let queue: Promise<void> = Promise.resolve()

/** The GPU here: none, or one with or without 16-bit floats (older GPUs, e.g. NVIDIA Pascal). */
async function webGpu(): Promise<'none' | 'f16' | 'f32'> {
  try {
    type GpuDevice = { destroy?: () => void }
    type Adapter = {
      features: { has(name: string): boolean }
      isFallbackAdapter?: boolean
      requestDevice?: () => Promise<GpuDevice>
    }
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<Adapter | null> } })
      .gpu
    const adapter = gpu ? await gpu.requestAdapter() : null
    if (!adapter || adapter.isFallbackAdapter) return 'none'
    // Verify the driver can actually create a WebGPU device before downloading multi-GB f16 weights.
    if (typeof adapter.requestDevice === 'function') {
      const device = await adapter.requestDevice()
      device.destroy?.()
    }
    return adapter.features.has('shader-f16') ? 'f16' : 'f32'
  } catch {
    return 'none'
  }
}

function expectedModelBytes(id: string): number {
  for (const info of Object.values(LOCAL_LLM_MODELS)) {
    if (info.id === id) return info.approxBytes
  }
  return 0
}

function emitStatus(status: LocalLlmStatus) {
  self.postMessage({ kind: 'progress', progress: status.progress, status } satisfies LlmResponse)
}

/**
 * Download progress summed over all model files, anchored by `expectedBytes` so finishing tiny
 * metadata files (`config.json`, `generation_config.json`) never spikes the bar to 99%.
 */
function progressReporter(device: Device, expectedBytes: number) {
  const files = new Map<string, { loaded: number; total: number; done: boolean }>()
  let lastEmit = 0
  let lastProgress = -1
  let enteredCompile = false

  return (p: { status: string; file?: string; loaded?: number; total?: number }) => {
    if (!p.file) return
    if (p.status === 'progress' && p.total) {
      files.set(p.file, { loaded: p.loaded ?? 0, total: p.total, done: false })
    } else if (p.status === 'done') {
      const prev = files.get(p.file)
      if (prev) files.set(p.file, { ...prev, loaded: prev.total, done: true })
    } else {
      return
    }

    let sumLoaded = 0
    let sumTotal = 0
    let allDone = files.size > 0
    let hasBigWeight = false
    for (const [name, f] of files) {
      sumLoaded += f.loaded
      sumTotal += f.total
      if (!f.done) allDone = false
      if (f.total >= 50e6 || name.includes('.onnx_data')) hasBigWeight = true
    }

    const effectiveTotal = Math.max(sumTotal, expectedBytes)
    const progress = effectiveTotal ? Math.min(0.99, Math.max(0, sumLoaded / effectiveTotal)) : 0

    if (p.status === 'done' && allDone && hasBigWeight && !enteredCompile) {
      enteredCompile = true
      emitStatus({
        stage: 'compiling',
        progress: 0.99,
        loadedBytes: sumLoaded,
        totalBytes: sumTotal || effectiveTotal,
        device,
      })
      return
    }

    const now = performance.now()
    if (
      lastProgress >= 0 &&
      Math.abs(progress - lastProgress) < 0.005 &&
      now - lastEmit < 250 &&
      progress < 0.99
    ) {
      return
    }
    lastProgress = progress
    lastEmit = now
    emitStatus({
      stage: 'downloading',
      progress,
      loadedBytes: sumLoaded,
      totalBytes: effectiveTotal,
      device,
    })
  }
}

const PROBE_TIMEOUT_MS = 25_000

async function probeModel(tokenizer: PreTrainedTokenizer, model: PreTrainedModel) {
  const probe = tokenizer('Hi', { add_special_tokens: false })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      model.generate({ ...probe, max_new_tokens: 1, do_sample: false }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          stopping.interrupt()
          reject(new Error('Model initialization timed out'))
        }, PROBE_TIMEOUT_MS)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    stopping.reset()
  }
}

async function create(id: string, device: Device, f16: boolean): Promise<Loaded> {
  const expected = expectedModelBytes(id)
  emitStatus({ stage: 'connecting', progress: 0, totalBytes: expected || undefined, device })
  const tokenizer = await AutoTokenizer.from_pretrained(id)
  const report = progressReporter(device, expected)
  const model = await AutoModelForCausalLM.from_pretrained(id, {
    device,
    // 16-bit weights only where the GPU computes in 16 bits; elsewhere 4-bit with 32-bit math.
    dtype: device === 'webgpu' && f16 ? 'q4f16' : 'q4',
    progress_callback: report,
  })
  emitStatus({ stage: 'probing', progress: 0.99, device })
  // One token through the model: a GPU that loads it but cannot run it fails here, not mid-answer.
  try {
    await probeModel(tokenizer, model)
  } catch (err) {
    await model.dispose().catch(() => {})
    throw err
  }
  return { tokenizer, model, device }
}

/**
 * Loads `id` on either WebGPU or CPU/WASM. Never retries inside the same worker after an ONNX
 * failure because `@huggingface/transformers` keeps module-level `webInitChain`/`webInferenceChain`
 * without `.catch()`, so a failed session poisons the worker until `client.ts` terminates it.
 */
function load(id: string, forceWasm: boolean): Promise<Loaded> {
  if (current?.id === id) return current.loaded
  const prev = current
  current = null
  const loaded = (async () => {
    if (prev) await prev.loaded.then(({ model }) => model.dispose()).catch(() => {})
    await runtime
    const gpu = forceWasm ? 'none' : await webGpu()
    if (gpu !== 'none') {
      return create(id, 'webgpu', gpu === 'f16')
    }
    return create(id, 'wasm', false)
  })()
  const mine = { id, loaded }
  current = mine
  loaded.catch(() => {
    if (current === mine) current = null
  })
  return loaded
}

/** Extracts `present.*` KV tensors into a DynamicCache and immediately disposes logits/temp outputs. */
function updateKvCache(outputs: Record<string, Tensor>, past: DynamicCache | null): DynamicCache {
  const entries: Record<string, Tensor> = {}
  for (const [name, tensor] of Object.entries(outputs)) {
    if (name.startsWith('present')) {
      const key = name
        .replace('present_ssm', 'past_ssm')
        .replace('present_conv', 'past_conv')
        .replace('present_recurrent', 'past_recurrent')
        .replace('present_compressor', 'past_compressor')
        .replace('present_indexer', 'past_indexer')
        .replace('present', 'past_key_values')
      entries[key] = tensor
    } else if (tensor && typeof tensor.dispose === 'function') {
      tensor.dispose()
    }
  }
  if (past) {
    past.update(entries)
    return past
  }
  return new DynamicCache(entries)
}

function modelSupportsKeepLogits(model: PreTrainedModel): boolean {
  const sessions = (model as unknown as { sessions?: Record<string, { inputNames?: string[] }> })
    .sessions
  const session = sessions?.decoder_model_merged ?? sessions?.model
  return Boolean(session?.inputNames?.includes('num_logits_to_keep'))
}

/**
 * Prefills long prompts in small chunks so ONNX Runtime never allocates a multi-gigabyte
 * `[1, seq_len, vocab]` logits tensor in one `OrtRun()` call (which causes `std::bad_alloc`
 * on 32-bit WASM and low-VRAM GPUs). Leaves the last token for `model.generate()`.
 */
async function prefillInChunks(
  model: PreTrainedModel,
  inputIds: Tensor,
  attentionMask: Tensor,
  chunkSize: number,
): Promise<DynamicCache | null> {
  const total = inputIds.dims[1] ?? 0
  if (total <= chunkSize) return null
  const supportsKeep = modelSupportsKeepLogits(model)
  const keepOne = supportsKeep ? new Tensor('int64', [1n], []) : null
  let past: DynamicCache | null = null
  try {
    for (let offset = 0; offset < total - 1; offset += chunkSize) {
      if (stopping.interrupted) break
      const end = Math.min(offset + chunkSize, total - 1)
      const chunkIds = inputIds.slice(null, [offset, end])
      const chunkMask = attentionMask.slice(null, [0, end])
      try {
        const outputs = (await model.forward({
          input_ids: chunkIds,
          attention_mask: chunkMask,
          ...(keepOne ? { num_logits_to_keep: keepOne } : {}),
          ...(past ? { past_key_values: past } : {}),
        })) as Record<string, Tensor>
        past = updateKvCache(outputs, past)
      } finally {
        chunkIds.dispose?.()
        chunkMask.dispose?.()
      }
    }
    return past
  } catch (err) {
    await past?.dispose().catch(() => {})
    throw err
  } finally {
    keepOne?.dispose?.()
  }
}

/** Qwen3 thinking-capable models think aloud unless prefaced with an empty thought block. */
const NO_THINKING = '<think>\n\n</think>\n\n'
const isThinkingQwen3 = (modelId: string) =>
  /qwen3/i.test(modelId) && !/instruct-2507/i.test(modelId)

async function runGeneration(
  loaded: Loaded,
  req: Extract<LlmRequest, { op: 'generate' }>,
  maxPromptTokens: number,
): Promise<{ tokens: number; ms: number }> {
  const { tokenizer, model, device } = loaded
  const templated = tokenizer.apply_chat_template(req.messages, {
    add_generation_prompt: true,
    tokenize: false,
    enable_thinking: false,
  } as Parameters<PreTrainedTokenizer['apply_chat_template']>[1]) as string
  const needsNoThink = isThinkingQwen3(req.model) && !templated.trimEnd().endsWith('</think>')
  const prompt = needsNoThink ? templated + NO_THINKING : templated
  const raw = tokenizer(prompt, { add_special_tokens: false }) as {
    input_ids: Tensor
    attention_mask: Tensor
  }
  const trimmedIds = trimTokenIds(raw.input_ids.data as BigInt64Array, maxPromptTokens)
  const len = trimmedIds.length
  const inputIds =
    trimmedIds === raw.input_ids.data ? raw.input_ids : new Tensor('int64', trimmedIds, [1, len])
  const attentionMask =
    trimmedIds === raw.input_ids.data
      ? raw.attention_mask
      : new Tensor('int64', new BigInt64Array(len).fill(1n), [1, len])

  stopping.reset()
  if (cancelledIds.has(req.id)) return { tokens: 0, ms: 0 }
  let tokens = 0
  let first = 0
  const streamer = new TextStreamer(tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (text: string) => {
      if (!cancelledIds.has(req.id)) {
        self.postMessage({ kind: 'text', id: req.id, text } satisfies LlmResponse)
      }
    },
    // Speed from the first token on: the prompt's processing is not generation.
    token_callback_function: () => {
      if (!tokens) first = performance.now()
      tokens++
    },
  })

  let past: DynamicCache | null = null
  try {
    past = await prefillInChunks(model, inputIds, attentionMask, PREFILL_CHUNK[device])
    if (!stopping.interrupted && !cancelledIds.has(req.id)) {
      await model.generate({
        input_ids: inputIds,
        attention_mask: attentionMask,
        ...(past ? { past_key_values: past } : {}),
        max_new_tokens: req.maxTokens,
        do_sample: req.temperature > 0,
        // Qwen3 non-thinking mode degrades into loops at very low temperature; clamp to >= 0.5 when sampling.
        temperature: req.temperature > 0 ? Math.max(req.temperature, 0.5) : 0.01,
        top_p: 0.8,
        top_k: 20,
        // Mild penalty keeps Cyrillic morphology natural while still preventing repetition loops.
        repetition_penalty: req.temperature > 0 ? 1.05 : 1.0,
        streamer,
        stopping_criteria: stopping,
      })
    }
  } finally {
    await past?.dispose().catch(() => {})
    inputIds.dispose?.()
    attentionMask.dispose?.()
    if (inputIds !== raw.input_ids) raw.input_ids.dispose?.()
    if (attentionMask !== raw.attention_mask) raw.attention_mask.dispose?.()
  }
  const ms = tokens > 1 ? performance.now() - first : 0
  return { tokens: Math.max(tokens - 1, 0), ms }
}

async function handleRequest(req: Exclude<LlmRequest, { op: 'stop' }>) {
  if (cancelledIds.has(req.id)) {
    cancelledIds.delete(req.id)
    self.postMessage({
      kind: 'result',
      id: req.id,
      ok: true,
      tokens: 0,
      ms: 0,
    } satisfies LlmResponse)
    return
  }
  activeRequestId = req.id
  let activeDevice: Device | undefined
  try {
    const loaded = await load(req.model, Boolean(req.forceWasm))
    activeDevice = loaded.device
    if (req.op === 'load') {
      self.postMessage({
        kind: 'result',
        id: req.id,
        ok: true,
        device: loaded.device,
      } satisfies LlmResponse)
      return
    }
    const cap = req.compactPromptCap ? RETRY_WASM_PROMPT_TOKENS : MAX_PROMPT_TOKENS[loaded.device]
    const result = await runGeneration(loaded, req, cap)
    self.postMessage({
      kind: 'result',
      id: req.id,
      ok: true,
      device: loaded.device,
      tokens: result.tokens,
      ms: result.ms,
    } satisfies LlmResponse)
  } catch (err) {
    const oom = isOomError(err)
    const message = oom ? LOCAL_OOM_CODE : err instanceof Error ? err.message : String(err)
    self.postMessage({
      kind: 'result',
      id: req.id,
      ok: false,
      error: message,
      ...(activeDevice ? { device: activeDevice } : {}),
      oom,
      // Any ONNX failure poisons transformers.js's module-level webInitChain/webInferenceChain.
      poisoned: true,
    } satisfies LlmResponse)
  } finally {
    if (activeRequestId === req.id) activeRequestId = null
    cancelledIds.delete(req.id)
  }
}

self.onmessage = (event: MessageEvent<LlmRequest>) => {
  const req = event.data
  if (req.op === 'stop') {
    const target = req.targetId ?? activeRequestId
    if (target !== null && target !== undefined) cancelledIds.add(target)
    if (req.targetId === undefined || req.targetId === activeRequestId) {
      stopping.interrupt()
    }
    return
  }
  queue = queue.then(() => handleRequest(req)).catch(() => undefined)
}
