import { summarizeAppBlocks } from '../apps'
import { toPlainText } from '../notes/markdown'

export interface Chunk {
  ord: number
  /** Plain text of the passage: quoted back to the user and model. */
  text: string
  /** Nearest enclosing Markdown heading (H2..H4), when present. */
  heading?: string
}

export interface ChunkContext {
  title?: string
  folder?: string
}

/**
 * Bump when passages or embedding context change, so every device embeds its notes again.
 * 2: tasks keep `[ ]` / `[x]`.
 * 3: heading-aware chunking + zero-cost Contextual Retrieval prefix (`Folder / Title > Heading`)
 *    baked into passage embeddings.
 */
export const CHUNKS_VERSION = 3

const TARGET = 800
const HARD_MAX = 1200
/** A passage this short (a heading, a one-liner) joins the next block rather than standing alone. */
const MIN_ALONE = 200

const HEADING_RE = /^(#{1,4})\s+(.+?)\s*#*$/

function splitLong(text: string): string[] {
  if (text.length <= HARD_MAX) return [text]
  const sentences = text.match(/[^.!?…\n]+[.!?…]*\s*/gu) ?? [text]
  const out: string[] = []
  let cur = ''
  for (const s of sentences) {
    if (cur && cur.length + s.length > TARGET) {
      out.push(cur.trim())
      cur = ''
    }
    // A single run-on "sentence" longer than the limit is cut hard.
    for (let i = 0; i < s.length; i += HARD_MAX) cur += s.slice(i, i + HARD_MAX)
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/**
 * Zero-cost Contextual Retrieval prefix added ONLY when generating embeddings (never mutates note
 * content), so every mid-note passage carries its folder, note title, and parent section heading
 * into the vector space.
 */
export function formatChunkForEmbedding(chunk: Chunk, ctx?: ChunkContext): string {
  const parts: string[] = []
  const folder = ctx?.folder?.trim()
  const title = ctx?.title?.trim()
  const heading = chunk.heading?.trim()
  if (folder) parts.push(folder)
  if (title) parts.push(title)
  const docPrefix = parts.join(' / ')
  const header =
    docPrefix && heading && heading.toLowerCase() !== title?.toLowerCase()
      ? `${docPrefix} > ${heading}`
      : docPrefix || heading || ''
  if (!header) return chunk.text
  return `[${header}]\n${chunk.text}`
}

/**
 * Passages of roughly one screen: consecutive blocks (paragraphs, lists, headings) are packed
 * together until ~800 characters, keeping track of the active Markdown heading so later chunks
 * inside a long section never lose their structural context.
 */
export function chunkNote(markdown: string): Chunk[] {
  // Collapse interactive HTML app blocks before paragraph splitting so blank lines inside HTML/JS
  // never leak raw source code into semantic embeddings.
  const rawBlocks = summarizeAppBlocks(markdown).split(/\n\s*\n/)
  const pieces: Array<{ text: string; heading?: string; isHeading: boolean }> = []
  let activeHeading: string | undefined

  for (const raw of rawBlocks) {
    const trimmed = raw.trim()
    if (!trimmed) continue

    // Check if the block starts with a Markdown heading (H2..H4 sets section context).
    const firstLine = trimmed.split('\n')[0]?.trim() ?? ''
    const hm = HEADING_RE.exec(firstLine)
    let isHeading = false
    if (hm?.[1] && hm[2]) {
      const level = hm[1].length
      const clean = toPlainText(hm[2]).trim()
      if (level >= 2 && clean) activeHeading = clean
      isHeading = trimmed.indexOf('\n') < 0
    } else if (
      /^<summary\b[^>]*>/i.test(firstLine) ||
      /<summary\b[^>]*>([^<]+)<\/summary>/i.test(trimmed)
    ) {
      const sm = /<summary\b[^>]*>([^<]+)<\/summary>/i.exec(trimmed)
      if (sm?.[1]?.trim()) activeHeading = sm[1].trim()
    }

    const plain = toPlainText(raw, { tasks: true }).trim()
    if (!plain) continue
    for (const part of splitLong(plain)) {
      pieces.push({ text: part, heading: activeHeading, isHeading })
    }
  }

  const chunks: Chunk[] = []
  let cur = ''
  let curHeading: string | undefined

  const flush = () => {
    if (!cur) return
    const text =
      curHeading && !cur.toLowerCase().startsWith(curHeading.toLowerCase())
        ? `${curHeading}\n${cur}`
        : cur
    chunks.push({
      ord: chunks.length,
      text,
      ...(curHeading ? { heading: curHeading } : {}),
    })
    cur = ''
    curHeading = undefined
  }

  for (const piece of pieces) {
    // Start a fresh chunk on a new section heading when we already accumulated enough content.
    if (piece.isHeading && cur && cur.length >= MIN_ALONE) {
      flush()
    }
    const size = cur.length + piece.text.length + 1
    if (cur && size > TARGET && (cur.length >= MIN_ALONE || size > HARD_MAX)) {
      flush()
    }
    if (!cur) curHeading = piece.heading
    else if (!curHeading && piece.heading) curHeading = piece.heading
    cur = cur ? `${cur}\n${piece.text}` : piece.text
  }
  flush()

  return chunks
}

/** Short, stable fingerprint (cyrb53) to notice changed content without keeping a copy. */
export function contentHash(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}
