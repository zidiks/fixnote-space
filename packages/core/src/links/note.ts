import type { ClipArticle } from '../capture/article'
import type { SqlDriver } from '../platform'
import { articleMarkdown, clipText } from './article'
import { standaloneUrl } from './preview'

/**
 * A saved link is an ordinary note, so search, the assistant, MCP, sync and sharing take it as
 * any other. Its shape:
 *
 *   # Page title
 *
 *   https://example.com/page          ← alone on its line: the editor shows the page's card
 *
 *   > the part of the page that was selected, if any
 *
 *   The page's description.
 *
 *   <details>
 *   <summary>Page text</summary>      ← what the page said when it was saved: searchable, and
 *                                       still there when the page is gone
 *   </details>
 *
 * A note is a link when the line after its title (or its first line) is a URL on its own. That is
 * derived from the text on every device, so no other column, sync field or migration is needed,
 * and older app versions see a normal note.
 */
export interface LinkInput {
  url: string
  title?: string | undefined
  description?: string | undefined
  /** Site name. */
  site?: string | undefined
  /** The page's readable text (from the browser extension). */
  text?: string | undefined
  /** What the person had selected on the page. */
  selection?: string | undefined
  /** A validated Web Clipper document, including the files available on this device. */
  article?: ClipArticle
}

/** Longest page text kept in a note. */
export const LINK_TEXT_MAX = 60_000

/** Query parameters that only say where a click came from. */
const TRACKING =
  /^(utm_\w+|fbclid|gclid|dclid|gbraid|wbraid|yclid|ysclid|msclkid|mc_cid|mc_eid|igshid|igsh|si|ref_src|ref_url|_hsenc|_hsmi|spm|share_id|from_source|cmpid|s_cid)$/i

/**
 * One form per page, for spotting a link saved twice: https, no `www.`, no fragment, no
 * tracking parameters, the others sorted, no trailing slash. Not for display.
 */
export function normalizeUrl(url: string): string {
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    return url.trim()
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return url.trim()
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '')
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING.test(k))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : ''
  const path = u.pathname.replace(/\/+$/, '')
  const port = u.port && u.port !== '80' && u.port !== '443' ? `:${u.port}` : ''
  return `https://${host}${port}${path}${query}`
}

/** The address as saved: the same page without the tracking parameters (`utm_*`, `fbclid`…). */
export function cleanUrl(url: string): string {
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    return url.trim()
  }
  const drop = [...u.searchParams.keys()].filter((k) => TRACKING.test(k))
  if (!drop.length) return url.trim()
  for (const k of drop) u.searchParams.delete(k)
  return u.href
}

/** The host for display and learning: `youtube.com`. */
export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^(www|m|mobile)\./, '')
  } catch {
    return ''
  }
}

const oneLine = (s: string | undefined, max: number) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

/** Characters that would turn the title or a quote into something else in Markdown. */
const escapeInline = (s: string) => s.replace(/([\\`*_[\]<>])/g, '\\$1')

/** Plain text kept as text inside the folded block (no headings, lists or HTML from the page). */
function textBlock(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .split('\n')
    .map((l) => (l ? escapeInline(l).replace(/^([#>+-]|\d+[.)])/, '\\$1') : l))
    .join('\n')
}

function quoteMarkdown(selection: string) {
  return textBlock(selection.trim().slice(0, 4000))
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n')
}

/** A regular, editable note with a labelled source. Only bookmarks use a standalone URL. */
export function clipMarkdown(link: LinkInput): string {
  const host = linkHost(link.url)
  const title = oneLine(link.title, 200) || host
  const url = cleanUrl(link.url).replace(/[()<>\s]/g, (c) =>
    encodeURIComponent(c).replace('(', '%28').replace(')', '%29'),
  )
  const parts = [
    `# ${link.article ? clipText(title) : escapeInline(title)}`,
    `[${escapeInline(host)}](${url})`,
  ]
  if (link.selection?.trim()) parts.push(quoteMarkdown(link.selection))
  else if (link.article) parts.push(articleMarkdown(link.article, title))
  else {
    const description = oneLine(link.description, 600)
    if (description && description !== title) parts.push(escapeInline(description))
    if (link.text?.trim()) parts.push(textBlock(link.text.slice(0, LINK_TEXT_MAX)))
  }
  return `${parts.join('\n\n')}\n`
}

/** The note for a saved link (see the shape above). `pageText`: the folded block's label. */
export function linkMarkdown(link: LinkInput, labels: { pageText: string }): string {
  const url = cleanUrl(link.url)
  const title = oneLine(link.title, 200) || linkHost(url) || url
  const parts = [`# ${escapeInline(title)}`, url]
  const selection = link.selection?.trim()
  if (selection) parts.push(quoteMarkdown(selection))
  const description = oneLine(link.description, 600)
  if (description && description !== title) parts.push(escapeInline(description))
  const text = link.text?.trim()
  if (text) {
    const body = textBlock(text.length > LINK_TEXT_MAX ? `${text.slice(0, LINK_TEXT_MAX)}…` : text)
    if (body)
      parts.push(`<details>\n<summary>${labels.pageText}</summary>\n\n${body}\n\n</details>`)
  }
  return `${parts.join('\n\n')}\n`
}

/** The address of a link note, or null for any other note. */
export function linkUrlOf(markdown: string): string | null {
  const len = markdown.length
  let pos = 0
  let first: string | null = null
  while (pos < len) {
    const nl = markdown.indexOf('\n', pos)
    const end = nl === -1 ? len : nl
    const raw = markdown.slice(pos, end)
    pos = nl === -1 ? len : nl + 1
    if (first === null) {
      const trimmed = raw.trimStart()
      if (!trimmed) continue
      const direct = standaloneUrl(trimmed)
      if (direct) return direct
      if (!/^#{1,6}\s/.test(trimmed)) return null
      first = trimmed
      continue
    }
    if (raw.trim()) return standaloneUrl(raw)
  }
  return null
}

/**
 * The human-written note / description inside a link note, excluding its `# Title`, its standalone
 * URL line, and any folded `<details>…</details>` page text. Returns empty string when none exists.
 */
export function linkDescriptionOf(markdown: string): string {
  const withoutDetails = markdown.replace(/<details\b[^>]*>[\s\S]*?<\/details>/gi, '').trim()
  if (!withoutDetails) return ''
  const lines = withoutDetails.split(/\r?\n/)
  let idx = 0
  // Skip leading blank lines.
  while (idx < lines.length && !lines[idx]?.trim()) idx++
  const first = lines[idx] ?? ''
  if (standaloneUrl(first)) {
    idx++
  } else if (/^#{1,6}\s/.test(first)) {
    idx++
    while (idx < lines.length && !lines[idx]?.trim()) idx++
    if (idx < lines.length && standaloneUrl(lines[idx] ?? '')) idx++
  }
  const rest = lines
    .slice(idx)
    .map((l) =>
      l
        .trim()
        .replace(/^>\s?/, '')
        .replace(/\\([\\`*_[\]<>#+-])/g, '$1'),
    )
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return rest.length > 240 ? `${rest.slice(0, 239).trimEnd()}…` : rest
}

/** Whether a link note already carries a folded `<details>…</details>` page text block. */
export function hasLinkPageText(markdown: string): boolean {
  return /<details\b[^>]*>[\s\S]*?<\/details>/i.test(markdown)
}

/**
 * Rewrites a link note's title, URL, and description while preserving, replacing, or dropping its
 * trailing `<details>…</details>` saved page text block.
 */
export function updateLinkMarkdown(
  existing: string,
  patch: {
    title: string
    url: string
    description: string
    /** Replacement page text to fold into `<details>`; omitted preserves existing `<details>` unless `dropDetails` is true. */
    pageText?: string | undefined
    /** Label for `<summary>` when writing a new `pageText` block. */
    pageTextLabel?: string | undefined
    /** Drop existing `<details>` (e.g. when the URL changed before new page text arrives). */
    dropDetails?: boolean | undefined
  },
): string {
  const detailsMatch = existing.match(/<details\b[^>]*>[\s\S]*?<\/details>/i)
  const url = cleanUrl(patch.url)
  const title = oneLine(patch.title, 200) || linkHost(url) || url
  const parts = [`# ${escapeInline(title)}`, url]
  const desc = oneLine(patch.description, 600)
  if (desc && desc !== title) parts.push(escapeInline(desc))
  const incomingText = patch.pageText?.trim()
  if (incomingText) {
    const body = textBlock(
      incomingText.length > LINK_TEXT_MAX
        ? `${incomingText.slice(0, LINK_TEXT_MAX)}…`
        : incomingText,
    )
    if (body) {
      const label = patch.pageTextLabel?.trim() || 'Page text'
      parts.push(`<details>\n<summary>${label}</summary>\n\n${body}\n\n</details>`)
    }
  } else if (!patch.dropDetails && detailsMatch?.[0]) {
    parts.push(detailsMatch[0].trim())
  }
  return `${parts.join('\n\n')}\n`
}

const urlPrefixSql = (expr: string) =>
  `(${expr} LIKE 'http://%' OR ${expr} LIKE 'https://%' OR ${expr} LIKE '<http://%' OR ${expr} LIKE '<https://%' OR ${expr} LIKE '[http://%' OR ${expr} LIKE '[https://%' OR ${expr} LIKE '[](http://%' OR ${expr} LIKE '[](https://%')`

const SECOND_LINE_SQL = `ltrim(substr(ltrim(n.content), instr(ltrim(n.content), char(10))), char(10) || char(13) || ' ')`

/**
 * The same test in SQL (on `n.content`), for listing links: the first line is a URL, or the line
 * after a heading is (bare, angle-bracketed `<url>`, or Markdown `[url](url)` / `[](url)`).
 */
export const LINK_SQL = `(
  ${urlPrefixSql('ltrim(n.content)')} OR (
    ltrim(n.content) LIKE '#%' AND instr(ltrim(n.content), char(10)) > 0 AND ${urlPrefixSql(SECOND_LINE_SQL)}
  ))`

export interface SavedLink {
  id: string
  folderId: string | null
  linkFolderId: string | null
}

/** Only identical notes are duplicates. Different quotes from one source stay separate. */
export async function findClippedNote(db: SqlDriver, content: string) {
  const [row] = await db.query<{ id: string; folder_id: string | null }>(
    'SELECT id,folder_id FROM notes WHERE deleted_at IS NULL AND content = ? LIMIT 1',
    [content],
  )
  return row ? { id: row.id, folderId: row.folder_id } : null
}

/** A note that already holds this page (same `normalizeUrl`), if any. */
export async function findLinkNote(db: SqlDriver, url: string): Promise<SavedLink | null> {
  const want = normalizeUrl(url)
  const host = linkHost(url)
  if (!host) return null
  const rows = await db.query<{
    id: string
    folder_id: string | null
    link_folder_id: string | null
    head: string
  }>(
    `SELECT n.id, n.folder_id,
            (SELECT lfi.link_folder_id
               FROM link_folder_items lfi
               JOIN link_folders lf ON lf.id = lfi.link_folder_id AND lf.deleted_at IS NULL
              WHERE lfi.note_id = COALESCE(n.shared_id, n.id)) AS link_folder_id,
            substr(n.content, 1, 2000) AS head
       FROM notes n
      WHERE n.deleted_at IS NULL AND ${LINK_SQL} AND instr(lower(substr(n.content, 1, 2000)), ?) > 0
      ORDER BY n.updated_at DESC LIMIT 50`,
    [host],
  )
  for (const r of rows) {
    const found = linkUrlOf(r.head)
    if (found && normalizeUrl(found) === want) {
      return { id: r.id, folderId: r.folder_id, linkFolderId: r.link_folder_id ?? null }
    }
  }
  return null
}
