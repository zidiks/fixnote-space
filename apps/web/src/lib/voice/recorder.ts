import { useUi } from '../../app/store'
import { RATE, Resampler, Segmenter } from './segments'
import type { VadOptions } from './vad'

/** Longest voice note we keep going; prevents accidental overnight recording without cutting off long notes. */
export const MAX_RECORDING_MS = 60 * 60_000

export class MicrophoneError extends Error {
  constructor(
    readonly reason: 'denied' | 'missing' | 'busy' | 'other',
    message: string,
  ) {
    super(message)
    this.name = 'MicrophoneError'
  }
}

export interface AudioInputDevice {
  deviceId: string
  label: string
}

const PSEUDO_DEVICES = new Set(['default', 'communications'])

/** Lists available audio input devices, skipping Chromium's virtual default/communications aliases. */
export async function listMicrophones(): Promise<AudioInputDevice[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return []
  try {
    const all = await navigator.mediaDevices.enumerateDevices()
    const seen = new Set<string>()
    const inputs: AudioInputDevice[] = []
    for (const d of all) {
      if (d.kind !== 'audioinput') continue
      if (!d.deviceId || PSEUDO_DEVICES.has(d.deviceId) || seen.has(d.deviceId)) continue
      seen.add(d.deviceId)
      inputs.push({ deviceId: d.deviceId, label: d.label.trim() })
    }
    return inputs
  } catch {
    return []
  }
}

function errorName(err: unknown): string {
  return err instanceof DOMException ? err.name : err instanceof Error ? err.name : ''
}

function toMicrophoneError(err: unknown): MicrophoneError {
  const name = errorName(err)
  const reason =
    name === 'NotAllowedError' || name === 'SecurityError'
      ? 'denied'
      : name === 'NotFoundError' || name === 'OverconstrainedError'
        ? 'missing'
        : name === 'NotReadableError' || name === 'AbortError'
          ? 'busy'
          : 'other'
  return new MicrophoneError(reason, err instanceof Error ? err.message : String(err))
}

function isDenied(err: unknown): boolean {
  const name = errorName(err)
  return name === 'NotAllowedError' || name === 'SecurityError'
}

function isRetryable(err: unknown): boolean {
  const name = errorName(err)
  return (
    name === 'NotReadableError' ||
    name === 'OverconstrainedError' ||
    name === 'AbortError' ||
    name === 'NotFoundError'
  )
}

/**
 * Tries one device (or the OS default when `deviceId` is omitted):
 * - When `raw` is true (Call Summary): ALWAYS requests unprocessed capture (`echoCancellation: false`,
 *   `noiseSuppression: false`, `autoGainControl: false`). During an active Google Meet / Zoom / Teams
 *   call, requesting browser AEC/NS/AGC activates macOS `VoiceProcessingIO` (which ducks speaker volume
 *   and fights the call app's own built-in mic beamforming/AEC, making the user quiet or unheard without
 *   headphones) and on Windows triggers WASAPI Communications ducking, WebRTC AGC mic-slider fighting,
 *   and laptop Realtek/Intel SST mic-array APO conflicts.
 * - Otherwise (dictation):
 *   1. Echo/noise cancellation + mono (best quality when supported);
 *   2. Raw capture with all browser audio processing explicitly disabled, because Chromium/WebView2 on
 *      Windows still turns WebRTC APM / system AEC on for `{ audio: true }` and fails with
 *      `NotReadableError` on many USB webcam mics;
 *   3. Plain `{ audio: true }` / `{ audio: { deviceId } }` as a final fallback.
 */
async function tryOpenDevice(
  deviceId?: string,
  opts: { raw?: boolean } = {},
): Promise<MediaStream> {
  const id = deviceId ? { deviceId: { exact: deviceId } } : {}
  const rawConstraints: MediaStreamConstraints = {
    audio: {
      ...id,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  }
  const attempts: MediaStreamConstraints[] = opts.raw
    ? [
        rawConstraints,
        { audio: { ...id, echoCancellation: false } },
        { audio: deviceId ? { deviceId: { exact: deviceId } } : true },
      ]
    : [
        { audio: { ...id, echoCancellation: true, noiseSuppression: true, channelCount: 1 } },
        rawConstraints,
        { audio: deviceId ? { deviceId: { exact: deviceId } } : true },
      ]
  let lastError: unknown
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints)
    } catch (err) {
      if (isDenied(err) || !isRetryable(err)) throw err
      lastError = err
    }
  }
  throw lastError
}

/**
 * Opens the preferred (or default) microphone. When `fallback` is true (default), falls back to
 * the OS default and then any other working audio input device if the preferred/default source
 * cannot start (common on Windows when the default input is disconnected/busy while a USB webcam
 * mic is available).
 */
export async function openMicrophone(
  deviceId?: string | null,
  opts: { fallback?: boolean; raw?: boolean } = {},
): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new MicrophoneError('missing', 'MediaDevices API is unavailable')
  }
  const preferred = deviceId === undefined ? useUi.getState().microphoneId : deviceId
  const fallback = opts.fallback !== false
  const openOpts = opts.raw ? { raw: true } : undefined
  const tried = new Set<string>()
  let lastError: unknown

  if (preferred && !PSEUDO_DEVICES.has(preferred)) {
    tried.add(preferred)
    try {
      return await tryOpenDevice(preferred, openOpts)
    } catch (err) {
      if (isDenied(err) || !fallback) throw toMicrophoneError(err)
      lastError = err
    }
  }

  try {
    return await tryOpenDevice(undefined, openOpts)
  } catch (err) {
    if (isDenied(err) || !fallback || !isRetryable(err)) {
      throw toMicrophoneError(err)
    }
    lastError = err
  }

  // Last resort: try every concrete audioinput device (e.g. built-in webcam microphone when
  // Windows' default input device is unavailable or locked in exclusive mode).
  const devices = await listMicrophones()
  for (const d of devices) {
    if (tried.has(d.deviceId)) continue
    tried.add(d.deviceId)
    try {
      return await tryOpenDevice(d.deviceId, openOpts)
    } catch (err) {
      if (isDenied(err)) throw toMicrophoneError(err)
      lastError = err
    }
  }

  throw toMicrophoneError(lastError)
}

/**
 * Audio at 16 kHz, so the browser resamples the microphone with its own proper filter. Firefox
 * cannot connect a stream to a context of another rate: then the device's rate, and `Resampler`.
 * When `nativeRate` is true (Call Summary), keeps the OS hardware sample rate and resamples in JS
 * via `Resampler` so CoreAudio/WASAPI never renegotiate the active call's hardware rate.
 */
function openAudio(
  stream: MediaStream,
  opts: { nativeRate?: boolean } = {},
): {
  audio: AudioContext
  source: MediaStreamAudioSourceNode
} {
  if (!opts.nativeRate) {
    try {
      const audio = new AudioContext({ sampleRate: RATE })
      try {
        return { audio, source: audio.createMediaStreamSource(stream) }
      } catch {
        void audio.close()
      }
    } catch {
      // A rate the browser does not offer.
    }
  }
  const audio = new AudioContext()
  return { audio, source: audio.createMediaStreamSource(stream) }
}

/**
 * Records the microphone with MediaRecorder (Opus) and reports a 0..1 input level for the meter.
 * With `onPiece`, the recording is also cut at pauses as it goes (16 kHz, see `Segmenter`), so it
 * can be transcribed while the person speaks; stopping hands over the last piece before resolving.
 * The stream is released as soon as recording stops, so the OS "mic in use" indicator goes off.
 * A call keeps no recording (`keep: false`) and drops pieces nobody spoke in (`dropSilent`).
 */
export class Recorder {
  private stream: MediaStream | null = null
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private audio: AudioContext | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private analyser: AnalyserNode | null = null
  private processor: ScriptProcessorNode | null = null
  private mute: GainNode | null = null
  private frame = 0
  private resumeCheck: ReturnType<typeof setInterval> | null = null
  private segmenter: Segmenter | null = null
  private onPiece: ((pcm: Float32Array) => void) | null = null
  private ended = false

  async start(
    onLevel: (level: number) => void,
    onPiece?: (pcm: Float32Array) => void,
    opts: {
      keep?: boolean
      dropSilent?: boolean
      onEnded?: () => void
      deviceId?: string | null
      fallback?: boolean
      /** Passive raw capture without OS/browser AEC, NS, or AGC (used during active calls). */
      raw?: boolean
      vad?: Partial<VadOptions>
    } = {},
  ): Promise<void> {
    this.release()
    this.ended = false
    try {
      this.stream = await openMicrophone(opts.deviceId, {
        ...(opts.fallback !== undefined ? { fallback: opts.fallback } : {}),
        ...(opts.raw ? { raw: true } : {}),
      })
      this.chunks = []
      const notifyEnded = opts.onEnded
        ? () => {
            if (this.ended || !this.stream) return
            this.ended = true
            opts.onEnded?.()
          }
        : null
      if (notifyEnded) {
        for (const track of this.stream.getAudioTracks()) track.onended = notifyEnded
      }
      if (opts.keep !== false) {
        const mimeType = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'].find(
          (t) => MediaRecorder.isTypeSupported(t),
        )
        this.recorder = new MediaRecorder(this.stream, mimeType ? { mimeType } : undefined)
        this.recorder.ondataavailable = (e) => {
          if (e.data.size) this.chunks.push(e.data)
        }
        this.recorder.start(1000)
      }

      const { audio, source } = openAudio(this.stream, { nativeRate: opts.raw })
      this.audio = audio
      this.source = source
      // WKWebView / Safari may create AudioContext suspended or interrupt it when audio devices change.
      if (audio.state !== 'running') await audio.resume().catch(() => undefined)
      audio.onstatechange = () => {
        if (this.audio === audio && audio.state !== 'running' && audio.state !== 'closed') {
          void audio.resume().catch(() => undefined)
        }
      }
      let lastAudioProcessAt = Date.now()
      // Periodic recovery if WKWebView/Safari left the AudioContext suspended/interrupted or
      // silently stalled ScriptProcessorNode / ended tracks without firing a second event.
      this.resumeCheck = setInterval(() => {
        if (this.audio !== audio || audio.state === 'closed') return
        const tracks = this.stream?.getAudioTracks() ?? []
        if (tracks.length > 0 && tracks.every((t) => t.readyState === 'ended')) {
          notifyEnded?.()
          return
        }
        if (audio.state !== 'running') {
          void audio.resume().catch(() => undefined)
          return
        }
        if (onPiece) {
          const stalledMs = Date.now() - lastAudioProcessAt
          if (stalledMs >= 30_000) {
            notifyEnded?.()
          } else if (stalledMs >= 15_000) {
            void audio.resume().catch(() => undefined)
          }
        }
      }, 10_000)
      const analyser = audio.createAnalyser()
      analyser.fftSize = 512
      this.analyser = analyser
      source.connect(analyser)
      if (onPiece) {
        const segmenter = new Segmenter({
          dropSilent: opts.dropSilent ?? false,
          ...(opts.vad ? { vad: opts.vad } : {}),
        })
        this.segmenter = segmenter
        this.onPiece = onPiece
        // About 64-85 ms a block either way, so pauses are timed as before.
        const node = audio.createScriptProcessor(audio.sampleRate > RATE ? 4096 : 1024, 1, 1)
        // It only runs when connected to the output: through a silent gain.
        const mute = audio.createGain()
        mute.gain.value = 0
        // Hold strong references on `this` so WebKit/Chromium cannot GC the ScriptProcessorNode mid-recording.
        this.processor = node
        this.mute = mute
        source.connect(node)
        node.connect(mute)
        mute.connect(audio.destination)
        const resampler = new Resampler(audio.sampleRate, RATE)
        lastAudioProcessAt = Date.now()
        node.onaudioprocess = (e) => {
          lastAudioProcessAt = Date.now()
          const input = e.inputBuffer.getChannelData(0)
          let sum = 0
          for (const v of input) sum += v * v
          const pcm = resampler.push(new Float32Array(input))
          const piece = segmenter.push(pcm, Math.sqrt(sum / input.length), audio.currentTime * 1000)
          if (piece) onPiece(piece)
        }
      }
      const data = new Uint8Array(analyser.fftSize)
      const tick = () => {
        analyser.getByteTimeDomainData(data)
        let sum = 0
        for (const v of data) sum += ((v - 128) / 128) ** 2
        onLevel(Math.min(1, Math.sqrt(sum / data.length) * 4))
        this.frame = requestAnimationFrame(tick)
      }
      tick()
    } catch (err) {
      this.release()
      throw err
    }
  }

  /** Stops and returns the recording (the last piece goes to `onPiece` first). */
  stop(): Promise<Blob> {
    const rest = this.segmenter?.flush()
    if (rest) this.onPiece?.(rest)
    this.segmenter = null
    const rec = this.recorder
    if (!rec || rec.state === 'inactive') {
      this.release()
      return Promise.resolve(new Blob(this.chunks))
    }
    return new Promise((resolve) => {
      rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: rec.mimeType })
        this.release()
        resolve(blob)
      }
      rec.stop()
    })
  }

  cancel() {
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.onstop = null
      this.recorder.stop()
    }
    this.chunks = []
    this.segmenter = null
    this.release()
  }

  private release() {
    this.ended = true
    cancelAnimationFrame(this.frame)
    if (this.resumeCheck !== null) {
      clearInterval(this.resumeCheck)
      this.resumeCheck = null
    }
    if (this.processor) {
      this.processor.onaudioprocess = null
      this.processor.disconnect()
      this.processor = null
    }
    this.mute?.disconnect()
    this.mute = null
    this.analyser?.disconnect()
    this.analyser = null
    this.source?.disconnect()
    this.source = null
    for (const track of this.stream?.getTracks() ?? []) {
      track.onended = null
      track.stop()
    }
    if (this.audio) {
      this.audio.onstatechange = null
      void this.audio.close()
    }
    this.stream = null
    this.recorder = null
    this.audio = null
  }
}
