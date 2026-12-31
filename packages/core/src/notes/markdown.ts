/** Plain-text helpers over note Markdown. Pure functions; no Markdown parser dependency. */
import { summarizeAppBlocks } from '../apps'
import { redactProtectedReferences } from '../privacy/reference'
import { parseSkill } from '../skills'

const FENCE = /^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm
const HR_LINE = /^([-*_]\s*){3,}$/

function stripFences(markdown: string): string {
  return markdown.includes('```') || markdown.includes('~~~')
    ? markdown.replace(FENCE, '')
    : markdown
}

function stripInline(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1') // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links
    .replace(/<(https?:\/\/[^\s<>]+)>/g, '$1') // <https://…> links
    .replace(/\[\[([^\]]+)\]\]/g, '$1') // wiki links
    .replace(/\s*🔁\s*[\w:,@-]+\s*$/u, '') // a repeating task's rule
    .replace(/(\*\*|__|~~|==)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, '$1$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!>~=|/:])/g, '$1')
}

const TABLE_ROW = /^\s*\|(.*)\|\s*$/
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

const cells = (row: string) =>
  row
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())
    .filter(Boolean)

/**
 * For card previews: each table becomes one line, "▦ " and its header, so a table does not fill
 * the card with numbers.
 */
function tablesAsHeaders(markdown: string): string {
  if (!markdown.includes('|')) return markdown
  const lines = markdown.split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const row = (lines[i] as string).match(TABLE_ROW)
    if (row && TABLE_RULE.test(lines[i + 1] ?? '')) {
      out.push(`▦ ${cells(row[1] as string).join(' · ')}`)
      i++
      while (i + 1 < lines.length && TABLE_ROW.test(lines[i + 1] as string)) i++
      continue
    }
    out.push(lines[i] as string)
  }
  return out.join('\n')
}

function stripBlock(line: string, tasks: boolean): string {
  // Table rows read as "a · b"; the assistant (`tasks`) keeps the pipes, they show the columns.
  const row = tasks ? null : line.match(TABLE_ROW)
  if (row) return cells(row[1] as string).join(' · ')
  return line
    .replace(/^\s*<\/?details(?:\s+open)?>\s*$/, '') // a folded section (a call's transcript)
    .replace(/^\s*<summary>(.*)<\/summary>\s*$/, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/, '') // headings
    .replace(/^\s*>\s?/, '') // quotes
    .replace(/^\[![\w-]+\][+-]?\s*/, '') // an Obsidian callout's marker (its title stays)
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?/, (_, box?: string) =>
      // list items and tasks; with `tasks`, a task keeps whether it is done
      tasks && box ? (box === ' ' ? '[ ] ' : '[x] ') : '',
    )
    .trim()
}

function plainLines(markdown: string, tasks = false): string[] {
  return stripFences(redactProtectedReferences(markdown))
    .split('\n')
    .filter((l) => !TABLE_RULE.test(l))
    .map((l) => stripInline(stripBlock(l, tasks)))
    .filter((l) => l.length > 0 && !HR_LINE.test(l))
}

/** The whole note as plain text, one line per block: what full-text search indexes. */
export function toPlainText(markdown: string, opts: { tasks?: boolean } = {}): string {
  // Interactive app blocks contribute only their title/description so HTML/JS never pollutes FTS.
  const withoutApps = summarizeAppBlocks(markdown)
  // Code blocks stay searchable: keep their contents, drop only the fences.
  const unfenced =
    withoutApps.includes('```') || withoutApps.includes('~~~')
      ? withoutApps.replace(FENCE, (block) => block.split('\n').slice(1, -1).join('\n'))
      : withoutApps
  return plainLines(unfenced, opts.tasks).join('\n')
}

/** First non-empty line as plain text, Bear-style. Empty string when the note is blank. */
export function deriveTitle(markdown: string, max = 120): string {
  const skill = parseSkill(markdown)
  if (skill) {
    return skill.meta.name.length > max
      ? `${skill.meta.name.slice(0, max - 1).trimEnd()}…`
      : skill.meta.name
  }
  const src = stripFences(redactProtectedReferences(markdown))
  const len = src.length
  let pos = 0
  while (pos < len) {
    const nl = src.indexOf('\n', pos)
    const end = nl === -1 ? len : nl
    const raw = src.slice(pos, end)
    pos = nl === -1 ? len : nl + 1
    if (!raw || TABLE_RULE.test(raw)) continue
    const plain = stripInline(stripBlock(raw, false))
    if (plain.length > 0 && !HR_LINE.test(plain)) {
      return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain
    }
  }
  return ''
}

/** Plain text after the title line, whitespace collapsed. */
export function deriveExcerpt(markdown: string, max = 240): string {
  const src = stripFences(
    redactProtectedReferences(tablesAsHeaders(summarizeAppBlocks(markdown, true))),
  )
  const len = src.length
  let pos = 0
  let skippedTitle = false
  let acc = ''
  while (pos < len) {
    const nl = src.indexOf('\n', pos)
    const end = nl === -1 ? len : nl
    const raw = src.slice(pos, end)
    pos = nl === -1 ? len : nl + 1
    if (!raw || TABLE_RULE.test(raw)) continue
    const plain = stripInline(stripBlock(raw, false))
    if (plain.length === 0 || HR_LINE.test(plain)) continue
    if (!skippedTitle) {
      skippedTitle = true
      continue
    }
    const piece = plain.replace(/\s+/g, ' ').trim()
    if (!piece) continue
    acc = acc ? `${acc} ${piece}` : piece
    if (acc.length > max) {
      return `${acc.slice(0, max - 1).trimEnd()}…`
    }
  }
  return acc
}

/** Checkbox progress, or null when the note has no task items. */
export function taskProgress(markdown: string): { done: number; total: number } | null {
  if (!markdown.includes('[')) return null
  const text = stripFences(markdown)
  let done = 0
  let total = 0
  for (const m of text.matchAll(/^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/gm)) {
    total++
    if (m[1] !== ' ') done++
  }
  return total ? { done, total } : null
}
