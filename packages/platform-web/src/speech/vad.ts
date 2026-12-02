import type * as Ort from 'onnxruntime-web'

type OrtModule = typeof Ort

const RATE = 16_000
/** Silero v5 hears 512 samples (32 ms) at a time, after the last 64 of the frame before. */
const FRAME = 512
const CONTEXT = 64

export interface Span {
  start: number
  end: number
}

/** Silero's own defaults, a little more forgiving of pauses inside a phrase. */
const ON = 0.5
const OFF = 0.35
const MIN_SPEECH_MS = 250
const MERGE_MS = 400

/** Stretches of speech, in samples, from Silero's per-frame probabilities. */
export function speechSpans(probs: ArrayLike<number>, frame = FRAME, rate = RATE): Span[] {
  const spans: Span[] = []
  let start = -1
  for (let i = 0; i < probs.length; i++) {
    const p = probs[i] as number
    if (start < 0 && p >= ON) start = i
    else if (start >= 0 && p < OFF) {
      spans.push({ start: start * frame, end: i * frame })
      start = -1
    }
  }
  if (start >= 0) spans.push({ start: start * frame, end: probs.length * frame })
  const merged: Span[] = []
  for (const span of spans) {
    const last = merged.at(-1)
    if (last && span.start - last.end < (MERGE_MS * rate) / 1000) last.end = span.end
    else merged.push({ ...span })
  }
  return merged.filter((s) => s.end - s.start >= (MIN_SPEECH_MS * rate) / 1000)
}

/**
 * Keeps only the stretches where someone speaks (padded by `padMs` on each side); null when
 * nobody speaks in it. Short pauses inside a phrase stay, while long internal silences are
 * squeezed to 200 ms so Whisper never hallucinates over dead air between two noises.
 */
export function trimToSpeech(
  audio: Float32Array,
  spans: readonly Span[],
  padMs = 250,
  rate = RATE,
): Float32Array | null {
  if (!spans.length) return null
  const pad = Math.round((padMs * rate) / 1000)
  const keepGap = Math.round((600 * rate) / 1000)
  const spacer = Math.round((200 * rate) / 1000)
  const merged: Span[] = []
  for (const s of spans) {
    const start = Math.max(0, s.start - pad)
    const end = Math.min(audio.length, s.end + pad)
    if (end <= start) continue
    const last = merged.at(-1)
    if (last && start - last.end <= keepGap) last.end = Math.max(last.end, end)
    else merged.push({ start, end })
  }
  if (!merged.length) return null
  if (merged.length === 1) {
    const only = merged[0] as Span
    return audio.subarray(only.start, only.end)
  }
  const total = merged.reduce((sum, s) => sum + (s.end - s.start), 0) + spacer * (merged.length - 1)
  const out = new Float32Array(total)
  let at = 0
  for (let i = 0; i < merged.length; i++) {
    const s = merged[i] as Span
    out.set(audio.subarray(s.start, s.end), at)
    at += s.end - s.start
    if (i < merged.length - 1) at += spacer
  }
  return out
}

/** Silero VAD on the device: where people speak in a recording. */
export class SileroVad {
  private constructor(
    private readonly ort: OrtModule,
    private readonly session: Ort.InferenceSession,
  ) {}

  static async load(ort: OrtModule, model: Uint8Array): Promise<SileroVad> {
    const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
    return new SileroVad(ort, session)
  }

  /** The probability of speech in each 32 ms frame. */
  async probabilities(audio: Float32Array): Promise<Float32Array> {
    const { ort } = this
    const count = Math.ceil(audio.length / FRAME)
    const out = new Float32Array(count)
    let state: Ort.Tensor = new ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128])
    const sr = new ort.Tensor('int64', BigInt64Array.from([BigInt(RATE)]), [])
    const input = new Float32Array(CONTEXT + FRAME)
    try {
      for (let i = 0; i < count; i++) {
        // The context is the end of the previous frame (zeros before the first).
        input.copyWithin(0, FRAME, FRAME + CONTEXT)
        if (i === 0) input.fill(0, 0, CONTEXT)
        input.fill(0, CONTEXT)
        input.set(audio.subarray(i * FRAME, (i + 1) * FRAME), CONTEXT)
        const frameTensor = new ort.Tensor('float32', input.slice(), [1, CONTEXT + FRAME])
        let result: Ort.InferenceSession.OnnxValueMapType | null = null
        let prevState: Ort.Tensor | null = null
        try {
          result = await this.session.run({
            input: frameTensor,
            state,
            sr,
          })
          const nextState = result.stateN as Ort.Tensor | undefined
          if (nextState && nextState !== state) {
            prevState = state
            state = nextState
          }
          out[i] = (result.output?.data as Float32Array | undefined)?.[0] ?? 0
        } finally {
          frameTensor.dispose()
          prevState?.dispose()
          result?.output?.dispose()
        }
      }
    } finally {
      state.dispose()
      sr.dispose()
    }
    return out
  }

  async spans(audio: Float32Array): Promise<Span[]> {
    return speechSpans(await this.probabilities(audio))
  }

  release() {
    void this.session.release()
  }
}
