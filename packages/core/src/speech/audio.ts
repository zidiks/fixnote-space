/** The sample rate speech models take. */
export const SPEECH_RATE = 16_000

/** Loudness is measured over this many milliseconds when looking for a quiet place to cut. */
const STEP_MS = 20

/**
 * The quietest place between `from` and `to` (sample indexes), to cut a recording where nobody
 * is in the middle of a word. Ties go to the latest place, so a piece is as long as it may be.
 */
export function quietestCut(
  samples: Float32Array,
  from: number,
  to: number,
  rate = SPEECH_RATE,
): number {
  const step = Math.max(1, Math.round((rate * STEP_MS) / 1000))
  const start = Math.max(0, Math.min(from, samples.length))
  const end = Math.max(start, Math.min(to, samples.length))
  if (end - start < step) return end
  let best = end
  let quietest = Infinity
  for (let at = start; at + step <= end; at += step) {
    let sum = 0
    for (let i = at; i < at + step; i++) sum += (samples[i] ?? 0) ** 2
    if (sum <= quietest) {
      quietest = sum
      best = at + Math.floor(step / 2)
    }
  }
  return best
}

/**
 * A recording in pieces of at most `maxS` seconds, each cut at the quietest place of its last
 * `lookS` seconds; together they are the whole recording.
 */
export function splitAtQuiet(
  samples: Float32Array,
  maxS: number,
  lookS = 4,
  rate = SPEECH_RATE,
): Float32Array[] {
  const max = Math.round(maxS * rate)
  const look = Math.min(max - 1, Math.round(lookS * rate))
  const out: Float32Array[] = []
  let at = 0
  while (samples.length - at > max) {
    const cut = quietestCut(samples, at + max - look, at + max, rate)
    out.push(samples.subarray(at, cut))
    at = cut
  }
  if (at < samples.length || !out.length) out.push(samples.subarray(at))
  return out
}

/** Frame size (32 ms at 16 kHz) for estimating active speech loudness. */
const NORM_FRAME = 512
/** Target RMS for active speech frames (matches typical AGC-leveled microphone speech). */
const TARGET_SPEECH_RMS = 0.08
/** Leave audio untouched when active speech is already at least this loud. */
const QUIET_SPEECH_RMS = 0.06
/** Minimum active-frame RMS considered real signal (below this is floor noise/silence). */
const MIN_ACTIVE_RMS = 0.001
/** Cap boost at +24 dB (16x) so low-level hiss is never blown up into speech. */
const MAX_GAIN = 16
/** Linear headroom before smooth soft-limiting kicks in on rare transient peaks. */
const SOFT_LIMIT = 0.92

/**
 * Brings quiet speech (typical of un-AGC'd system loopback audio at low app/mixer volume) up to
 * normal speech loudness before Silero VAD and GigaAM/Whisper. Already-loud audio (AGC'd mic)
 * and near-silent buffers are returned untouched.
 */
export function normalizeQuietSpeech(samples: Float32Array): Float32Array {
  if (samples.length < NORM_FRAME) return samples
  const activeRms: number[] = []
  let maxRms = 0
  for (let at = 0; at + NORM_FRAME <= samples.length; at += NORM_FRAME) {
    let sum = 0
    for (let i = at; i < at + NORM_FRAME; i++) {
      const v = samples[i] as number
      sum += v * v
    }
    const r = Math.sqrt(sum / NORM_FRAME)
    if (r > maxRms) maxRms = r
    if (r >= MIN_ACTIVE_RMS) activeRms.push(r)
  }
  if (!activeRms.length || maxRms < MIN_ACTIVE_RMS) return samples
  // Ignore silence and isolated loud clicks: use the 85th percentile of active frames.
  activeRms.sort((a, b) => a - b)
  const speechRms = activeRms[
    Math.min(activeRms.length - 1, Math.floor(activeRms.length * 0.85))
  ] as number
  if (speechRms >= QUIET_SPEECH_RMS) return samples
  const gain = Math.min(MAX_GAIN, TARGET_SPEECH_RMS / speechRms)
  if (gain <= 1.2) return samples
  const out = new Float32Array(samples.length)
  const headroom = 1 - SOFT_LIMIT
  for (let i = 0; i < samples.length; i++) {
    const scaled = (samples[i] as number) * gain
    if (scaled > SOFT_LIMIT)
      out[i] = SOFT_LIMIT + headroom * Math.tanh((scaled - SOFT_LIMIT) / headroom)
    else if (scaled < -SOFT_LIMIT)
      out[i] = -SOFT_LIMIT + headroom * Math.tanh((scaled + SOFT_LIMIT) / headroom)
    else out[i] = scaled
  }
  return out
}
