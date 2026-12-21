import { APP_FENCE_LANG, APP_FENCE_RE, extractAppState, parseAppFenceInfo } from '../apps'

export interface MarkdownSection {
  /** Heading level (1-6) or 0 for a `<details>` or `fixnote-app` block. */
  level: number
  /** Clean heading text, `<summary>` label, or interactive app title. */
  title: string
  /** Character offset in the original markdown where this section begins. */
  start: number
  /** Character offset in the original markdown where this section ends. */
  end: number
  /** True when this entry came from a `<details>` block. */
  isDetails: boolean
  /** True when this entry came from a `` ```fixnote-app `` block. */
  isApp?: boolean
}

export interface CollapsedDetailsResult {
  text: string
  collapsedChars: number
  collapsedBlocks: Array<{ label: string; chars: number }>
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*$/
const FENCE_RE = /^(`{3,}|~{3,})/
const DETAILS_RE = /<details\b[^>]*>([\s\S]*?)<\/details>/gi
const SUMMARY_RE = /<summary\b[^>]*>([\s\S]*?)<\/summary>/i

function stripInlineTags(s: string): string {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function approxTokens(chars: number): number {
  return Math.max(1, Math.round(chars / 3.8))
}

/**
 * Parses Markdown headings (respecting fenced code blocks) and `<details>` blocks into ordered
 * sections with exact character spans.
 */
export function parseMarkdownSections(markdown: string): MarkdownSection[] {
  const lines = markdown.split('\n')
  const headings: Array<{ level: number; title: string; start: number }> = []
  let offset = 0
  let fence: { char: string; len: number } | null = null

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    const trimmed = line.trimStart()
    if (!fence) {
      const fm = FENCE_RE.exec(trimmed)
      if (fm?.[1]) {
        fence = { char: fm[1][0]!, len: fm[1].length }
      } else {
        const hm = HEADING_RE.exec(trimmed)
        if (hm?.[1] && hm[2]) {
          headings.push({
            level: hm[1].length,
            title: stripInlineTags(hm[2]),
            start: offset,
          })
        }
      }
    } else {
      const closeTrim = trimmed.trimEnd()
      if (closeTrim.length >= fence.len && [...closeTrim].every((ch) => ch === fence!.char)) {
        fence = null
      }
    }
    offset += line.length + 1
  }

  const sections: MarkdownSection[] = []
  for (let i = 0; i < headings.length; i++) {
    const cur = headings[i]!
    let end = markdown.length
    for (let j = i + 1; j < headings.length; j++) {
      const next = headings[j]!
      if (next.level <= cur.level) {
        end = next.start
        break
      }
    }
    sections.push({
      level: cur.level,
      title: cur.title,
      start: cur.start,
      end,
      isDetails: false,
    })
  }

  // Also index `<details>` blocks so callers can address e.g. section="Transcript".
  for (const m of markdown.matchAll(DETAILS_RE)) {
    const full = m[0]
    const inner = m[1] ?? ''
    const sm = SUMMARY_RE.exec(inner)
    const label = sm?.[1] ? stripInlineTags(sm[1]) : 'Details'
    sections.push({
      level: 0,
      title: label || 'Details',
      start: m.index ?? 0,
      end: (m.index ?? 0) + full.length,
      isDetails: true,
    })
  }

  // Also index `fixnote-app` interactive blocks so callers can address e.g. section="Unit economics".
  if (markdown.includes(APP_FENCE_LANG)) {
    for (const m of markdown.matchAll(APP_FENCE_RE)) {
      const full = m[0]
      const meta = parseAppFenceInfo(m[2] ?? '')
      const label = meta.title || 'Interactive app'
      sections.push({
        level: 0,
        title: label,
        start: m.index ?? 0,
        end: (m.index ?? 0) + full.length,
        isDetails: false,
        isApp: true,
      })
    }
  }

  return sections.sort((a, b) => a.start - b.start)
}

const APP_COLLAPSE_MIN_CHARS = 1200
const APP_STATE_INLINE_MAX_CHARS = 2000

/**
 * Replaces large `<details>` blocks (e.g. raw meeting transcripts >= `minChars`) and interactive
 * `fixnote-app` code blocks with compact placeholders instructing the agent how to read them
 * verbatim via `get_note(section=...)` or `mode="raw"`. For `fixnote-app`, any compact persisted
 * JSON state (`#fixnote-state`, <= 2 KB) is included inline so agents see live user data without
 * spending tokens on HTML/CSS/JS.
 */
export function collapseLargeDetails(markdown: string, minChars = 2500): CollapsedDetailsResult {
  const hasDetails = markdown.includes('<details')
  const hasApps = markdown.includes(APP_FENCE_LANG)
  if (!hasDetails && !hasApps) {
    return { text: markdown, collapsedChars: 0, collapsedBlocks: [] }
  }
  let collapsedChars = 0
  const collapsedBlocks: Array<{ label: string; chars: number }> = []
  let text = markdown
  if (hasDetails) {
    text = text.replace(DETAILS_RE, (full, inner: string) => {
      const body = inner.replace(SUMMARY_RE, '').trim()
      if (body.length < minChars) return full
      const sm = SUMMARY_RE.exec(inner)
      const label = (sm?.[1] ? stripInlineTags(sm[1]) : '') || 'Details'
      collapsedChars += body.length
      collapsedBlocks.push({ label, chars: body.length })
      return `[Collapsed section "${label}": ${body.length.toLocaleString('en-US')} chars (~${approxTokens(body.length).toLocaleString('en-US')} tokens). Call get_note(id, section="${label}") to read verbatim.]`
    })
  }
  if (hasApps) {
    text = text.replace(APP_FENCE_RE, (full, _fence, info: string | undefined, body: string) => {
      const code = body ?? ''
      if (code.length < APP_COLLAPSE_MIN_CHARS) return full
      const meta = parseAppFenceInfo(info ?? '')
      const label = meta.title || 'Interactive app'
      const state = extractAppState(code)
      const stateSnippet =
        state && state.raw.length <= APP_STATE_INLINE_MAX_CHARS ? `\nState: ${state.raw}` : ''
      const saved = Math.max(0, code.length - stateSnippet.length)
      collapsedChars += saved
      collapsedBlocks.push({ label, chars: code.length })
      const desc = meta.description ? ` — ${meta.description}` : ''
      return `<!-- collapsed fixnote-app "${label}"${desc}: ${code.length.toLocaleString('en-US')} chars (~${approxTokens(code.length).toLocaleString('en-US')} tokens) omitted from preview. Call get_note(id, section="${label}") or mode="raw" to inspect. NEVER write this comment marker into notes; always write real \`\`\`fixnote-app blocks. -->${stateSnippet}`
    })
  }
  return { text, collapsedChars, collapsedBlocks }
}

/** Compact Markdown outline of a note's headings and collapsible blocks with sizes and task counts. */
export function buildNoteOutline(markdown: string): string {
  const sections = parseMarkdownSections(markdown)
  const totalChars = markdown.length
  const totalTasks = (markdown.match(/^\s*[-*]\s+\[[ xX]\]/gm) ?? []).length
  const openTasks = (markdown.match(/^\s*[-*]\s+\[ \]/gm) ?? []).length

  const header = `Outline (${totalChars.toLocaleString('en-US')} chars, ~${approxTokens(totalChars).toLocaleString('en-US')} tokens${totalTasks ? `, ${openTasks}/${totalTasks} open tasks` : ''}):`
  if (!sections.length) {
    const preview = markdown.trim().slice(0, 280)
    return `${header}\n(no headings)\n\nPreview:\n${preview}${markdown.trim().length > 280 ? '…' : ''}`
  }

  const lines = [header]
  for (const s of sections) {
    const len = Math.max(0, s.end - s.start)
    if (s.isDetails) {
      lines.push(`- <details> ${s.title} (${len.toLocaleString('en-US')} chars)`)
    } else if (s.isApp) {
      lines.push(`- <fixnote-app> ${s.title} (${len.toLocaleString('en-US')} chars)`)
    } else {
      const indent = '  '.repeat(Math.max(0, s.level - 1))
      lines.push(
        `${indent}- ${'#'.repeat(s.level)} ${s.title} (${len.toLocaleString('en-US')} chars)`,
      )
    }
  }
  lines.push(
    '\nCall get_note(id, section="<heading>") to read one section, or get_note(id) for the full note.',
  )
  return lines.join('\n')
}

/** Extracts Markdown checklists (`- [ ]` / `- [x]`) grouped under their parent headings. */
export function extractTasks(markdown: string): string {
  const lines = markdown.split('\n')
  const out: string[] = []
  let currentHeading = ''
  let emittedHeading = ''
  let fence: { char: string; len: number } | null = null
  let total = 0
  let open = 0

  for (const line of lines) {
    const trimmed = line.trimStart()
    if (!fence) {
      const fm = FENCE_RE.exec(trimmed)
      if (fm?.[1]) {
        fence = { char: fm[1][0]!, len: fm[1].length }
        continue
      }
    } else {
      const closeTrim = trimmed.trimEnd()
      if (closeTrim.length >= fence.len && [...closeTrim].every((ch) => ch === fence!.char)) {
        fence = null
      }
      continue
    }
    const hm = HEADING_RE.exec(trimmed)
    if (hm?.[1] && hm[2]) {
      currentHeading = `${hm[1]} ${stripInlineTags(hm[2])}`
      continue
    }
    const tm = /^\s*[-*]\s+\[([ xX])\]\s+(.+)$/.exec(line)
    if (tm) {
      total++
      if (tm[1] === ' ') open++
      if (currentHeading && currentHeading !== emittedHeading) {
        if (out.length) out.push('')
        out.push(currentHeading)
        emittedHeading = currentHeading
      }
      out.push(line.trimEnd())
    }
  }

  if (!total) return 'No tasks (`- [ ]` / `- [x]`) found in this note.'
  return `Tasks (${open} open / ${total} total):\n\n${out.join('\n')}`
}

/**
 * Extracts a single named section (heading or `<details><summary>` label) from a note.
 * Matches exact (case-insensitive) -> prefix -> substring. Throws with available section names
 * when no match is found.
 */
export function extractSection(
  markdown: string,
  sectionQuery: string,
): { title: string; content: string; isDetails: boolean } {
  const want = sectionQuery.trim().toLowerCase()
  if (!want) throw new Error('Pass a non-empty `section` heading name.')
  const sections = parseMarkdownSections(markdown)
  const norm = (s: string) => s.trim().toLowerCase()

  const pick =
    sections.find((s) => norm(s.title) === want) ??
    sections.find((s) => norm(s.title).startsWith(want)) ??
    sections.find((s) => norm(s.title).includes(want))

  if (!pick) {
    const available = sections
      .filter((s) => s.level !== 1 || sections.length === 1)
      .slice(0, 16)
      .map((s) => `"${s.title}"`)
      .join(', ')
    throw new Error(
      available
        ? `No section matching "${sectionQuery}". Available sections: ${available}.`
        : `No section matching "${sectionQuery}" (this note has no headings). Call get_note(id) for the full note.`,
    )
  }

  let slice = markdown.slice(pick.start, pick.end).trim()
  if (pick.isDetails) {
    // Strip outer <details><summary>...</summary> wrapper so the verbatim content is clean.
    const inner = slice
      .replace(/^<details\b[^>]*>/i, '')
      .replace(/<\/details>\s*$/i, '')
      .replace(SUMMARY_RE, '')
      .trim()
    slice = `## ${pick.title}\n\n${inner}`
  }
  return { title: pick.title, content: slice, isDetails: pick.isDetails }
}

const MAX_LINE_RANGE_COUNT = 400

/**
 * Extracts a 1-based line slice from a note: `"start:count"` (e.g. `"120:40"` = 40 lines starting
 * at line 120) or `"start-end"` (inclusive, e.g. `"120-160"`). Capped at 400 lines per call.
 */
export function extractLineRange(
  markdown: string,
  spec: string,
): { content: string; from: number; to: number; totalLines: number } {
  const trimmed = spec.trim()
  const allLines = markdown.split('\n')
  const totalLines = allLines.length

  let from: number
  let to: number
  const colonMatch = /^(\d+):(\d+)$/.exec(trimmed)
  const dashMatch = /^(\d+)-(\d+)$/.exec(trimmed)
  if (colonMatch) {
    from = Number(colonMatch[1])
    const count = Number(colonMatch[2])
    if (from < 1 || count < 1) {
      throw new Error(
        `Invalid lines range "${spec}". Line numbers and count must be >= 1 (e.g. "120:40").`,
      )
    }
    const clampedCount = Math.min(count, MAX_LINE_RANGE_COUNT)
    to = Math.min(totalLines, from + clampedCount - 1)
  } else if (dashMatch) {
    from = Number(dashMatch[1])
    const end = Number(dashMatch[2])
    if (from < 1 || end < from) {
      throw new Error(
        `Invalid lines range "${spec}". Use "start-end" with 1 <= start <= end (e.g. "120-160").`,
      )
    }
    to = Math.min(totalLines, from + MAX_LINE_RANGE_COUNT - 1, end)
  } else {
    throw new Error(
      `Invalid lines range "${spec}". Use "start:count" (e.g. "120:40") or "start-end" (e.g. "120-160"), 1-based.`,
    )
  }

  if (from > totalLines) {
    throw new Error(
      `Line ${from} is past the end of this note (${totalLines} lines total). Use 1..${totalLines}.`,
    )
  }

  const slice = allLines.slice(from - 1, to).join('\n')
  return {
    content: `Lines ${from}-${to} of ${totalLines}:\n\n${slice}`,
    from,
    to,
    totalLines,
  }
}

/**
 * Short metadata hint appended in `search_notes` ONLY for genuinely large notes (>= 6 KB) or notes
 * with a large collapsed `<details>` block so agents know to pass `section` or `mode="outline"`.
 */
export function largeNoteHint(markdown: string, thresholdChars = 6000): string {
  const collapsed = collapseLargeDetails(markdown)
  if (markdown.length < thresholdChars && !collapsed.collapsedBlocks.length) return ''
  const sections = parseMarkdownSections(markdown).filter(
    (s) => s.level >= 2 || s.isDetails || s.isApp,
  )
  const kb = `${Math.round(markdown.length / 1024)} KB`
  const names = sections.slice(0, 6).map((s) => s.title)
  const tail = sections.length > 6 ? `, …, ${sections[sections.length - 1]!.title}` : ''
  const secPart = sections.length ? `, ${sections.length} sections: ${names.join(', ')}${tail}` : ''
  return `[Large note: ${kb}${secPart} — use get_note(id, section="...") or mode="outline"]`
}

/**
 * Finds the nearest Markdown heading (H1..H4) that encloses `offset` in `markdown`, or null.
 * Used both for Contextual Chunking and for Parent-Section expansion in search results.
 */
export function enclosingHeadingAt(markdown: string, offset: number): MarkdownSection | null {
  const sections = parseMarkdownSections(markdown).filter((s) => !s.isDetails && s.level >= 2)
  let best: MarkdownSection | null = null
  for (const s of sections) {
    if (s.start <= offset && offset < s.end) {
      if (!best || s.level >= best.level) best = s
    }
  }
  return best
}
