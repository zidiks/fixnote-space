import {
  cleanTranscript,
  isRepeatedShortPiece,
  type ModelInfo,
  SPEECH_MODELS,
  sanitizePromptContext,
  speechPrompt,
  type Transcriber,
} from '@fixnote/core'
import { i18n } from '@fixnote/i18n'
import { toast } from 'sonner'
import { create } from 'zustand'
import { useUi } from '../../app/store'
import { captureError, track } from '../analytics'
import { useCall } from './call'
import { MAX_RECORDING_MS, MicrophoneError, Recorder } from './recorder'

/**
 * Where a transcript goes. `auto`: into the open note if there is one, else a new note.
 * `chat`: into the assistant's input, to edit and send.
 */
export type VoiceTarget = 'auto' | 'note' | 'chat' | 'new-note'

export type VoiceStatus = 'idle' | 'recording' | 'transcribing'

interface VoiceState {
  status: VoiceStatus
  target: VoiceTarget
  /** Microphone input level, 0..1, while recording. */
  level: number
  startedAt: number
  /** Model download progress (first use only), null when not downloading. */
  download: number | null
}

export const useVoice = create<VoiceState>()(() => ({
  status: 'idle',
  target: 'auto',
  level: 0,
  startedAt: 0,
  download: null,
}))

const set = useVoice.setState

/** What a recording became: its transcript, and the recording itself for those who keep it. */
export interface Dictation {
  text: string
  audio: Blob
  durationMs: number
  /** Loudness over time, 0..1, for a waveform. */
  peaks: number[]
  language: string
}

type Sink = (dictation: Dictation) => void

/** How many bars a voice message's waveform has. */
const PEAKS = 36

/** Loudness samples taken while recording, squeezed into `PEAKS` bars. */
export function toPeaks(levels: number[]): number[] {
  if (!levels.length) return []
  const out: number[] = []
  for (let i = 0; i < PEAKS; i++) {
    const from = Math.floor((i * levels.length) / PEAKS)
    const to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / PEAKS))
    out.push(Math.min(1, Math.max(...levels.slice(from, to))))
  }
  return out
}

let levels: number[] = []

interface Deps {
  transcriber: () => Promise<Transcriber>
  /** Saves a transcript as a new note in the Inbox and opens it. */
  createNote: (text: string) => Promise<void>
  /** The person's own words (folders, names in their notes) the speech model should expect. */
  vocabulary?: () => Promise<string[]>
}

let deps: Deps | null = null
const sinks: { note?: Sink; chat?: Sink } = {}
let recorder: Recorder | null = null
let pieces: Pieces | null = null
/** The model was loaded before the person stopped: the wait after it is the model's speed. */
let modelReady = false
let limitTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Transcribes a dictation piece by piece while it is being recorded (cut at pauses, see
 * `Segmenter`): the first piece that says something finds the language, the others keep it, and
 * each is told the end of the text before it. When the person stops, only the last piece is left,
 * so the text comes almost at once however long they spoke.
 */
class Pieces {
  private texts: string[] = []
  private chain: Promise<void> = Promise.resolve()
  private succeeded = 0
  private cancelled = false
  private language: string | null = null
  private modelId: string | undefined
  private count = 0

  constructor(
    private readonly transcriber: () => Promise<Transcriber>,
    private readonly prefer: string,
    private readonly words: Promise<string[]>,
  ) {}

  add(pcm: Float32Array) {
    if (this.cancelled) return
    const i = this.count++
    this.chain = this.chain.then(async () => {
      if (this.cancelled) return
      try {
        const tr = await this.transcriber()
        if (this.cancelled) return
        await tr.ready()
        if (this.cancelled) return
        const prompt = speechPrompt(await this.words, sanitizePromptContext(this.texts))
        const r = await tr.transcribe(pcm, {
          ...(this.language ? { language: this.language } : { prefer: this.prefer }),
          ...(prompt ? { prompt } : {}),
        })
        if (this.cancelled) return
        this.succeeded++
        const text = r.text.trim()
        if (text && !isRepeatedShortPiece(this.texts, text)) {
          this.texts[i] = text
          // Lock the language only once a real sentence was heard, never on a single hallucinated word.
          if (!this.language && text.split(/\s+/).length >= 5) this.language = r.language
          this.modelId = r.modelId
        }
      } catch {
        // Keep already-transcribed pieces; only fall back to the full recording if every piece failed.
      }
    })
  }

  cancel() {
    this.cancelled = true
  }

  /** The whole text; null when there were no pieces or all failed (then the recording is used). */
  async done(): Promise<{ text: string; language: string; modelId?: string } | null> {
    await this.chain
    if (this.cancelled || !this.count || !this.succeeded) return null
    return {
      text: cleanTranscript(this.texts.filter(Boolean).join(' ')),
      language: this.language ?? this.prefer,
      ...(this.modelId ? { modelId: this.modelId } : {}),
    }
  }
}

/** Waiting longer than this for the text after stopping counts as slow. */
const SLOW_MS = 4000
const SPEED_KEY = 'fixnote.dictation-speed'
const OFFERED_KEY = 'fixnote.lighter-offered'
/** Lightest first. */
const SPEECH_ORDER: readonly ModelInfo[] = [
  SPEECH_MODELS.light,
  SPEECH_MODELS.fast,
  SPEECH_MODELS.accurate,
]

/**
 * Two slow dictations out of the last three with the same model: offer the next lighter one, once
 * per model (it can also be chosen in Settings → Advanced).
 */
function noteSpeed(tr: Transcriber, waitedMs: number) {
  const at = SPEECH_ORDER.findIndex((m) => m.id === tr.modelId)
  const lighter = at > 0 ? SPEECH_ORDER[at - 1] : undefined
  if (!lighter || !tr.setModel) return
  try {
    const saved = JSON.parse(localStorage.getItem(SPEED_KEY) ?? 'null') as {
      model: string
      slow: boolean[]
    } | null
    const slow = [...(saved?.model === tr.modelId ? saved.slow : []), waitedMs > SLOW_MS].slice(-3)
    localStorage.setItem(SPEED_KEY, JSON.stringify({ model: tr.modelId, slow }))
    if (slow.filter(Boolean).length < 2 || localStorage.getItem(OFFERED_KEY) === tr.modelId) return
    localStorage.setItem(OFFERED_KEY, tr.modelId)
  } catch {
    return
  }
  const key = (Object.keys(SPEECH_MODELS) as (keyof typeof SPEECH_MODELS)[]).find(
    (k) => SPEECH_MODELS[k].id === lighter.id,
  )
  const name = key ? i18n.t(`models.${key}`) : lighter.id
  toast(i18n.t('voice.slow', { name }), {
    duration: 15_000,
    action: {
      label: i18n.t('voice.slowAction'),
      onClick: () => {
        tr.setModel?.(lighter.id)
        // Fetched now, so the next dictation does not wait for it.
        void tr.ready().catch(() => undefined)
        toast(i18n.t('voice.slowDone', { name }))
      },
    },
  })
}

export function setVoiceDeps(d: Deps) {
  deps = d
}

/** The open note (or the chat) takes transcripts while mounted. */
export function registerVoiceSink(kind: 'note' | 'chat', sink: Sink): () => void {
  sinks[kind] = sink
  return () => {
    if (sinks[kind] === sink) delete sinks[kind]
  }
}

/** Starts dictation; calling it again while recording stops and transcribes. */
export async function toggleVoice(target: VoiceTarget = 'auto') {
  const { status } = useVoice.getState()
  if (status === 'recording') return stopVoice()
  if (status !== 'idle' || !deps) return
  // A call is being recorded: the microphone is taken.
  if (useCall.getState().status !== 'idle') {
    toast(i18n.t('voice.busyCall'))
    return
  }
  const d = deps
  const rec = new Recorder()
  track('voice_started')
  recorder = rec
  set({ status: 'recording', target, level: 0, startedAt: Date.now() })
  levels = []
  const words = d.vocabulary?.() ?? Promise.resolve([])
  const piecesNow = new Pieces(d.transcriber, i18n.language.slice(0, 2), words)
  pieces = piecesNow
  modelReady = false
  try {
    await rec.start(
      (level) => {
        levels.push(level)
        set({ level })
      },
      (pcm) => piecesNow.add(pcm),
      {
        onEnded: () => {
          if (recorder !== rec) return
          toast(i18n.t('voice.micLost'))
          void stopVoice()
        },
      },
    )
  } catch (err) {
    // Permission prompts can resolve after cancellation. That attempt already has an outcome.
    if (recorder === rec) {
      track('voice_failed')
      if (!(err instanceof MicrophoneError && err.reason === 'denied')) {
        captureError('voice', err, { handled: true, fingerprint: 'voice:start_failed' })
      }
    }
    rec.cancel()
    piecesNow.cancel()
    recorder = null
    pieces = null
    set({ status: 'idle' })
    if (err instanceof MicrophoneError && err.reason !== 'other') {
      const key =
        err.reason === 'denied'
          ? 'voice.noMic'
          : err.reason === 'busy'
            ? 'voice.busyMic'
            : 'voice.missingMic'
      toast.error(i18n.t(key), {
        ...(err.reason !== 'denied'
          ? {
              action: {
                label: i18n.t('voice.openSettings'),
                onClick: () => useUi.getState().openSettings('general'),
              },
            }
          : {}),
      })
    } else {
      toast.error(
        i18n.t('voice.failed', { message: err instanceof Error ? err.message : String(err) }),
      )
    }
    return
  }
  clearTimeout(limitTimer)
  limitTimer = setTimeout(() => {
    if (recorder !== rec) return
    toast(i18n.t('voice.limitReached'))
    void stopVoice()
  }, MAX_RECORDING_MS)
  // Fetch or warm up the model while the user speaks, so the transcript comes right after.
  void d
    .transcriber()
    .then((tr) =>
      tr.ready((p) => set({ download: p < 1 ? p : null })).finally(() => set({ download: null })),
    )
    .then(() => {
      if (recorder === rec) modelReady = true
    })
    .catch(() => undefined)
}

export async function stopVoice() {
  const rec = recorder
  if (!rec || !deps) return
  const d = deps
  recorder = null
  clearTimeout(limitTimer)
  const { target, startedAt } = useVoice.getState()
  const durationMs = Date.now() - startedAt
  const peaks = toPeaks(levels)
  const ready = modelReady
  const piecesNow = pieces
  pieces = null
  set({ status: 'transcribing', level: 0 })
  const stoppedAt = performance.now()
  try {
    // The last piece goes to `pieces` as it stops; the others are mostly done by now.
    const audio = await rec.stop()
    const transcriber = await d.transcriber()
    const words = await (d.vocabulary?.() ?? Promise.resolve([]))
    const { text, language, modelId } =
      (await piecesNow?.done()) ??
      (await transcriber.transcribe(audio, {
        prefer: i18n.language.slice(0, 2),
        ...(words.length ? { prompt: speechPrompt(words, '') } : {}),
      }))
    set({ status: 'idle', download: null })
    // Only Whisper's speed: a lighter Whisper does not help when GigaAM wrote the text.
    if (ready && modelId === transcriber.modelId)
      noteSpeed(transcriber, performance.now() - stoppedAt)
    const transcript = text.trim()
    await deliver({ text: transcript, audio, durationMs, peaks, language }, target, d)
    track(transcript ? 'voice_completed' : 'voice_failed')
  } catch (err) {
    track('voice_failed')
    captureError('voice', err, { handled: true, fingerprint: 'voice:transcribe_failed' })
    set({ status: 'idle', download: null })
    toast.error(
      i18n.t('voice.failed', { message: err instanceof Error ? err.message : String(err) }),
    )
  }
}

export function cancelVoice() {
  if (recorder) track('voice_cancelled')
  clearTimeout(limitTimer)
  recorder?.cancel()
  recorder = null
  pieces?.cancel()
  pieces = null
  set({ status: 'idle', level: 0 })
}

async function deliver(dictation: Dictation, target: VoiceTarget, d: Deps) {
  if (!dictation.text) {
    toast(i18n.t('voice.empty'))
    return
  }
  const sink =
    target === 'chat' ? sinks.chat : target === 'note' || target === 'auto' ? sinks.note : undefined
  if (sink) sink(dictation)
  else await d.createNote(dictation.text)
}
