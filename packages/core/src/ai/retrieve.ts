import { ImageTexts } from '../attachments/image-text'
import { toPlainText } from '../notes/markdown'
import { parseMarkdownSections } from '../notes/sections'
import { transliterate } from '../notes/translit'
import type { SqlDriver } from '../platform'
import { redactProtectedReferences } from '../privacy/reference'
import { parseSkill } from '../skills'
import { chunkNote } from './chunk'
import type { Indexer } from './indexer'
import type { ChatScope } from './scope'
import { dot } from './vectors'

export interface Fragment {
  noteId: string
  title: string
  ord: number
  text: string
  updatedAt: number
  /** Which searches found it; both means stronger evidence. */
  via: { keyword: boolean; semantic: boolean }
  score: number
  /** In a single-note scope: the note goes on past what is shown (read it whole with get_note). */
  partial?: boolean
  /** Headings present in the unseen remainder of a partial single-note scope. */
  remainingSections?: string[]
}

const STOPWORDS = new Set(
  (
    'the a an and or of to in on for with is are was were be been what when where who how why which ' +
    'about from that this these those it its my me i you your do does did not no can could would should ' +
    'our we us they them their has have had will just more also very than then into onto over under ' +
    'и в во на не что как где когда кто почему зачем про о об от до по за из у к с со а но или ли же бы ' +
    'это эта этот эти то та те мой моя мои мне меня я ты вы мы он она они был была были есть был ' +
    'наш наша наши его её их при для без уже ещё еще тоже также вот так там тут если ' +
    'el la los las un una unos unas y o de del en con por para que qué cómo como cuando dónde quién es son ' +
    'fue era mi mis me yo tu tus se lo le les al su sus hay nos mas más pero sin sobre'
  ).split(' '),
)

/** Generic query boilerplate dropped when more specific words are present in the query. */
const GENERIC_QUERY_WORDS = new Set([
  'note',
  'notes',
  'find',
  'show',
  'tell',
  'please',
  'much',
  'many',
  'need',
  'want',
  'used',
  'using',
  'make',
  'list',
  'info',
  'about',
  'заметка',
  'заметки',
  'заметках',
  'заметку',
  'найти',
  'найди',
  'покажи',
  'расскажи',
  'нужно',
  'можно',
  'какой',
  'какая',
  'какие',
  'nota',
  'notas',
  'cuanto',
  'cuánto',
  'cuando',
  'cuándo',
  'sobre',
  'buscar',
])

// Longest first. Enough to turn inflected forms into a shared prefix for FTS prefix matching.
const RU_ENDINGS = [
  'иями',
  'ями',
  'ами',
  'ого',
  'его',
  'ому',
  'ему',
  'ыми',
  'ими',
  'иях',
  'ться',
  'ешь',
  'ишь',
  'ах',
  'ях',
  'ов',
  'ев',
  'ей',
  'ой',
  'ый',
  'ий',
  'ая',
  'яя',
  'ое',
  'ее',
  'ую',
  'юю',
  'ом',
  'ем',
  'ам',
  'ям',
  'ть',
  'ла',
  'ли',
  'ло',
  'ет',
  'ют',
  'ут',
  'ит',
  'ат',
  'ят',
  'ы',
  'и',
  'а',
  'я',
  'о',
  'е',
  'у',
  'ю',
  'ь',
  'й',
]
const LATIN_ENDINGS = ['iones', 'ción', 'ing', 'ed', 'es', 's']

/** A light stemmer: strips a common ending so "токенами" and "токены" share the prefix "токен". */
export function stem(word: string): string {
  const cyrillic = /[\u0400-\u04ff]/.test(word)
  for (const end of cyrillic ? RU_ENDINGS : LATIN_ENDINGS) {
    if (word.endsWith(end) && word.length - end.length >= 4) return word.slice(0, -end.length)
  }
  return word
}

/**
 * Extracts exact high-signal identifiers from a query (error codes, invoice IDs, snake_case table
 * names, semver tags, long numbers): e.g. `INV-2026-8841`, `auth_otp_buckets`, `v0.2.8`, `U2723QE`.
 */
function extractExactIdentifiers(input: string): string[] {
  const tokens = input.match(/[\p{L}\p{N}][\p{L}\p{N}._-]{2,}/gu) ?? []
  const out: string[] = []
  for (const raw of tokens) {
    const t = raw.replace(/[.,;:!?]+$/, '')
    const hasDigit = /\d/.test(t)
    const hasLetter = /\p{L}/u.test(t)
    const hasStructSep = /[_-]/.test(t) || /\d\.\d/.test(t)
    const isLongNum = /^\d{6,}$/.test(t)
    const isCodeToken =
      (hasDigit && hasLetter && t.length >= 4) || (hasStructSep && t.length >= 5) || isLongNum
    if (isCodeToken) out.push(t)
  }
  return [...new Set(out)]
}

function rawContentWords(text: string): string[] {
  return text
    .normalize('NFC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t))
}

function contentWords(text: string): string[] {
  const raw = rawContentWords(text)
  const specific = raw.filter((t) => !GENERIC_QUERY_WORDS.has(t))
  return specific.length ? specific : raw
}

/** Keywords for full-text recall: any word may match (OR), stopwords and 1–2 letter words dropped. */
export function keywordQuery(input: string, extra: readonly string[] = []): string | null {
  // Extra keywords (translations, synonyms from query expansion) get their own budget so they
  // never crowd out the words the user actually typed.
  const terms = [
    ...rawContentWords(input).slice(0, 16),
    ...extra.flatMap(rawContentWords).slice(0, 16),
  ]
  if (!terms.length) return null
  // Russian and Spanish inflect: match on a stem so "заметках" finds "заметки"; and try the other
  // script, so "телеграм" finds "Telegram".
  const stems = terms.map(stem)
  const variants = stems.flatMap((t) => {
    const other = transliterate(t)
    return other ? [t, other] : [t]
  })
  return [...new Set(variants)].map((t) => `"${t}"*`).join(' OR ')
}

interface NoteRow {
  id: string
  title: string
  content: string
  updated_at: number
  raw_updated_at: number
  indexed_at: number | null
}

async function scopeNoteIds(db: SqlDriver, scope: ChatScope): Promise<Set<string> | null> {
  if (scope.kind === 'all') return null
  if (scope.kind === 'note') return new Set([scope.id])
  const rows = await db.query<{ id: string }>(
    `WITH RECURSIVE sub(id) AS (SELECT ? UNION SELECT f.id FROM folders f JOIN sub ON f.parent_id = sub.id)
     SELECT n.id FROM notes n WHERE n.deleted_at IS NULL AND n.folder_id IN (SELECT id FROM sub)`,
    [scope.id],
  )
  return new Set(rows.map((r) => r.id))
}

/** The passage made of a note's image text (OCR) comes after its own passages. */
const IMAGE_ORD = 10_000

const RRF_K = 60
const DAY = 86_400_000

/**
 * Dual-gate semantic calibration for `multilingual-e5-small@q8`:
 * - Uses a sloped `(sim, prominence_over_p95)` acceptance curve instead of a single flat cutoff:
 *   high-cosine peaks need only modest prominence, while mid-cosine candidates must stand out
 *   sharply above the query's background distribution (`p95`, `mean`, `std`).
 * - Accounts for `e5-small`'s natural `-0.03` cosine shift across scripts (Cyrillic <-> Latin) so
 *   genuine cross-lingual rank-1 peaks are preserved without letting same-language noise through.
 */
const MIN_CORPUS_FOR_GATE = 15
const TOP_MARGIN = 0.05

function dominantScript(s: string): 'cyrillic' | 'latin' | 'mixed' {
  let cyr = 0
  let lat = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c >= 0x0400 && c <= 0x04ff) cyr++
    else if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) lat++
  }
  const total = cyr + lat
  if (total < 4) return 'mixed'
  if (cyr / total >= 0.65) return 'cyrillic'
  if (lat / total >= 0.65) return 'latin'
  return 'mixed'
}

function isCrossScript(query: string, text: string): boolean {
  const qs = dominantScript(query)
  const ts = dominantScript(text)
  return (qs === 'cyrillic' && ts === 'latin') || (qs === 'latin' && ts === 'cyrillic')
}

interface SemanticNoteHit {
  noteId: string
  ord: number
  sim: number
  prominence: number
  z: number
}

/**
 * First-pass candidate selection over per-note best cosine scores using corpus background stats
 * (`p95`, `mean`, `std`). Background statistics are computed across the full indexed corpus BEFORE
 * filtering to `allowed` (e.g. a small project folder of 20–30 notes) so relevant notes inside the
 * folder never inflate `p95` and `std` and reject themselves. Cross-script confirmation is applied
 * once chunk texts are loaded so same-script noise is held to the stricter bar while true
 * cross-script peaks survive.
 */
function selectSemanticCandidates(
  byNote: Map<string, { ord: number; sim: number }>,
  opts: { limit: number; margin?: number; allowed?: ReadonlySet<string> | null },
): { candidates: SemanticNoteHit[]; p95: number; smallVault: boolean } {
  const allRanked = [...byNote.entries()].sort((a, b) => b[1].sim - a[1].sim)
  if (!allRanked.length) return { candidates: [], p95: 0, smallVault: true }

  const scopedRanked = opts.allowed
    ? allRanked.filter(([noteId]) => opts.allowed!.has(noteId))
    : allRanked
  if (!scopedRanked.length) return { candidates: [], p95: 0, smallVault: true }

  const topSim = scopedRanked[0]![1].sim
  const margin = opts.margin ?? TOP_MARGIN

  if (allRanked.length < MIN_CORPUS_FOR_GATE) {
    const candidates = scopedRanked
      .filter(([, h]) => h.sim > 0.25 && h.sim >= topSim - Math.max(margin, 0.08))
      .slice(0, opts.limit)
      .map(([noteId, h]) => ({ noteId, ord: h.ord, sim: h.sim, prominence: 0.04, z: 3 }))
    return { candidates, p95: 0, smallVault: true }
  }

  const vals = allRanked.map(([, h]) => h.sim)
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length
  const std = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length) || 0.01
  const p95Idx = Math.min(allRanked.length - 1, Math.max(1, Math.floor(allRanked.length * 0.05)))
  const p95 = vals[p95Idx]!

  // Pre-filter generously enough to let cross-script candidates reach text verification, then
  // `passesSemanticGate` applies the exact same-script vs cross-script decision boundary.
  const candidates: SemanticNoteHit[] = []
  for (const [noteId, h] of scopedRanked) {
    if (h.sim < topSim - Math.max(margin, 0.06)) break
    if (h.sim < 0.77) break
    const prominence = h.sim - p95
    const z = (h.sim - mean) / std
    candidates.push({ noteId, ord: h.ord, sim: h.sim, prominence, z })
    if (candidates.length >= opts.limit) break
  }
  return { candidates, p95, smallVault: false }
}

/** Final precision gate for a semantic hit once its text/title are known. */
function passesSemanticGate(
  hit: SemanticNoteHit,
  query: string,
  titleAndText: string,
  topAcceptedSim: number | null,
  margin: number,
  smallVault: boolean,
): boolean {
  if (smallVault) return true
  if (topAcceptedSim !== null && hit.sim < topAcceptedSim - margin) return false

  if (isCrossScript(query, titleAndText)) {
    // Multilingual E5 has ~0.03 lower raw cosine across Cyrillic <-> Latin scripts.
    if (hit.sim >= 0.812 && hit.prominence >= 0.01 && hit.z >= 2.0) return true
    if (hit.sim >= 0.77 && hit.prominence >= 0.024 && hit.z >= 2.8) return true
    return false
  }

  // Same-script pairs: hold a strict bar to keep negative FPR near 0%.
  if (hit.sim >= 0.842 && hit.prominence >= 0.012) return true
  if (hit.sim >= 0.834 && hit.prominence >= 0.03 && hit.z >= 3.0) return true
  if (hit.sim >= 0.822 && hit.prominence >= 0.042 && hit.z >= 3.3) return true
  return false
}

/**
 * Parent-Section Expansion: if a matching passage lives inside a Markdown section (`## Heading ...`)
 * that fits comfortably (`<= maxChars`), return the entire logical section so agents never miss
 * caveats or `UPD` lines at the bottom of that section and avoid an extra `get_note` round-trip.
 */
function expandToParentSection(noteContent: string, chunkText: string, maxChars = 1500): string {
  const safe = redactProtectedReferences(noteContent)
  const sections = parseMarkdownSections(safe).filter((s) => !s.isDetails && s.level >= 2)
  if (!sections.length) return chunkText

  // Match the section whose plain text shares the strongest probe overlap with chunkText.
  const lines = chunkText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 12)
  const probes = lines.slice(0, 3).map((l) => l.slice(0, 60).toLowerCase())
  if (!probes.length) return chunkText

  let bestSec: { start: number; end: number; score: number } | null = null
  for (const s of sections) {
    const raw = safe.slice(s.start, s.end)
    const plainLower = toPlainText(raw, { tasks: true }).toLowerCase()
    let score = 0
    for (const p of probes) {
      if (plainLower.includes(p)) score++
    }
    if (
      score > 0 &&
      (!bestSec ||
        score > bestSec.score ||
        (score === bestSec.score && s.end - s.start < bestSec.end - bestSec.start))
    ) {
      bestSec = { start: s.start, end: s.end, score }
    }
  }
  if (!bestSec) return chunkText
  const fullPlain = toPlainText(safe.slice(bestSec.start, bestSec.end), { tasks: true }).trim()
  if (fullPlain.length > chunkText.length && fullPlain.length <= maxChars) {
    return fullPlain
  }
  return chunkText
}

/**
 * Passages for a question: coverage-gated full-text, exact identifier boost, and dual-gated
 * semantic search fused at note level, nudged gently towards recent notes. Works without embeddings
 * (keyword only) and without keywords (semantic only). In a single-note scope, the whole note is
 * the context.
 */
export async function retrieve(
  db: SqlDriver,
  indexer: Indexer | null,
  question: string,
  scope: ChatScope,
  opts: {
    limit?: number
    now?: number
    /** More words for full-text recall only, e.g. translations of the question. */
    extraKeywords?: readonly string[]
    /**
     * Single-note scope: a note up to this long is given whole, as one fragment; a longer one is
     * given from the start up to this much. Default: its first `limit` passages.
     */
    wholeNoteChars?: number
    /** Called when semantic search did not run (no indexer, empty index, or embedder failure). */
    onSemanticUnavailable?: () => void
  } = {},
): Promise<Fragment[]> {
  const limit = opts.limit ?? 8
  const now = opts.now ?? Date.now()
  const allowed = await scopeNoteIds(db, scope)
  const notes = new Map<string, NoteRow>()

  const loadNotes = async (ids: string[]) => {
    const missing = ids.filter((id) => !notes.has(id))
    if (!missing.length) return
    const rows = await db.query<NoteRow & { [k: string]: string | number | null }>(
      `SELECT id, title, content, edited_at AS updated_at, updated_at AS raw_updated_at, indexed_at FROM notes
        WHERE deleted_at IS NULL AND id IN (${missing.map(() => '?').join(',')})`,
      missing,
    )
    for (const r of rows) notes.set(r.id, r)
  }
  const chunkCache = new Map<string, ReturnType<typeof chunkNote>>()
  const chunksOf = (note: NoteRow) => {
    let cached = chunkCache.get(note.id)
    if (!cached) {
      cached = chunkNote(note.content)
      chunkCache.set(note.id, cached)
    }
    return cached
  }

  // Single note: everything in it is relevant context.
  if (scope.kind === 'note') {
    await loadNotes([scope.id])
    const note = notes.get(scope.id)
    if (!note) return []
    const whole = opts.wholeNoteChars
    if (whole !== undefined && note.content.length <= whole) {
      return [
        {
          noteId: note.id,
          title: note.title,
          ord: 0,
          text: redactProtectedReferences(note.content),
          updatedAt: Number(note.updated_at),
          via: { keyword: true, semantic: false },
          score: 1,
        },
      ]
    }
    const chunks = chunkNote(note.content)
    let shown = chunks.slice(0, limit)
    if (whole !== undefined) {
      let used = 0
      shown = chunks.filter((c) => {
        used += c.text.length
        return used <= whole
      })
      if (!shown.length) shown = chunks.slice(0, 1)
    }
    const partial = shown.length < chunks.length
    let remainingSections: string[] | undefined
    if (partial) {
      const shownText = shown.map((c) => c.text).join('\n')
      const unseen = parseMarkdownSections(note.content)
        .filter((s) => !s.isDetails && s.level >= 2 && !shownText.includes(s.title))
        .map((s) => s.title)
        .slice(0, 10)
      if (unseen.length) remainingSections = unseen
    }
    return shown.map((c, idx) => ({
      noteId: note.id,
      title: note.title,
      ord: c.ord,
      text: c.text,
      updatedAt: Number(note.updated_at),
      via: { keyword: true, semantic: false },
      score: 1,
      ...(partial ? { partial: true } : {}),
      ...(idx === 0 && remainingSections ? { remainingSections } : {}),
    }))
  }

  // Note-level candidate map: keyword + semantic evidence reinforces the same note cleanly.
  interface NoteCandidate {
    noteId: string
    title: string
    ord: number
    text: string
    updatedAt: number
    via: { keyword: boolean; semantic: boolean }
    rrf: number
    exactBoost: number
    bestPassagePriority: number
  }
  const byNote = new Map<string, NoteCandidate>()

  const isSkillNote = (n: NoteRow) => parseSkill(n.content.slice(0, 1400)) !== null

  const upsert = (
    noteId: string,
    ord: number,
    text: string,
    kind: 'keyword' | 'semantic',
    rrfDelta: number,
    passagePriority: number,
    exactBoost = 0,
  ) => {
    const note = notes.get(noteId)
    if (!note || isSkillNote(note)) return
    const existing = byNote.get(noteId)
    if (!existing) {
      byNote.set(noteId, {
        noteId,
        title: note.title,
        ord,
        text,
        updatedAt: Number(note.updated_at),
        via: { keyword: kind === 'keyword', semantic: kind === 'semantic' },
        rrf: rrfDelta,
        exactBoost,
        bestPassagePriority: passagePriority,
      })
      return
    }
    existing.via[kind] = true
    existing.rrf += rrfDelta
    if (exactBoost > existing.exactBoost) existing.exactBoost = exactBoost
    if (passagePriority > existing.bestPassagePriority) {
      existing.ord = ord
      existing.text = text
      existing.bestPassagePriority = passagePriority
    }
  }

  // ── 1. Exact identifier & coverage-gated FTS5 recall ───────────────────────────────────────
  const exactIds = extractExactIdentifiers(question)
  const exactLowers = exactIds.map((t) => t.toLowerCase())
  const primaryWords = contentWords(question)
  const extraWords = (opts.extraKeywords ?? []).flatMap(contentWords)
  const primaryStems = [...new Set(primaryWords.map(stem))]
  const extraStems = [...new Set(extraWords.map(stem))]
  const stemVariants = (s: string) => {
    const tr = transliterate(s)
    return tr ? [s, tr] : [s]
  }
  const stemMatches = (haystackLower: string, s: string) =>
    stemVariants(s).some((v) => haystackLower.includes(v))

  // Minimum distinct query stems required for a non-exact FTS hit to count (eliminates 1-word OR noise).
  const minPrimaryStems =
    primaryStems.length <= 2
      ? 1
      : primaryStems.length <= 4
        ? 2
        : Math.max(2, Math.ceil(primaryStems.length * 0.42))

  // Direct exact-ID SQL scan guarantees codes like `18210202000011000160` or `INV-2026-8841` never miss.
  const folderScopeSql =
    scope.kind === 'folder'
      ? ` AND n.folder_id IN (WITH RECURSIVE sub(id) AS (SELECT ? UNION SELECT f.id FROM folders f JOIN sub ON f.parent_id = sub.id) SELECT id FROM sub)`
      : ''
  const folderScopeParams = scope.kind === 'folder' ? [scope.id] : []

  if (exactIds.length) {
    const exactRows = await db.query<{ id: string }>(
      `SELECT n.id FROM notes n WHERE n.deleted_at IS NULL${folderScopeSql} AND (${exactIds.map(() => 'instr(lower(n.content), ?) > 0').join(' OR ')}) LIMIT 20`,
      [...folderScopeParams, ...exactLowers],
    )
    const ids = exactRows.map((r) => r.id).filter((id) => !allowed || allowed.has(id))
    await loadNotes(ids)
    let rank = 0
    for (const id of ids) {
      const note = notes.get(id)
      if (!note || isSkillNote(note)) continue
      const chunks = chunksOf(note)
      const best = chunks
        .map((c) => {
          const low = c.text.toLowerCase()
          const exactHits = exactLowers.filter((e) => low.includes(e)).length
          const stemHits = primaryStems.filter((s) => stemMatches(low, s)).length
          return { c, score: exactHits * 10 + stemHits }
        })
        .sort((a, b) => b.score - a.score)[0]
      if (best) upsert(id, best.c.ord, best.c.text, 'keyword', 1.5 / (RRF_K + rank++), 100, 0.14)
    }
  }

  const match = keywordQuery(question, opts.extraKeywords)
  if (match) {
    const hits = await db.query<{ id: string }>(
      `SELECT n.id FROM notes_fts JOIN notes n ON n.rowid = notes_fts.rowid
        WHERE notes_fts MATCH ? AND n.deleted_at IS NULL${folderScopeSql}
        ORDER BY bm25(notes_fts, 4.0, 1.0) LIMIT 50`,
      [match, ...folderScopeParams],
    )
    const ids = hits.map((h) => h.id).filter((id) => !allowed || allowed.has(id))
    await loadNotes(ids)

    let rank = 0
    for (const id of ids) {
      const note = notes.get(id)
      if (!note || isSkillNote(note)) continue
      const fullLower = `${note.title}\n${note.content}`.toLowerCase()
      const hasExactId = exactLowers.some((e) => fullLower.includes(e))
      const matchedPrimary = primaryStems.filter((s) => stemMatches(fullLower, s)).length
      const matchedExtra = extraStems.filter((s) => stemMatches(fullLower, s)).length

      const passesCoverage =
        hasExactId ||
        matchedPrimary >= minPrimaryStems ||
        (extraStems.length > 0 && matchedExtra >= Math.min(1, extraStems.length))
      if (!passesCoverage) continue

      const coverage = primaryStems.length ? matchedPrimary / primaryStems.length : 1
      const titleLower = note.title.toLowerCase()
      const titleHit = primaryStems.some((s) => stemMatches(titleLower, s))
      const chunks = chunksOf(note)
      const allStems = [...new Set([...primaryStems, ...extraStems])]
      const best = chunks
        .map((c) => {
          const low = c.text.toLowerCase()
          const eHits = exactLowers.filter((e) => low.includes(e)).length
          const sHits = allStems.filter((s) => stemMatches(low, s)).length
          return { c, score: eHits * 10 + sHits }
        })
        .sort((a, b) => b.score - a.score)[0]

      if (best) {
        const weight = hasExactId ? 1.5 : 0.85 + coverage * 0.55 + (titleHit ? 0.15 : 0)
        const exactBoost = hasExactId
          ? 0.14
          : coverage >= 0.99 && primaryStems.length >= 2
            ? 0.015
            : 0
        upsert(
          id,
          best.c.ord,
          best.c.text,
          'keyword',
          weight / (RRF_K + rank++),
          20 + coverage * 10,
          exactBoost,
        )
      }
    }

    // Text read from the notes' images (OCR) answers too: a photo of a receipt, a page, a board.
    const pictured = (await new ImageTexts(db).matchNotes(match, { limit: 20 })).filter(
      (m) => !allowed || allowed.has(m.noteId),
    )
    await loadNotes(pictured.map((m) => m.noteId))
    for (const [i, m] of pictured.entries()) {
      const low = m.text.toLowerCase()
      const hasExactId = exactLowers.some((e) => low.includes(e))
      const matchedPrimary = primaryStems.filter((s) => stemMatches(low, s)).length
      const matchedExtra = extraStems.filter((s) => stemMatches(low, s)).length
      if (
        !hasExactId &&
        matchedPrimary < minPrimaryStems &&
        !(extraStems.length > 0 && matchedExtra >= 1)
      ) {
        continue
      }
      upsert(
        m.noteId,
        IMAGE_ORD,
        `Text in an image of this note:\n${m.text.slice(0, 800)}`,
        'keyword',
        (hasExactId ? 1.5 : 1.0) / (RRF_K + i),
        hasExactId ? 110 : 25,
        hasExactId ? 0.14 : 0,
      )
    }
  }

  // ── 2. Dual-gated semantic recall over indexed passages ────────────────────────────────────
  if (!indexer) {
    opts.onSemanticUnavailable?.()
  } else {
    try {
      const q = await indexer.embedQuery(question)
      const indexed = await indexer.all()
      if (indexed.size === 0) {
        opts.onSemanticUnavailable?.()
      }
      const bestChunkPerNote = new Map<string, { ord: number; sim: number }>()
      for (const [noteId, chunks] of indexed) {
        for (const c of chunks) {
          const sim = dot(q, c.vector)
          if (sim > (bestChunkPerNote.get(noteId)?.sim ?? -Infinity)) {
            bestChunkPerNote.set(noteId, { ord: c.ord, sim })
          }
        }
      }

      const { candidates: semCandidates, smallVault } = selectSemanticCandidates(bestChunkPerNote, {
        limit: Math.max(limit * 3, 24),
        allowed,
      })

      if (semCandidates.length) {
        const [texts] = await Promise.all([
          indexer.loadTexts(semCandidates),
          loadNotes(semCandidates.map((t) => t.noteId)),
        ])
        let topAcceptedSim: number | null = null
        let rank = 0
        for (const t of semCandidates) {
          const note = notes.get(t.noteId)
          if (!note || isSkillNote(note)) continue
          let text = texts.get(`${t.noteId}:${t.ord}`)
          // Freshness + protected-fragment safety: if the note changed after indexing, re-chunk live.
          const latestTs = Math.max(Number(note.updated_at), Number(note.raw_updated_at ?? 0))
          const isStale = note.indexed_at === null || Number(note.indexed_at) < latestTs
          if (text === undefined || isStale) {
            const liveChunks = chunksOf(note)
            text = liveChunks[t.ord]?.text ?? liveChunks[0]?.text
          }
          if (!text) continue
          if (
            !passesSemanticGate(
              t,
              question,
              `${note.title}\n${text}`,
              topAcceptedSim,
              TOP_MARGIN,
              smallVault,
            )
          ) {
            continue
          }
          if (topAcceptedSim === null) topAcceptedSim = t.sim
          const safeText = redactProtectedReferences(text)
          // Reward sharp semantic peaks cleanly so cross-lingual matches shine.
          const weight = 1.0 + Math.min(0.85, Math.max(0, t.prominence) * 8)
          upsert(
            t.noteId,
            t.ord,
            safeText,
            'semantic',
            weight / (RRF_K + rank++),
            30 + t.prominence * 100,
          )
        }
      }
    } catch {
      // Model unavailable (offline first run, blocked download, Desktop closed): keyword results still answer.
      opts.onSemanticUnavailable?.()
    }
  }

  // ── 3. Final ranking + Parent-Section expansion for top 3 hits ─────────────────────────────
  const ranked = [...byNote.values()]
    .map((f) => {
      const ageDays = Math.max(0, (now - f.updatedAt) / DAY)
      const score = f.exactBoost + f.rrf * (1 + 0.08 * Math.exp(-ageDays / 30))
      return {
        noteId: f.noteId,
        title: f.title,
        ord: f.ord,
        text: f.text,
        updatedAt: f.updatedAt,
        via: f.via,
        score,
      }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)

  for (let i = 0; i < Math.min(3, ranked.length); i++) {
    const hit = ranked[i]!
    if (hit.ord === IMAGE_ORD) continue
    const note = notes.get(hit.noteId)
    if (note) {
      hit.text = expandToParentSection(note.content, hit.text)
    }
  }

  return ranked
}

export interface SimilarNote {
  noteId: string
  title: string
  /** The passage closest to the query. */
  text: string
  similarity: number
}

/**
 * Notes closest in meaning to `query`, one per note, best passage first. Uses the same dual gate
 * (absolute floor + query-adaptive prominence over background p95 + top margin) so unrelated
 * queries in the app's search bar return zero garbage results.
 */
export async function similarNotes(
  db: SqlDriver,
  indexer: Indexer,
  query: string,
  opts: {
    limit?: number
    margin?: number
    exclude?: ReadonlySet<string>
    /** Restrict matches to a specific subset of note IDs (e.g. saved links) while keeping full-corpus background calibration. */
    allowed?: ReadonlySet<string>
  } = {},
): Promise<SimilarNote[]> {
  const limit = opts.limit ?? 5
  const margin = opts.margin ?? 0.06
  const q = await indexer.embedQuery(query)
  const best = new Map<string, { ord: number; sim: number }>()
  for (const [noteId, chunks] of await indexer.all()) {
    if (opts.exclude?.has(noteId)) continue
    for (const c of chunks) {
      const sim = dot(q, c.vector)
      if (sim > (best.get(noteId)?.sim ?? -Infinity)) best.set(noteId, { ord: c.ord, sim })
    }
  }

  const { candidates: picked, smallVault } = selectSemanticCandidates(best, {
    limit: Math.max(limit * 3, 24),
    margin,
    ...(opts.allowed ? { allowed: opts.allowed } : {}),
  })
  if (!picked.length) return []

  const [rows, texts] = await Promise.all([
    db.query<{
      id: string
      title: string
      content: string
      updated_at: number
      indexed_at: number | null
    }>(
      `SELECT id, title, content, edited_at AS updated_at, indexed_at FROM notes
        WHERE deleted_at IS NULL AND id IN (${picked.map(() => '?').join(',')})`,
      picked.map((h) => h.noteId),
    ),
    indexer.loadTexts(picked.map((h) => ({ noteId: h.noteId, ord: h.ord }))),
  ])
  const byId = new Map(rows.map((r) => [r.id, r]))
  const out: SimilarNote[] = []
  let topAcceptedSim: number | null = null
  for (const h of picked) {
    const note = byId.get(h.noteId)
    if (!note || parseSkill(note.content.slice(0, 1400)) !== null) continue
    let text = texts.get(`${h.noteId}:${h.ord}`)
    const isStale = note.indexed_at === null || Number(note.indexed_at) < Number(note.updated_at)
    if (text === undefined || isStale) {
      const liveChunks = chunkNote(note.content)
      text = liveChunks[h.ord]?.text ?? liveChunks[0]?.text
    }
    if (!text) continue
    if (
      !passesSemanticGate(h, query, `${note.title}\n${text}`, topAcceptedSim, margin, smallVault)
    ) {
      continue
    }
    if (topAcceptedSim === null) topAcceptedSim = h.sim
    out.push({
      noteId: h.noteId,
      title: note.title,
      text: redactProtectedReferences(text),
      similarity: h.sim,
    })
    if (out.length >= limit) break
  }
  return out
}
