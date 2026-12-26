import { type Attachments, MAX_ATTACHMENT_BYTES } from '../attachments'
import { type AccountKeys, DecryptionError, openSealedBytes } from '../crypto'
import { videoHeader } from '../links/video'
import type { InboxRemote } from './index'

/** Corresponds to apps/extension/src/article.ts. Only this device can assign attachment ids. */
interface ClipFile {
  mime: string
  size: number
  sha256: string
  parts: string[]
  localId?: string
}

export interface ClipRun {
  text: string
  href?: string
  bold: boolean
  italic: boolean
  strike: boolean
  code: boolean
}

export type ClipBlock =
  | {
      type: 'paragraph' | 'heading' | 'list' | 'quote' | 'code'
      runs: ClipRun[]
      level: number
      ordered: boolean
    }
  | {
      type: 'image' | 'video' | 'audio'
      url: string
      alt: string
      file?: ClipFile
      thumbnail?: ClipFile
    }

export interface ClipArticle {
  author: string
  date: string
  blocks: ClipBlock[]
  truncated: boolean
}

const CHUNK = 1024 * 1024
const MIME = /^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm)|audio\/(mpeg|ogg|mp4|wav|webm))$/
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i

function record(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

const label = (v: unknown, limit: number) =>
  typeof v === 'string' ? v.slice(0, limit).replace(/\s+/g, ' ').trim() : ''

export function clipUrl(v: unknown): string | undefined {
  if (typeof v !== 'string' || v.length > 4096 || !/^https?:\/\//i.test(v)) return
  try {
    const url = new URL(v)
    if (!url.username && !url.password) return url.href
  } catch {}
}

/** Rebuild the document from allowed fields. Media that can't be imported keep their links. */
export function parseArticle(v: unknown): ClipArticle | null {
  if (!record(v) || !Array.isArray(v.blocks) || v.blocks.length > 3000) return null
  const files = new Map<string, ClipFile>()
  const usedParts = new Set<string>()
  let bytes = 0
  function file(value: unknown, type: string): ClipFile | undefined {
    if (!record(value)) return
    const { mime, size, sha256, parts } = value
    if (
      typeof mime !== 'string' ||
      !MIME.test(mime) ||
      !mime.startsWith(`${type}/`) ||
      typeof size !== 'number' ||
      !Number.isInteger(size) ||
      size <= 0 ||
      size > MAX_ATTACHMENT_BYTES ||
      typeof sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(sha256) ||
      !Array.isArray(parts) ||
      parts.length !== Math.ceil(size / CHUNK) ||
      !parts.every((id) => typeof id === 'string' && UUID.test(id)) ||
      new Set(parts).size !== parts.length
    )
      return
    const key = parts.join(',')
    const existing = files.get(key)
    if (existing)
      return existing.sha256 === sha256 && existing.size === size && existing.mime === mime
        ? existing
        : undefined
    if (
      parts.some((id) => usedParts.has(id)) ||
      usedParts.size + parts.length > 96 ||
      bytes + size > 40 * CHUNK
    )
      return
    bytes += size
    for (const id of parts) usedParts.add(id)
    const result = { mime, size, sha256, parts }
    files.set(key, result)
    return result
  }

  const blocks: ClipBlock[] = []
  let media = 0
  let characters = 0
  let runCount = 0
  for (const block of v.blocks) {
    if (!record(block)) return null
    const { type } = block
    if (type === 'image' || type === 'video' || type === 'audio') {
      if (++media > 64) return null
      const url = clipUrl(block.url)
      if (!url) continue
      blocks.push({
        type,
        url,
        alt: label(block.alt, 2048),
        file: file(block.file, type),
        thumbnail: type !== 'image' ? file(block.thumbnail, 'image') : undefined,
      })
      continue
    }
    if (
      (type !== 'paragraph' &&
        type !== 'heading' &&
        type !== 'quote' &&
        type !== 'list' &&
        type !== 'code') ||
      !Array.isArray(block.runs)
    )
      return null
    const runs: ClipRun[] = []
    for (const run of block.runs) {
      if (++runCount > 30000 || !record(run) || typeof run.text !== 'string') return null
      characters += run.text.length
      if (characters > 200_000) return null
      if (run.text)
        runs.push({
          text: run.text,
          href: clipUrl(run.href),
          bold: run.bold === true,
          italic: run.italic === true,
          strike: run.strike === true,
          code: run.code === true,
        })
    }
    const level = typeof block.level === 'number' && Number.isInteger(block.level) ? block.level : 1
    if (runs.length)
      blocks.push({
        type,
        runs,
        level: Math.max(1, Math.min(4, level)),
        ordered: block.ordered === true,
      })
  }
  if (!blocks.length) return null
  return {
    blocks,
    author: label(v.author, 512),
    date: label(v.date, 128),
    truncated: v.truncated === true,
  }
}

async function downloadFile(
  remote: InboxRemote,
  itemId: string,
  keys: AccountKeys,
  file: ClipFile,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!remote.part) return null
  const bytes = new Uint8Array(file.size)
  let offset = 0
  for (const id of file.parts) {
    // Network failures propagate so importInbox leaves this item queued for the next sync.
    const sealed = await remote.part(itemId, id)
    if (!sealed || sealed.length > 1_500_000) return null
    try {
      const part = openSealedBytes(keys, sealed)
      if (part.length !== Math.min(CHUNK, file.size - offset)) return null
      bytes.set(part, offset)
      offset += part.length
    } catch (error) {
      if (error instanceof DecryptionError) return null
      throw error
    }
  }
  if (file.mime.startsWith('video/') && !videoHeader(bytes, file.mime)) return null
  return bytes
}

/** Fetch only sealed inbox data. Never follow URLs supplied by a page from an importing device. */
export async function importArticleMedia(
  article: ClipArticle,
  itemId: string,
  keys: AccountKeys,
  remote: InboxRemote,
  attachments: Attachments,
) {
  // Stage all downloads first so a transient failure leaves no unreferenced local uploads.
  const downloads = new Map<ClipFile, Uint8Array<ArrayBuffer> | null>()
  for (const block of article.blocks) {
    if ('runs' in block) continue
    for (const file of [block.file, block.thumbnail]) {
      if (!file || downloads.has(file)) continue
      downloads.set(file, await downloadFile(remote, itemId, keys, file))
    }
  }
  for (const [file, bytes] of downloads) {
    if (!bytes) continue
    const stored = await attachments.addCaptured(keys, bytes, file.mime, file.sha256)
    if (stored) file.localId = stored.id
  }
}
