import { WRITING_PROSE } from '@fixnote/core'
import type { ChatMessage } from './client'

/** Marker the dev backend uses to recognize a call write-up; keep it in the prompt. */
export const CALL_MARKER = 'You write up a recorded call'

export interface CallTopic {
  title: string
  points: string[]
}

export interface CallWriteUp {
  summary: string
  /** What was discussed, in the call's order; empty for a short call about one thing. */
  topics: CallTopic[]
  decisions: string[]
  tasks: string[]
  /** Questions raised and left open. */
  questions: string[]
}

/** How much the write-up keeps: a quick call reads in seconds, a long working session in full. */
export type CallDepth = 'brief' | 'standard' | 'detailed'

/**
 * The depth for a call of this length with this much said (characters of transcript): a long call
 * that was mostly silence stays brief, a dense half hour gets the full write-up.
 */
export function callDepth(minutes: number, chars: number): CallDepth {
  if (minutes < 8 || chars < 5_000) return 'brief'
  if (minutes < 30 || chars < 20_000) return 'standard'
  return 'detailed'
}

const DEPTH: Record<CallDepth, string> = {
  brief: `This was a short call. summary: 1–3 sentences. topics: only when it covered several
separate subjects, 1–3 points each; otherwise an empty array.`,
  standard: `summary: 2–4 sentences on what the call was about and where it ended.
topics: each subject discussed, 2–6 points each.`,
  detailed: `This was a long call. The person needs a write-up they can work from instead of
relistening, not a teaser. summary: one or two short paragraphs (blank line between them) on the
purpose, the main threads and the outcome. topics: every subject that took real time, in the order
discussed, 3–10 points each: the positions and arguments (who said what when it matters), numbers,
dates, names, options considered and why they were kept or dropped.`,
}

const SYSTEM = `${CALL_MARKER} for the person who recorded it, as a note they will reread later.
"Me" is that person; "Them" is everyone else on the call.

Return only JSON:
{"summary": "…", "topics": [{"title": "…", "points": ["…"]}], "decisions": ["…"], "tasks": ["…"], "questions": ["…"]}

- summary: what the call was about and where it ended. Empty, with everything else empty too,
  if the recording has no real conversation (silence, noise, a few words).
- topics: what was discussed. title: a few words naming the subject. points: one specific line
  each, what was actually said about it (facts, figures, arguments, concerns), not "they
  discussed X". Leave decisions and tasks to their own lists.
- decisions: what was agreed or decided, one short line each.
- tasks: things someone committed to do, one per line, starting with who when it is clear
  ("Me: send the draft by Friday", "Anna: check the budget"). Use "Me" in the call's language.
- questions: questions raised and left unanswered or postponed, one per line.
- Match the detail to the discussion itself: small talk and repetition stay out even in a long
  call, while a dense technical or business discussion keeps its specifics.
- Only what was actually said. No advice, no guesses. An empty array when the call had none.
- Write in the language the call was held in. If the call mixes multiple languages (for example
  Russian and English), write the entire write-up in one consistent language (the predominant
  language, or the requested output language if specified) while keeping names, product terms, and
  key phrases as spoken. Never switch languages mid-note.

${WRITING_PROSE}`

/** About 3 characters per token, with room to spare; llm-proxy caps it anyway. */
export const CALL_MAX_TOKENS: Record<CallDepth, number> = {
  brief: 1500,
  standard: 3000,
  detailed: 6000,
}

/** Roughly what fits one request with room for the answer (about 3 characters per token). */
export const CALL_CHUNK_CHARS = 60_000

export interface CallInfo {
  /** The whole call's length. */
  minutes: number
  depth: CallDepth
  /** Target language code (e.g. 'ru', 'en', 'es') so multi-part and bilingual calls stay consistent. */
  language?: string
}

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  ru: 'Russian',
  es: 'Spanish',
  uk: 'Ukrainian',
  de: 'German',
  fr: 'French',
  pt: 'Portuguese',
  it: 'Italian',
  pl: 'Polish',
  tr: 'Turkish',
  nl: 'Dutch',
  ja: 'Japanese',
  ko: 'Korean',
  zh: 'Chinese',
}

const languageHint = (code?: string) => {
  if (!code) return ''
  const name = LANGUAGE_NAMES[code.slice(0, 2).toLowerCase()] ?? code
  return ` Write the entire JSON write-up in ${name}.`
}

const length = (minutes: number) => `${Math.max(1, Math.round(minutes))} min`

export function buildCallMessages(
  transcript: string,
  call: CallInfo,
  part?: { index: number; count: number },
): ChatMessage[] {
  const where = part
    ? `This is part ${part.index + 1} of ${part.count} of a ${length(call.minutes)} call; write up this part only, at the detail below.${languageHint(call.language)}`
    : `The call lasted ${length(call.minutes)}.${languageHint(call.language)}`
  return [
    { role: 'system', content: `${SYSTEM}\n\n${DEPTH[call.depth]}` },
    { role: 'user', content: `${where}\n\nTranscript:\n\n${transcript}` },
  ]
}

const partText = (p: CallWriteUp, i: number) =>
  [
    `Part ${i + 1}`,
    `summary: ${p.summary || '(none)'}`,
    'topics:',
    ...(p.topics.length
      ? p.topics.flatMap((t) => [`  ${t.title}`, ...t.points.map((x) => `    - ${x}`)])
      : ['  (none)']),
    `decisions: ${p.decisions.join(' | ') || '(none)'}`,
    `tasks: ${p.tasks.join(' | ') || '(none)'}`,
    `questions: ${p.questions.join(' | ') || '(none)'}`,
  ].join('\n')

/** Write-ups of the parts of a long call, combined into one. */
export function buildCallMergeMessages(
  parts: readonly CallWriteUp[],
  call: CallInfo,
): ChatMessage[] {
  return [
    { role: 'system', content: `${SYSTEM}\n\n${DEPTH[call.depth]}` },
    {
      role: 'user',
      content: `The call lasted ${length(call.minutes)}, so it was written up in parts. Combine them into one write-up of the whole call. Keep the detail: join topics that are the same subject and keep their points, drop only repeats and what was later reversed or answered; the summary covers the whole call.${languageHint(call.language)}\n\n${parts.map(partText).join('\n\n')}`,
    },
  ]
}

/** Splits an oversized single line cleanly at sentence or word boundaries without dropping text. */
function splitLongLine(line: string, max: number): string[] {
  const pieces: string[] = []
  let rest = line
  while (rest.length > max) {
    const slice = rest.slice(0, max)
    const sentenceEnd = Math.max(
      slice.lastIndexOf('. '),
      slice.lastIndexOf('! '),
      slice.lastIndexOf('? '),
    )
    const space = slice.lastIndexOf(' ')
    const cut =
      sentenceEnd >= Math.floor(max * 0.5)
        ? sentenceEnd + 1
        : space >= Math.floor(max * 0.5)
          ? space
          : max
    pieces.push(rest.slice(0, cut).trimEnd())
    rest = rest.slice(cut).trimStart()
  }
  if (rest) pieces.push(rest)
  return pieces
}

/** Splits a transcript at line ends (or word/sentence boundaries for oversized lines) into pieces the model can take. */
export function splitTranscript(transcript: string, max = CALL_CHUNK_CHARS): string[] {
  const limit = Math.max(1, max)
  const chunks: string[] = []
  let current = ''
  for (const rawLine of transcript.split('\n')) {
    const segments = rawLine.length > limit ? splitLongLine(rawLine, limit) : [rawLine]
    for (const line of segments) {
      if (current && current.length + line.length + 1 > limit) {
        chunks.push(current)
        current = ''
      }
      current = current ? `${current}\n${line}` : line
    }
  }
  if (current) chunks.push(current)
  return chunks
}

/** Deterministic fallback when the final LLM merge fails or hits max_tokens on a very long call. */
export function mergeCallPartsFallback(parts: readonly CallWriteUp[]): CallWriteUp {
  const dedupe = (items: string[]) => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const item of items) {
      const key = item.toLowerCase().replace(/\s+/g, ' ').trim()
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push(item)
    }
    return out
  }
  const summaries = parts.map((p) => p.summary.trim()).filter(Boolean)
  const topicMap = new Map<string, CallTopic>()
  const topicsOut: CallTopic[] = []
  for (const p of parts) {
    for (const t of p.topics) {
      const key = t.title.toLowerCase().replace(/\s+/g, ' ').trim()
      const existing = key ? topicMap.get(key) : undefined
      if (existing) {
        existing.points = dedupe([...existing.points, ...t.points])
      } else {
        const copy: CallTopic = { title: t.title, points: dedupe(t.points) }
        if (key) topicMap.set(key, copy)
        topicsOut.push(copy)
      }
    }
  }
  return {
    summary: summaries.join('\n\n'),
    topics: topicsOut,
    decisions: dedupe(parts.flatMap((p) => p.decisions)),
    tasks: dedupe(parts.flatMap((p) => p.tasks)),
    questions: dedupe(parts.flatMap((p) => p.questions)),
  }
}

const strings = (v: unknown): string[] =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
    : []

const topics = (v: unknown): CallTopic[] =>
  Array.isArray(v)
    ? v.flatMap((x) => {
        if (!x || typeof x !== 'object') return []
        const t = x as Record<string, unknown>
        const title = typeof t.title === 'string' ? t.title.replace(/\s+/g, ' ').trim() : ''
        const points = strings(t.points)
        return title || points.length ? [{ title, points }] : []
      })
    : []

/** Extracts balanced top-level `{ ... }` candidates, handling strings/escapes and extra prose braces. */
function jsonCandidates(text: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') {
      if (depth === 0) start = i
      depth++
    } else if (ch === '}' && depth > 0) {
      depth--
      if (depth === 0 && start >= 0) {
        out.push(text.slice(start, i + 1))
        start = -1
      }
    }
  }
  return out
}

const CALL_KEYS = ['summary', 'topics', 'decisions', 'tasks', 'questions'] as const

/** The write-up from a reply; null when it is not the JSON asked for. */
export function parseCallReply(reply: string): CallWriteUp | null {
  for (const candidate of jsonCandidates(reply)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(candidate)
    } catch {
      continue
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue
    const data = parsed as Record<string, unknown>
    if (!CALL_KEYS.some((k) => k in data)) continue
    return {
      summary: typeof data.summary === 'string' ? data.summary.trim() : '',
      topics: topics(data.topics),
      decisions: strings(data.decisions),
      tasks: strings(data.tasks),
      questions: strings(data.questions),
    }
  }
  return null
}
