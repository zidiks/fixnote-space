/**
 * What speech models write when nobody speaks: Whisper learned from subtitles, so silence, music
 * or a cough come out as the credits of a video. A sentence that is only one of these is dropped.
 */
const JUNK: RegExp[] = [
  // Russian
  /^(редактор|корректор|автор) субтитров(\s.*)?$/iu,
  /^субтитры (сделал|сделала|делал|делала|создавал|создавала|подготовил|подготовила|подогнал)(\s.*)?$/iu,
  /^субтитры\s.*(dimatorzok|amara\.org).*$/iu,
  /^продолжение следует$/iu,
  /^спасибо за (просмотр|внимание)$/iu,
  /^(подписывайтесь|подпишитесь) на (наш |мой )?канал(\s.*)?$/iu,
  /^ставьте лайки?(\s.*)?$/iu,
  /^до (новых )?встреч (на канале|в следующем видео)$/iu,
  // English
  /^thanks? (you )?(so much )?for watching$/i,
  /^(please )?(like and )?subscribe( to (my|our|the) channel)?$/i,
  /^subtitles by\b.*$/i,
  /^.*\bamara\.org\b.*$/i,
  // Spanish
  /^subtítulos (realizados |hechos )?por\s.*$/iu,
  /^(muchas )?gracias por ver( el video)?$/iu,
  /^suscríbete( al canal)?$/iu,
]

/** Sounds written as a tag: "[музыка]", "(applause)", "♪". */
const SOUND_TAG =
  /[[(（*]\s*(музыка|музыкальная заставка|аплодисменты|смех|шум|тишина|music|applause|laughter|laughs|noise|silence|música|aplausos|risas)\s*[\])）*]|[♪♫]+/giu

/** Where a sentence ends: after its punctuation, before the next one starts. */
const SENTENCE = /\S.*?(?:[.!?…]+(?=\s|$)|$)/gsu

const isJunk = (sentence: string) => {
  const bare = sentence
    .trim()
    .replace(/[.!?…,;:"«»]+$/u, '')
    .replace(/^[-–—"«\s]+/u, '')
    .trim()
  return bare.length > 0 && JUNK.some((re) => re.test(bare))
}

const wordKey = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/**
 * True when the whole piece is just one word or a short phrase repeated over and over
 * ("Okay. Okay. Okay. Okay.", "You you you you") — Whisper stuck in a loop over silence or noise.
 */
export function isHallucinationLoop(text: string): boolean {
  const keys = text.split(/\s+/).map(wordKey).filter(Boolean)
  if (keys.length < 4) return false
  for (let n = 1; n <= 6 && 4 * n <= keys.length; n++) {
    let matches = 0
    for (let i = 0; i + n <= keys.length; i += n) {
      let same = true
      for (let j = 0; j < n; j++) {
        if (keys[i + j] !== keys[j]) {
          same = false
          break
        }
      }
      if (same) matches += n
    }
    if (matches / keys.length >= 0.8) return true
  }
  // A single word dominating the whole piece (e.g. "Okay. Uh. Okay. Okay. Okay. Okay.").
  const counts = new Map<string, number>()
  let top = 0
  for (const k of keys) {
    const c = (counts.get(k) ?? 0) + 1
    counts.set(k, c)
    if (c > top) top = c
  }
  return keys.length >= 4 && top / keys.length >= 0.8
}

/**
 * True when `text` is a short (1-2 word) piece that just repeats the last two pieces verbatim —
 * a cross-piece Whisper hallucination ("Okay." / "Okay." / "Okay." over quiet chunks).
 */
export function isRepeatedShortPiece(previous: readonly string[], next: string): boolean {
  const nextKeys = next.split(/\s+/).map(wordKey).filter(Boolean)
  if (!nextKeys.length || nextKeys.length > 2) return false
  const target = nextKeys.join(' ')
  const recent = previous.filter((p) => p.trim()).slice(-2)
  if (recent.length < 2) return false
  return recent.every((p) => p.split(/\s+/).map(wordKey).filter(Boolean).join(' ') === target)
}

/**
 * Safe tail of previous transcript pieces to feed into Whisper's `<|startofprev|>` prompt:
 * drops degenerate loops and repeated fillers so one hallucination cannot poison every later piece.
 */
export function sanitizePromptContext(pieces: readonly string[]): string {
  const recent = pieces
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(-6)
  if (!recent.length) return ''
  const joined = cleanTranscript(recent.join(' '))
  if (!joined || isHallucinationLoop(joined)) return ''
  // If the last two pieces are identical short fillers (e.g. "Okay.", "Okay."), reset context.
  if (recent.length >= 2) {
    const a = (recent.at(-1) ?? '').split(/\s+/).map(wordKey).filter(Boolean)
    const b = (recent.at(-2) ?? '').split(/\s+/).map(wordKey).filter(Boolean)
    if (a.length > 0 && a.length <= 2 && a.join(' ') === b.join(' ')) return ''
  }
  return joined
}

/**
 * The same words said over and over in a row ("и и и и", a sentence four times) are a model stuck
 * in a loop, not speech: one copy stays. A word may come three times ("да, да, да"); a phrase of
 * several words twice.
 */
export function collapseRepeats(text: string): string {
  const words = text.split(/\s+/).filter(Boolean)
  const out: string[] = []
  let i = 0
  while (i < words.length) {
    let skipped = false
    for (let n = 1; n <= 12 && i + 2 * n <= words.length; n++) {
      const phrase = words.slice(i, i + n).map(wordKey)
      if (!phrase.join('')) continue
      let times = 1
      while (
        i + (times + 1) * n <= words.length &&
        words
          .slice(i + times * n, i + (times + 1) * n)
          .map(wordKey)
          .every((w, j) => w === phrase[j])
      )
        times++
      if (times > (n === 1 ? 3 : 2)) {
        out.push(...words.slice(i, i + n))
        i += times * n
        skipped = true
        break
      }
    }
    if (!skipped) {
      out.push(words[i] as string)
      i++
    }
  }
  return out.join(' ')
}

/**
 * A transcript without what the model made up: sound tags, subtitle credits and other phrases
 * Whisper writes over silence, and loops. Real speech passes unchanged.
 */
export function cleanTranscript(text: string): string {
  const noTags = text.replace(SOUND_TAG, ' ')
  const kept = (noTags.match(SENTENCE) ?? []).filter((s) => !isJunk(s))
  const joined = kept.join(' ')
  if (isHallucinationLoop(joined)) return ''
  return collapseRepeats(joined)
    .replace(/\s+([,.!?…:;])/gu, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}
