/// <reference lib="webworker" />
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

// Allow transformers.js to cache >2 GiB ONNX weight shards (e.g. Qwen3-4B) without Chromium's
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
/** Once WebGPU runs out of VRAM on this device, stay on WASM for the rest of the session. */
let forceWasm = false
const stopping = new InterruptableStoppingCriteria()

/** The GPU here: none, or one with or without 16-bit floats (older GPUs, e.g. NVIDIA Pascal). */
async function webGpu(): Promise<'none' | 'f16' | 'f32'> {
  if (forceWasm) return 'none'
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

/** Download progress summed over model files only, capped at 0.99 until the session is actually ready. */
function progressReporter() {
  const files = new Map<string, { loaded: number; total: number }>()
  let last = -1
  return (p: { status: string; file?: string; loaded?: number; total?: number }) => {
    if (p.status !== 'progress' || !p.file || !p.total) return
    files.set(p.file, { loaded: p.loaded ?? 0, total: p.total })
    let sum = 0
    let all = 0
    for (const f of files.values()) {
      sum += f.loaded
      all += f.total
    }
    const raw = all ? sum / all : 0
    // Reserve 1.0 for when the model session + probe actually finish; never jump early to "measuring".
    const progress = Math.min(0.99, Math.max(0, raw))
    if (last >= 0 && progress - last < 0.01 && progress < 0.99) return
    last = progress
    self.postMessage({ kind: 'progress', progress } satisfies LlmResponse)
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
  // Do not attach progressReporter to the tiny tokenizer: otherwise its 100% completion latches
  // the progress bar to 100% before the multi-GB model weights have even started downloading.
  const tokenizer = await AutoTokenizer.from_pretrained(id)
  const report = progressReporter()
  const model = await AutoModelForCausalLM.from_pretrained(id, {
    device,
    // 16-bit weights only where the GPU computes in 16 bits; elsewhere 4-bit with 32-bit math.
    dtype: device === 'webgpu' && f16 ? 'q4f16' : 'q4',
    progress_callback: report,
  })
  // Signal weights are downloaded and the runtime is now compiling/probing the session.
  self.postMessage({ kind: 'progress', progress: 0.99 } satisfies LlmResponse)
  // One token through the model: a GPU that loads it but cannot run it fails here, not mid-answer.
  try {
    await probeModel(tokenizer, model)
  } catch (err) {
    await model.dispose().catch(() => {})
    throw err
  }
  return { tokenizer, model, device }
}

async function disposeCurrent() {
  const prev = current
  current = null
  if (!prev) return
  await prev.loaded.then(({ model }) => model.dispose()).catch(() => {})
}

function load(id: string): Promise<Loaded> {
  if (current?.id === id) return current.loaded
  const prev = current
  current = null
  const loaded = (async () => {
    if (prev) await prev.loaded.then(({ model }) => model.dispose()).catch(() => {})
    await runtime
    const gpu = await webGpu()
    if (gpu !== 'none') {
      try {
        return await create(id, 'webgpu', gpu === 'f16')
      } catch {
        // Driver or adapter trouble: fall back to CPU/WASM and reset progress for its weights.
        forceWasm = true
        self.postMessage({ kind: 'progress', progress: 0 } satisfies LlmResponse)
      }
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

/**
 * Prefills long prompts in small chunks so ONNX Runtime never allocates a multi-gigabyte
 * `[1, seq_len, 151936]` logits tensor in one `OrtRun()` call (which causes `std::bad_alloc`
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
  const keepOne = new Tensor('int64', [1n], [])
  let past: DynamicCache | null = null
  try {
    for (let offset = 0; offset < total - 1; offset += chunkSize) {
      if (stopping.interrupted) break
      const end = Math.min(offset + chunkSize, total - 1)
      const chunkIds = inputIds.slice(null, [offset, end])
      const chunkMask = attentionMask.slice(null, [0, end])
      const outputs = (await model.forward({
        input_ids: chunkIds,
        attention_mask: chunkMask,
        num_logits_to_keep: keepOne,
        ...(past ? { past_key_values: past } : {}),
      })) as Record<string, Tensor>
      past = updateKvCache(outputs, past)
    }
    return past
  } catch (err) {
    await past?.dispose().catch(() => {})
    throw err
  }
}

/** Qwen3 thinks aloud unless its answer starts with an empty thought: answers come straight. */
const NO_THINKING = '<think>\n\n</think>\n\n'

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
  const needsNoThink = /qwen3/i.test(req.model) && !templated.includes('</think>')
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
  let tokens = 0
  let first = 0
  const streamer = new TextStreamer(tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (text: string) =>
      self.postMessage({ kind: 'text', id: req.id, text } satisfies LlmResponse),
    // Speed from the first token on: the prompt's processing is not generation.
    token_callback_function: () => {
      if (!tokens) first = performance.now()
      tokens++
    },
  })

  const past = await prefillInChunks(model, inputIds, attentionMask, PREFILL_CHUNK[device])
  try {
    if (!stopping.interrupted) {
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
  }
  const ms = tokens > 1 ? performance.now() - first : 0
  return { tokens: Math.max(tokens - 1, 0), ms }
}

self.onmessage = async (event: MessageEvent<LlmRequest>) => {
  const req = event.data
  if (req.op === 'stop') {
    stopping.interrupt()
    return
  }
  try {
    let loaded = await load(req.model)
    if (req.op === 'load') {
      self.postMessage({
        kind: 'result',
        id: req.id,
        ok: true,
        device: loaded.device,
      } satisfies LlmResponse)
      return
    }
    let result: { tokens: number; ms: number }
    try {
      result = await runGeneration(loaded, req, MAX_PROMPT_TOKENS[loaded.device])
    } catch (err) {
      if (!isOomError(err)) throw err
      // Out of VRAM on WebGPU: release the GPU session and retry on WASM with smaller chunks.
      if (loaded.device === 'webgpu') {
        forceWasm = true
        await disposeCurrent()
        loaded = await load(req.model)
        result = await runGeneration(loaded, req, MAX_PROMPT_TOKENS.wasm)
      } else {
        // Already on WASM: retry once with a compact prompt cap before surfacing a clear OOM error.
        result = await runGeneration(loaded, req, RETRY_WASM_PROMPT_TOKENS)
      }
    }
    self.postMessage({
      kind: 'result',
      id: req.id,
      ok: true,
      device: loaded.device,
      tokens: result.tokens,
      ms: result.ms,
    } satisfies LlmResponse)
  } catch (err) {
    const message = isOomError(err)
      ? LOCAL_OOM_CODE
      : err instanceof Error
        ? err.message
        : String(err)
    self.postMessage({
      kind: 'result',
      id: req.id,
      ok: false,
      error: message,
    } satisfies LlmResponse)
  }
}
