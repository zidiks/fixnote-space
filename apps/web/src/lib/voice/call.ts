import {
  buildCallMergeMessages,
  buildCallMessages,
  CALL_CHUNK_CHARS,
  CALL_MAX_TOKENS,
  type CallInfo,
  type CallWriteUp,
  type ChatMessage,
  callDepth,
  mergeCallPartsFallback,
  parseCallReply,
  splitTranscript,
  streamChat,
} from '@fixnote/ai'
import {
  type CallPiece,
  callNoteMarkdown,
  callTurns,
  dropEcho,
  isRepeatedShortPiece,
  type Speaker,
  type SystemAudio,
  sanitizePromptContext,
  speechPrompt,
  type Transcriber,
  transcriptText,
} from '@fixnote/core'
import { i18n } from '@fixnote/i18n'
import { toast } from 'sonner'
import { create } from 'zustand'
import { useUi } from '../../app/store'
import { captureError, track } from '../analytics'
import { contextLimits, llm, offlineText } from '../assistant/llm'
import { aiRefusalText } from '../plan'
import { MicrophoneError, Recorder } from './recorder'
import { RATE, Segmenter } from './segments'

/**
 * Call notes: the microphone ("me") and what the computer plays ("them", `SystemAudio`) are
 * transcribed on the device while the call goes on, each cut at its pauses; when it ends, the
 * model writes the summary, decisions and tasks, and the note keeps the transcript folded below.
 * Audio is never stored and never leaves the device; only the transcript goes to the model.
 */

export type CallStatus = 'idle' | 'recording' | 'transcribing' | 'summarizing'

interface CallState {
  status: CallStatus
  startedAt: number
  /** Input levels, 0..1, while recording. */
  me: number
  them: number
  /** Pieces still to transcribe after the call ended. */
  left: number
}

export const useCall = create<CallState>()(() => ({
  status: 'idle',
  startedAt: 0,
  me: 0,
  them: 0,
  left: 0,
}))

const set = useCall.setState

interface Deps {
  transcriber: () => Promise<Transcriber>
  systemAudio?: SystemAudio
  /** Dictation is running: a call waits for it. */
  dictating: () => boolean
  /** Saves the call's note and opens it. */
  save: (markdown: string) => Promise<void>
  /** The person's own words (folders, names in their notes) the speech model should expect. */
  vocabulary?: () => Promise<string[]>
}

let deps: Deps | null = null

export function setCallDeps(d: Deps) {
  deps = d
}

/** A long meeting, not a day: recording stops by itself after this. */
const MAX_CALL_MS = 4 * 3600_000
/** Cap queued raw PCM segments in RAM (~30–40 min of audio) so a stalled CPU cannot OOM the app. */
const MAX_QUEUED_PIECES = 120
const DRAFT_KEY = 'fixnote.call-draft'
const DRAFT_THROTTLE_MS = 5000
/** Cap audio-meter Zustand updates (~16 Hz) so 120 Hz displays don't thrash CallBar renders. */
const LEVEL_THROTTLE_MS = 60
const CYRILLIC = /\p{Script=Cyrillic}/u
const CYRILLIC_LANGS = new Set(['ru', 'uk', 'be', 'kk', 'bg', 'sr'])

/**
 * Keeps workspace vocabulary compatible with the target language's script so Russian folder names
 * never bias Whisper into Cyrillic while transcribing English or Spanish.
 */
export function filterVocabularyForLanguage(words: readonly string[], lang: string): string[] {
  if (!words.length) return []
  const code = lang.slice(0, 2).toLowerCase()
  if (CYRILLIC_LANGS.has(code)) return [...words]
  return words.filter((w) => !CYRILLIC.test(w))
}

/**
 * Picks one consistent output language for the write-up: the dominant spoken language when one
 * clearly leads (>= 55% of characters), otherwise `fallback` (the app UI language) for balanced
 * bilingual calls.
 */
export function predominantLanguage(pieces: readonly CallPiece[], fallback: string): string {
  const counts = new Map<string, number>()
  let total = 0
  for (const p of pieces) {
    const lang = p.language?.slice(0, 2).toLowerCase()
    if (!lang || lang === 'au') continue
    const len = p.text.trim().length
    if (!len) continue
    counts.set(lang, (counts.get(lang) ?? 0) + len)
    total += len
  }
  if (!total) return fallback
  let best = fallback
  let bestLen = 0
  for (const [lang, len] of counts) {
    if (len > bestLen) {
      best = lang
      bestLen = len
    }
  }
  return bestLen / total >= 0.55 ? best : fallback
}

interface CallDraft {
  startedAt: number
  updatedAt: number
  pieces: CallPiece[]
}

function saveDraft(startedAt: number, pieces: readonly CallPiece[]) {
  if (!pieces.length) return
  try {
    const payload: CallDraft = { startedAt, updatedAt: Date.now(), pieces: [...pieces] }
    localStorage.setItem(DRAFT_KEY, JSON.stringify(payload))
  } catch {
    // Storage full or private window: recording still continues in memory.
  }
}

function loadDraft(): CallDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CallDraft>
    if (
      typeof parsed.startedAt !== 'number' ||
      typeof parsed.updatedAt !== 'number' ||
      !Array.isArray(parsed.pieces) ||
      !parsed.pieces.length
    ) {
      return null
    }
    const pieces = parsed.pieces.filter(
      (p): p is CallPiece =>
        Boolean(p) &&
        (p.speaker === 'me' || p.speaker === 'them') &&
        typeof p.startMs === 'number' &&
        typeof p.endMs === 'number' &&
        typeof p.text === 'string' &&
        p.text.trim().length > 0,
    )
    return pieces.length
      ? { startedAt: parsed.startedAt, updatedAt: parsed.updatedAt, pieces }
      : null
  } catch {
    return null
  }
}

function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY)
  } catch {
    // Ignore storage unavailability.
  }
}

function callLabels() {
  return {
    me: i18n.t('call.me'),
    them: i18n.t('call.them'),
    summary: i18n.t('call.summary'),
    topics: i18n.t('call.topics'),
    decisions: i18n.t('call.decisions'),
    tasks: i18n.t('call.tasks'),
    questions: i18n.t('call.questions'),
    transcript: i18n.t('call.transcript'),
  }
}

function callTitle(startedAt: number, durationMs: number): string {
  return i18n.t('call.title', {
    date: new Intl.DateTimeFormat(i18n.language, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(startedAt),
    duration: duration(durationMs),
  })
}

let recoveringDraft = false

/**
 * Restores an unfinished call transcript left behind by a crash, power loss, or forced quit,
 * saving it as a note so long calls are never silently lost.
 */
export async function recoverCallDraft() {
  if (recoveringDraft || session || useCall.getState().status !== 'idle' || !deps) return
  const draft = loadDraft()
  if (!draft) return
  recoveringDraft = true
  try {
    const turns = callTurns(dropEcho(draft.pieces))
    if (!turns.length) {
      clearDraft()
      return
    }
    const durationMs = Math.max(60_000, draft.updatedAt - draft.startedAt)
    const markdown = callNoteMarkdown({
      title: callTitle(draft.startedAt, durationMs),
      summary: null,
      turns,
      labels: callLabels(),
    })
    await deps.save(markdown)
    clearDraft()
    toast(i18n.t('call.recovered'), { duration: 10_000 })
  } catch {
    // Keep the draft for the next launch if the DB isn't writable yet.
  } finally {
    recoveringDraft = false
  }
}

/**
 * Returns a privacy-safe diagnostic string when a long call (>= 10 min) ended with its transcript
 * stopping early (< 50% of call duration and > 5 min before the end), so PostHog Error Tracking
 * surfaces silent capture/transcription cutoffs without ever sending transcript text.
 */
export function transcriptTruncationDiagnostic(
  durationMs: number,
  pieces: readonly CallPiece[],
  queued: { me: number; them: number },
): string | null {
  if (durationMs < 10 * 60_000) return null
  const lastEndMs = pieces.reduce((max, p) => Math.max(max, p.endMs), 0)
  if (durationMs - lastEndMs <= 5 * 60_000 || lastEndMs >= durationMs * 0.5) return null
  let mePieces = 0
  let themPieces = 0
  for (const p of pieces) {
    if (p.speaker === 'me') mePieces++
    else themPieces++
  }
  return `Transcript ended early: last piece at ${Math.round(lastEndMs / 60_000)}m of ${Math.round(durationMs / 60_000)}m (pieces me=${mePieces} them=${themPieces}, queued me=${queued.me} them=${queued.them})`
}

interface QueuedPiece {
  speaker: Speaker
  pcm: Float32Array
  startMs: number
  endMs: number
}

/**
 * Transcribes pieces from both sides in FIFO order, tracking a soft preferred language per speaker
 * (never locking the whole call to one language) so multilingual and simultaneous RU/EN meetings
 * route each speaker and language switch cleanly.
 */
export class CallTranscripts {
  readonly pieces: CallPiece[] = []
  readonly queued = { me: 0, them: 0 }
  private queue: QueuedPiece[] = []
  private active = false
  private draining: Promise<void> = Promise.resolve()
  private cancelled = false
  private speakerLang: Partial<Record<Speaker, string>> = {}
  private consecutiveErrors = 0
  private warnedError = false
  private warnedOverflow = false

  constructor(
    private readonly transcriber: () => Promise<Transcriber>,
    private readonly defaultLang: string,
    private readonly words: Promise<string[]>,
    private readonly hooks: {
      onPiece?: (pieces: readonly CallPiece[]) => void
      onError?: (err: unknown) => void
      onOverflow?: () => void
    } = {},
  ) {}

  add(speaker: Speaker, pcm: Float32Array, endMs: number) {
    if (this.cancelled) return
    this.queued[speaker]++
    const startMs = Math.max(0, endMs - (pcm.length / RATE) * 1000)
    if (this.queue.length >= MAX_QUEUED_PIECES) {
      this.queue.shift()
      if (!this.warnedOverflow) {
        this.warnedOverflow = true
        this.hooks.onOverflow?.()
      }
    }
    this.queue.push({ speaker, pcm, startMs, endMs })
    if (useCall.getState().status === 'transcribing') set({ left: this.left })
    if (!this.active) {
      this.active = true
      this.draining = this.drain()
    }
  }

  private async drain() {
    try {
      while (!this.cancelled) {
        const next = this.queue.shift()
        if (!next) break
        await this.processOne(next)
        if (useCall.getState().status === 'transcribing') set({ left: this.left })
      }
    } finally {
      this.active = false
      if (useCall.getState().status === 'transcribing') set({ left: this.left })
    }
  }

  private async processOne({ speaker, pcm, startMs, endMs }: QueuedPiece) {
    try {
      const tr = await this.transcriber()
      if (this.cancelled) return
      const prefer = this.speakerLang[speaker] ?? this.defaultLang
      // Isolate <|startofprev|> context to pieces in the expected language so cross-language turns
      // (e.g. one person speaking Russian while another speaks English) never poison Whisper.
      const sameLangBefore = this.pieces
        .filter((p) => !p.language || p.language === prefer)
        .slice(-4)
        .map((p) => p.text)
      const before = sanitizePromptContext(sameLangBefore)
      const vocab = filterVocabularyForLanguage(await this.words, prefer)
      const prompt = speechPrompt(vocab, before)
      const r = await tr.transcribe(pcm, {
        prefer,
        ...(prompt ? { prompt } : {}),
        multilingual: true,
      })
      if (this.cancelled) return
      this.consecutiveErrors = 0
      const text = r.text.trim()
      const lang = r.language && r.language !== 'auto' ? r.language : undefined
      const sameSpeaker = this.pieces.filter((p) => p.speaker === speaker).map((p) => p.text)
      if (text && !isRepeatedShortPiece(sameSpeaker, text)) {
        // Update this speaker's soft preference once a real phrase (>= 3 words) is heard, without
        // locking out future language switches or affecting the other speaker.
        if (lang && text.split(/\s+/).length >= 3) this.speakerLang[speaker] = lang
        this.pieces.push({
          speaker,
          startMs,
          endMs,
          text,
          ...(lang ? { language: lang } : {}),
        })
        this.hooks.onPiece?.(this.pieces)
      }
    } catch (err) {
      this.consecutiveErrors++
      if (this.consecutiveErrors >= 3 && !this.warnedError && !this.cancelled) {
        this.warnedError = true
        this.hooks.onError?.(err)
      }
    }
  }

  cancel() {
    this.cancelled = true
    this.queue.length = 0
  }

  get left() {
    return this.queue.length + (this.active ? 1 : 0)
  }

  async done(): Promise<CallPiece[]> {
    await this.draining
    return this.pieces
  }
}

interface Session {
  mic: Recorder
  system?: SystemAudio
  transcripts: CallTranscripts
  startedAt: number
  limit: ReturnType<typeof setTimeout>
  stopping: boolean
  /** Pending microphone reconnect timer, cleared on stop/cancel. */
  micRetry?: ReturnType<typeof setTimeout>
  /** Pending throttled draft-save timer, cleared on stop/cancel. */
  draftTimer?: ReturnType<typeof setTimeout>
  /** Hands over what the computer played since the last pause, at the end. */
  flushThem?: () => void
}

let session: Session | null = null

const rms = (pcm: Float32Array) => {
  let sum = 0
  for (const v of pcm) sum += v * v
  return pcm.length ? Math.sqrt(sum / pcm.length) : 0
}

function setTranscriberKeepAlive(d: Deps, active: boolean) {
  void d
    .transcriber()
    .then((tr) => tr.setKeepAlive?.(active))
    .catch(() => undefined)
}

function clearSessionTimers(current: Session) {
  clearTimeout(current.limit)
  if (current.micRetry !== undefined) {
    clearTimeout(current.micRetry)
    current.micRetry = undefined
  }
  if (current.draftTimer !== undefined) {
    clearTimeout(current.draftTimer)
    current.draftTimer = undefined
  }
}

export async function startCall() {
  if (!deps || session || useCall.getState().status !== 'idle') return
  const d = deps
  if (d.dictating()) {
    toast(i18n.t('call.busyVoice'))
    return
  }
  const startedAt = Date.now()
  // Wall-clock elapsed time: immune to macOS WKWebView App Nap / process suspension where
  // `performance.now()` pauses while real time keeps advancing.
  const since = () => Math.max(0, Date.now() - startedAt)
  let current: Session
  const scheduleDraft = (pieces: readonly CallPiece[]) => {
    if (!current || current.draftTimer !== undefined) return
    current.draftTimer = setTimeout(() => {
      current.draftTimer = undefined
      if (session === current) saveDraft(startedAt, pieces)
    }, DRAFT_THROTTLE_MS)
  }
  const transcripts = new CallTranscripts(
    d.transcriber,
    i18n.language.slice(0, 2),
    d.vocabulary?.() ?? Promise.resolve([]),
    {
      onPiece: scheduleDraft,
      onError: (err) => {
        if (session === current) {
          captureError('call', err, { handled: true, fingerprint: 'call:transcribe_failed' })
          toast.error(i18n.t('call.transcribeError'), { duration: 10_000 })
        }
      },
      onOverflow: () => {
        if (session === current) {
          captureError('call', new Error('Call transcription queue overflowed'), {
            handled: true,
            fingerprint: 'call:queue_overflow',
          })
        }
      },
    },
  )
  const mic = new Recorder()
  current = {
    mic,
    ...(d.systemAudio ? { system: d.systemAudio } : {}),
    transcripts,
    startedAt,
    stopping: false,
    limit: setTimeout(() => {
      if (session !== current || current.stopping) return
      toast(i18n.t('call.limitReached'), { duration: 10_000 })
      void stopCall()
    }, MAX_CALL_MS),
  }
  session = current
  set({ status: 'recording', startedAt, me: 0, them: 0, left: 0 })
  setTranscriberKeepAlive(d, true)

  const reconnectDelays = [1000, 2000, 4000, 8000, 10_000]
  let lastMeLevelAt = 0
  let lastThemLevelAt = 0
  const startMic = (attempt = 0): Promise<void> =>
    // Passive raw mic capture (`raw: true`): disables browser/OS AEC, NS, and AGC so Fixnote
    // never activates macOS VoiceProcessingIO ducking/beamforming conflicts or Windows WASAPI
    // Communications ducking / WebRTC AGC mic-slider fighting during Google Meet / Zoom calls.
    // Lower VAD threshold + capped noise floor handle un-AGC'd microphones cleanly.
    current.mic.start(
      (level) => {
        const now = Date.now()
        if (session === current && !current.stopping && now - lastMeLevelAt >= LEVEL_THROTTLE_MS) {
          lastMeLevelAt = now
          set({ me: level })
        }
      },
      (pcm) => transcripts.add('me', pcm, since()),
      {
        keep: false,
        dropSilent: true,
        raw: true,
        vad: { minSpeech: 0.008, minFloor: 0.001, maxFloor: 0.015 },
        onEnded: () => {
          if (session !== current || current.stopping) return
          const retry = (idx: number) => {
            if (session !== current || current.stopping) return
            const delay = reconnectDelays[idx]
            if (delay === undefined) {
              captureError('call', new Error('Microphone stream ended during call'), {
                handled: true,
                fingerprint: 'call:mic_lost',
              })
              toast(i18n.t('voice.micLost'))
              return
            }
            current.micRetry = setTimeout(() => {
              current.micRetry = undefined
              if (session !== current || current.stopping) return
              void startMic(idx + 1).catch(() => retry(idx + 1))
            }, delay)
          }
          retry(attempt)
        },
      },
    )

  try {
    await startMic()
    if (session !== current) {
      mic.cancel()
      setTranscriberKeepAlive(d, false)
      return
    }
    if (d.systemAudio) {
      // System loopback has no room noise and no browser AGC: remote voices at low app/mixer
      // volume often sit around RMS 0.005-0.018, well below the mic's 0.02 threshold.
      const them = new Segmenter({
        dropSilent: true,
        vad: { minSpeech: 0.003, minFloor: 0.0005, maxFloor: 0.006 },
      })
      let heard = 0
      await d.systemAudio.start(
        (pcm) => {
          if (session !== current) return
          const level = rms(pcm)
          const now = Date.now()
          if (!current.stopping && now - lastThemLevelAt >= LEVEL_THROTTLE_MS) {
            lastThemLevelAt = now
            set({ them: Math.min(1, level * 8) })
          }
          heard += pcm.length
          const piece = them.push(pcm, level, (heard / RATE) * 1000)
          if (piece) transcripts.add('them', piece, since())
        },
        (message) => {
          if (session === current && !current.stopping) {
            captureError('call', new Error(message || 'System audio capture lost'), {
              handled: true,
              fingerprint: 'call:system_audio_lost',
            })
            toast(i18n.t('call.soundLost'))
          }
        },
      )
      if (session !== current) {
        mic.cancel()
        void d.systemAudio.stop().catch(() => undefined)
        setTranscriberKeepAlive(d, false)
        return
      }
      // What is left when the call ends.
      current.flushThem = () => {
        const rest = them.flush()
        if (rest) transcripts.add('them', rest, since())
      }
    }
  } catch (err) {
    clearSessionTimers(current)
    current.transcripts.cancel()
    mic.cancel()
    void d.systemAudio?.stop().catch(() => undefined)
    setTranscriberKeepAlive(d, false)
    if (session === current) {
      session = null
      set({ status: 'idle', me: 0, them: 0, left: 0 })
    }
    track('call_failed')
    if (err instanceof MicrophoneError && err.reason !== 'other') {
      if (err.reason !== 'denied') {
        captureError('call', err, { handled: true, fingerprint: `call:mic_${err.reason}` })
      }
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
      captureError('call', err, { handled: true, fingerprint: 'call:start_failed' })
      toast.error(
        i18n.t('call.failed', { message: err instanceof Error ? err.message : String(err) }),
      )
    }
    return
  }
  track('call_started')
  toast(i18n.t('call.started'), { duration: 10_000 })
  // Load the speech model once while people talk, so the first pieces do not wait for it.
  void d
    .transcriber()
    .then((tr) => tr.ready())
    .catch(() => undefined)
}

/** Stops recording and discards the call. */
export function cancelCall() {
  const current = session
  if (!current) return
  session = null
  current.stopping = true
  clearSessionTimers(current)
  current.transcripts.cancel()
  current.mic.cancel()
  void current.system?.stop().catch(() => undefined)
  clearDraft()
  track('call_cancelled')
  if (deps) setTranscriberKeepAlive(deps, false)
  set({ status: 'idle', me: 0, them: 0, left: 0 })
}

/** Ends the call: the rest is transcribed, written up and saved as a note. */
export async function stopCall() {
  const current = session
  if (!current || current.stopping || !deps) return
  const d = deps
  current.stopping = true
  clearSessionTimers(current)
  const durationMs = Math.max(0, Date.now() - current.startedAt)
  const startedAt = current.startedAt
  // Keep `session === current` while `system.stop()` flushes its final IPC chunk so nothing at the
  // end of the call is dropped before `flushThem()` runs.
  await current.system?.stop().catch(() => undefined)
  current.flushThem?.()
  // The microphone's last piece goes to the transcripts as it stops.
  await current.mic.stop()
  session = null
  set({ status: 'transcribing', me: 0, them: 0, left: current.transcripts.left })
  try {
    const rawPieces = await current.transcripts.done()
    const truncation = transcriptTruncationDiagnostic(
      durationMs,
      rawPieces,
      current.transcripts.queued,
    )
    if (truncation) {
      captureError('call', new Error(truncation), {
        handled: true,
        fingerprint: 'call:transcript_truncated',
      })
    }
    const pieces = dropEcho(rawPieces)
    const turns = callTurns(pieces)
    if (!turns.length) {
      clearDraft()
      toast(i18n.t('call.empty'))
      return
    }
    // Persist the complete transcript before hitting the LLM so a crash during summarization never
    // loses the call.
    saveDraft(startedAt, pieces)
    set({ status: 'summarizing' })
    const lang = predominantLanguage(pieces, i18n.language.slice(0, 2))
    const summary = await writeUp(
      transcriptText(turns, { me: 'Me', them: 'Them' }),
      durationMs,
      lang,
    )
    const markdown = callNoteMarkdown({
      title: callTitle(startedAt, durationMs),
      summary,
      turns,
      labels: callLabels(),
    })
    await d.save(markdown)
    clearDraft()
    track('call_completed')
    toast(i18n.t('call.saved'))
  } catch (err) {
    track('call_failed')
    captureError('call', err, { handled: true, fingerprint: 'call:stop_failed' })
    toast.error(
      i18n.t('call.failed', { message: err instanceof Error ? err.message : String(err) }),
    )
  } finally {
    setTranscriberKeepAlive(d, false)
    set({ status: 'idle', left: 0 })
  }
}

export function duration(ms: number): string {
  const total = Math.max(1, Math.round(ms / 60_000))
  const h = Math.floor(total / 60)
  const m = total % 60
  return h ? i18n.t('call.hours', { h, m }) : i18n.t('call.minutes', { m })
}

/**
 * The model's write-up, as detailed as the call was long and dense (`callDepth`); null (and a
 * toast saying why) when there is no model or it failed.
 */
async function writeUp(
  transcript: string,
  durationMs: number,
  language: string,
): Promise<CallWriteUp | null> {
  const reach = await llm()
  if (!reach.ok) {
    toast(
      i18n.t('call.summaryFailed', { message: i18n.t(`aiProvider.unavailable.${reach.reason}`) }),
      { duration: 10_000 },
    )
    return null
  }
  const limits = contextLimits()
  // Respect smaller context windows (on-device ONNX / Ollama) and Cyrillic ~1.8 chars/token density.
  const chunkChars = Math.min(
    CALL_CHUNK_CHARS,
    Math.max(4_000, Math.floor((limits.prompt - 1_500) * 1.8)),
  )
  const minutes = durationMs / 60_000
  const call: CallInfo = { minutes, depth: callDepth(minutes, transcript.length), language }
  const maxTokens = Math.max(512, Math.min(CALL_MAX_TOKENS[call.depth], limits.answer))
  const askOnce = async (messages: ChatMessage[]) => {
    let reply = ''
    for await (const delta of streamChat({
      ...reach.route,
      messages,
      temperature: 0.2,
      maxTokens,
    })) {
      reply += delta
    }
    return parseCallReply(reply)
  }
  const ask = async (messages: ChatMessage[]) =>
    (await askOnce(messages)) ?? (await askOnce(messages))
  try {
    const chunks = splitTranscript(transcript, chunkChars)
    let result: CallWriteUp | null
    if (chunks.length === 1) {
      result = await ask(buildCallMessages(transcript, call))
    } else {
      const parts: CallWriteUp[] = []
      for (const [index, chunk] of chunks.entries()) {
        const part = await ask(buildCallMessages(chunk, call, { index, count: chunks.length }))
        if (part) parts.push(part)
      }
      if (!parts.length) {
        result = null
      } else if (parts.length === 1) {
        result = parts[0] as CallWriteUp
      } else {
        // If the final merge hits max_tokens or produces broken JSON, fall back to combining the
        // already-parsed parts programmatically instead of discarding the whole summary.
        result = (await ask(buildCallMergeMessages(parts, call))) ?? mergeCallPartsFallback(parts)
      }
    }
    if (!result) {
      captureError('call', new Error('Call summary response could not be parsed'), {
        handled: true,
        fingerprint: 'call:summary_parse_failed',
      })
      toast.error(i18n.t('call.summaryFailed', { message: i18n.t('call.parseFailed') }), {
        duration: 10_000,
      })
    }
    return result
  } catch (err) {
    captureError('call', err, { handled: true, fingerprint: 'call:summary_failed' })
    toast.error(
      i18n.t('call.summaryFailed', {
        message:
          aiRefusalText(err) ??
          offlineText(err) ??
          (err instanceof Error ? err.message : String(err)),
      }),
      { duration: 10_000 },
    )
    return null
  }
}
