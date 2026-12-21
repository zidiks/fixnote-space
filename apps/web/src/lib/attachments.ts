import { type Attachments, attachmentUrl, MAX_ATTACHMENT_BYTES } from '@fixnote/core'
import { i18n } from '@fixnote/i18n'
import { toast } from 'sonner'
import { attachmentSource } from './account/account'
import { prepareImage } from './images'
import { readImagesSoon } from './ocr'
import { platform } from './platform'

export interface AttachmentFile {
  url: string
  mime: string
}

interface UrlEntry {
  task: Promise<AttachmentFile | null>
  resolved: AttachmentFile | null
  bytes: number
  refs: number
}

const MAX_IDLE_ENTRIES = 48
const MAX_IDLE_BYTES = 40 * 1024 * 1024
const HIDDEN_FLUSH_MS = 15_000

const entries = new Map<string, UrlEntry>()
let hiddenFlushTimer: ReturnType<typeof setTimeout> | undefined

function revokeEntry(id: string, entry: UrlEntry) {
  entries.delete(id)
  if (entry.resolved) {
    URL.revokeObjectURL(entry.resolved.url)
    entry.resolved = null
  } else {
    void entry.task.then((file) => {
      if (file) URL.revokeObjectURL(file.url)
    })
  }
}

function evictIdle(flushAll = false) {
  let idleCount = 0
  let idleBytes = 0
  for (const e of entries.values()) {
    if (e.refs <= 0) {
      idleCount++
      idleBytes += e.bytes
    }
  }
  if (!flushAll && idleCount <= MAX_IDLE_ENTRIES && idleBytes <= MAX_IDLE_BYTES) return
  // Map iteration order is LRU (entries are refreshed on access/release).
  for (const [id, entry] of entries) {
    if (entry.refs > 0) continue
    revokeEntry(id, entry)
    idleCount--
    idleBytes -= entry.bytes
    if (!flushAll && idleCount <= MAX_IDLE_ENTRIES && idleBytes <= MAX_IDLE_BYTES) break
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    clearTimeout(hiddenFlushTimer)
    hiddenFlushTimer = undefined
    if (document.hidden) {
      hiddenFlushTimer = setTimeout(() => evictIdle(true), HIDDEN_FLUSH_MS)
    }
  })
}

function touch(id: string, entry: UrlEntry) {
  entries.delete(id)
  entries.set(id, entry)
}

/**
 * Acquires a ref-counted object URL for an attachment. Pairs with `releaseAttachmentUrl(id)` on
 * unmount so recently viewed images stay instant in an LRU while unused blobs are revoked and freed.
 */
export function acquireAttachmentUrl(
  attachments: Attachments,
  id: string,
): Promise<AttachmentFile | null> {
  const known = entries.get(id)
  if (known) {
    known.refs++
    touch(id, known)
    return known.task
  }
  const entry: UrlEntry = {
    task: Promise.resolve(null),
    resolved: null,
    bytes: 0,
    refs: 1,
  }
  entry.task = attachments
    .load(id, attachmentSource())
    .then((blob) => {
      if (!blob) return null
      const file = { url: URL.createObjectURL(blob), mime: blob.type }
      if (entries.get(id) !== entry) {
        URL.revokeObjectURL(file.url)
        return null
      }
      entry.resolved = file
      entry.bytes = blob.size
      return file
    })
    .catch(() => null)
  entries.set(id, entry)
  void entry.task.then((file) => {
    if (!file && entries.get(id) === entry) entries.delete(id)
  })
  return entry.task
}

/** Releases a reference acquired by `acquireAttachmentUrl(id)` and trims the idle LRU if needed. */
export function releaseAttachmentUrl(id: string) {
  const entry = entries.get(id)
  if (!entry) return
  entry.refs = Math.max(0, entry.refs - 1)
  if (entry.refs === 0) {
    touch(id, entry)
    evictIdle(false)
  }
}

/**
 * An object URL for an attachment (untracked caller — subject to bounded LRU eviction).
 * Prefer `acquireAttachmentUrl` + `releaseAttachmentUrl` in mounted views.
 */
export function attachmentObjectUrl(
  attachments: Attachments,
  id: string,
): Promise<AttachmentFile | null> {
  const known = entries.get(id)
  if (known) {
    touch(id, known)
    return known.task
  }
  const task = acquireAttachmentUrl(attachments, id)
  releaseAttachmentUrl(id)
  return task
}

export class ImageTooLargeError extends Error {}

/** Stores a pasted or dropped image on this device; returns the Markdown source for it. */
export async function storeImage(attachments: Attachments, file: Blob): Promise<string> {
  const { blob, mime } = await prepareImage(file)
  if (blob.size > MAX_ATTACHMENT_BYTES) throw new ImageTooLargeError()
  const info = await attachments.add(blob, mime)
  // Shown right away without reading the file back.
  const resolved = { url: URL.createObjectURL(blob), mime }
  entries.set(info.id, {
    task: Promise.resolve(resolved),
    resolved,
    bytes: blob.size,
    refs: 0,
  })
  evictIdle(false)
  readImagesSoon()
  return attachmentUrl(info.id)
}

export class FileTooLargeError extends Error {}

/** Stores a dropped file of any kind; returns the Markdown link to it, named after the file. */
export async function storeFile(attachments: Attachments, file: File): Promise<string> {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new FileTooLargeError(file.name)
  const info = await attachments.add(file, file.type || 'application/octet-stream')
  const name = file.name.replace(/[[\]\\]/g, '\\$&') || 'file'
  readImagesSoon()
  // The size rides along as the link title, so every device shows it without the file.
  return `[${name}](${attachmentUrl(info.id)} "${fileSize(file.size)}")`
}

/** Stores a file and returns its structured metadata for direct editor insertion. */
export async function storeFileCard(
  attachments: Attachments,
  file: File,
): Promise<{ id: string; name: string; size: string; mime: string }> {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new FileTooLargeError(file.name)
  const mime = file.type || 'application/octet-stream'
  const info = await attachments.add(file, mime)
  readImagesSoon()
  return {
    id: info.id,
    name: file.name || 'file',
    size: fileSize(file.size),
    mime,
  }
}

/** "340 KB", "1.2 MB" in the UI language. */
export function fileSize(bytes: number): string {
  const [value, unit] =
    bytes >= 1024 * 1024
      ? [bytes / 1024 / 1024, 'megabyte']
      : bytes >= 1024
        ? [bytes / 1024, 'kilobyte']
        : [bytes, 'byte']
  return new Intl.NumberFormat(i18n.resolvedLanguage, {
    style: 'unit',
    unit,
    unitDisplay: 'short',
    maximumFractionDigits: value < 10 ? 1 : 0,
  }).format(value)
}

/** Saves an attached file where the user chooses (a download on the web). */
export async function saveAttachment(attachments: Attachments, id: string, name: string) {
  try {
    const blob = await attachments.load(id, attachmentSource())
    if (!blob) {
      toast.error(i18n.t('drop.fileMissing'))
      return
    }
    await platform.saveFile(name, new Uint8Array(await blob.arrayBuffer()), blob.type)
  } catch (err) {
    toast.error(i18n.t('drop.fileMissing'), {
      description: err instanceof Error ? err.message : String(err),
    })
  }
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

/** Builds Fixnote clipboard HTML for an attached image so pasting back reuses `attachment:<id>`. */
export function attachmentImageClipboardHtml(id: string, alt = ''): string {
  const src = escapeAttr(attachmentUrl(id))
  const safeAlt = escapeAttr(alt)
  return `<img data-attachment-src="${src}" alt="${safeAlt}">`
}

/** Converts any browser-decodable image Blob to PNG (required by OS ClipboardItem). */
async function blobToPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob
  const canvas = document.createElement('canvas')
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob)
    try {
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('No 2d context')
      ctx.drawImage(bitmap, 0, 0)
    } finally {
      bitmap.close()
    }
  } else {
    const url = URL.createObjectURL(blob)
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image()
        el.onload = () => resolve(el)
        el.onerror = () => reject(new Error('Image decode failed'))
        el.src = url
      })
      canvas.width = img.naturalWidth || img.width
      canvas.height = img.naturalHeight || img.height
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('No 2d context')
      ctx.drawImage(img, 0, 0)
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!png) throw new Error('PNG encoding failed')
  return png
}

/**
 * Copies an image blob to the OS clipboard as PNG (for external apps) and optionally Fixnote HTML
 * (for lossless in-app paste). Uses a Promise inside ClipboardItem when supported so WebKit/WKWebView
 * preserves user-gesture activation across async decoding.
 */
export async function copyImageBlobToClipboard(blob: Blob, html?: string): Promise<boolean> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return false
  const pngTask = blobToPng(blob)
  if (html) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'image/png': pngTask,
          'text/html': new Blob([html], { type: 'text/html' }),
        }),
      ])
      return true
    } catch {
      // Some platforms reject combining image/png + text/html in one ClipboardItem; fall back to PNG only.
    }
  }
  try {
    const png = await pngTask
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    return true
  } catch {
    return false
  }
}

/** Copies an attached image (`attachment:<id>`) to the OS clipboard. */
export async function copyAttachmentImageToClipboard(
  attachments: Attachments,
  id: string,
  alt = '',
): Promise<boolean> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return false
  const pngTask = (async () => {
    const blob = await attachments.load(id, attachmentSource())
    if (!blob) throw new Error('Attachment missing')
    return blobToPng(blob)
  })()
  const html = attachmentImageClipboardHtml(id, alt)
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'image/png': pngTask,
        'text/html': new Blob([html], { type: 'text/html' }),
      }),
    ])
    return true
  } catch {
    try {
      const png = await pngTask
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      return true
    } catch {
      return false
    }
  }
}

/** Reads any image files currently on the OS clipboard via the Async Clipboard API. */
export async function readClipboardImages(): Promise<File[]> {
  if (!navigator.clipboard?.read) return []
  try {
    const items = await navigator.clipboard.read()
    const out: File[] = []
    for (const item of items) {
      const type = item.types.find((t) => t.startsWith('image/'))
      if (!type) continue
      const blob = await item.getType(type)
      const ext = type.split('/')[1]?.replace('+xml', '') || 'png'
      out.push(new File([blob], `pasted.${ext}`, { type }))
    }
    return out
  } catch {
    return []
  }
}

const DATA_IMG_SRC = /<img\b[^>]*\bsrc=["'](data:image\/([a-z0-9.+-]+);base64,([^"']+))["']/gi

/** Extracts base64 `data:image/*` images from pasted HTML when `clipboardData.files` is empty. */
export function dataUrlImagesFromHtml(html: string): File[] {
  const out: File[] = []
  let index = 0
  for (const match of html.matchAll(DATA_IMG_SRC)) {
    const subtype = (match[2] ?? 'png').toLowerCase()
    const b64 = match[3]
    if (!b64) continue
    try {
      const binary = atob(b64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      const mime = `image/${subtype}`
      const ext = subtype.replace('+xml', '') || 'png'
      out.push(new File([bytes], `pasted-${++index}.${ext}`, { type: mime }))
    } catch {
      // Ignore malformed data URIs.
    }
  }
  return out
}
