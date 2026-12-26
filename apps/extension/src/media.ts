import { publicVideo, videoHeader } from '../../../packages/core/src/links/video'
import type { Article, MediaBlock } from './article'
import { FUNCTIONS_URL, SITE_URL } from './config'

const partBytes = 1024 * 1024
const fileLimit = 20 * partBytes
const totalLimit = 40 * partBytes
const maxParts = 96
const accepted = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'video/mp4',
  'video/webm',
  'audio/mpeg',
  'audio/ogg',
  'audio/mp4',
  'audio/wav',
  'audio/webm',
])

interface ClipFile {
  mime: string
  parts: string[]
  size: number
  sha256: string
}

type Kind = MediaBlock['type']
type Upload = (bytes: Uint8Array) => Promise<string | null>

// A page controls its own markup. Never send Fixnote credentials to it, follow
// redirects, contact private hosts, or turn a social click into a general fetch.
function mediaUrl(value: string, page: string, social: boolean) {
  const url = new URL(value)
  const host = url.hostname
  const source = new URL(page)
  const onX = /(^|\.)(x|twitter)\.com$/.test(source.hostname)
  const x = host === 'pbs.twimg.com' || host === 'video.twimg.com'
  if (
    ((social || onX) && !x) ||
    (host === 'video.twimg.com' && publicVideo(value)?.kind !== 'mp4') ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !host.includes('.') ||
    host.endsWith('.') ||
    host.startsWith('[') ||
    /(?:^|\.)(?:localhost|local|internal|home\.arpa|\d+)$/.test(host) ||
    url.origin === new URL(FUNCTIONS_URL).origin ||
    url.origin === new URL(SITE_URL).origin
  )
    return null
  url.hash = ''
  source.hash = ''
  return url.href === source.href && publicVideo(url.href)?.kind !== 'mp4' ? null : url
}

async function download(url: URL, type: Kind, limit: number, budget: { left: number }) {
  if (budget.left <= 0) return null
  const res = await fetch(url.href, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  })
  const mime = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  if (
    res.status !== 200 ||
    !res.body ||
    !mime?.startsWith(`${type}/`) ||
    !accepted.has(mime) ||
    Number(res.headers.get('content-length')) > limit
  ) {
    await res.body?.cancel()
    return null
  }
  // Content-Length is optional and may describe compressed bytes.
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    budget.left -= value.byteLength
    if (size > limit || budget.left < 0) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  if (!size) return null
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  if (type === 'video' && !videoHeader(bytes, mime)) return null
  return { bytes, mime }
}

async function bestDownload(url: URL, type: Kind, limit: number, budget: { left: number }) {
  if (
    type === 'image' &&
    url.hostname === 'pbs.twimg.com' &&
    url.pathname.startsWith('/media/') &&
    url.searchParams.has('name') &&
    url.searchParams.get('name') !== 'orig'
  ) {
    const original = new URL(url)
    original.searchParams.set('name', 'orig')
    const full = await download(original, type, limit, budget).catch(() => null)
    if (full) return full
  }
  return download(url, type, limit, budget).catch(() => null)
}

/** Files stay in the worker. Only sealed chunks and their opaque IDs go through the inbox. */
export async function collectMedia(
  article: Article,
  page: string,
  social: boolean,
  upload: Upload,
) {
  const parts: string[] = []
  const cache = new Map<string, Promise<ClipFile | null>>()
  const until = Date.now() + 90000
  const budget = { left: totalLimit * 2 }
  let remaining = totalLimit
  let slots = maxParts
  let partial = false

  async function save(url: URL, type: Kind): Promise<ClipFile | null> {
    if (Date.now() > until || !remaining || !slots) return null
    const file = await bestDownload(url, type, Math.min(remaining, fileLimit), budget)
    if (!file) return null
    const { bytes, mime } = file
    const count = Math.ceil(bytes.length / partBytes)
    if (bytes.length > remaining || count > slots) return null
    remaining -= bytes.length
    slots -= count
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    const sha256 = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
    const ids: string[] = []
    for (let offset = 0; offset < bytes.length; offset += partBytes) {
      const id = await upload(bytes.subarray(offset, offset + partBytes))
      if (!id) {
        // No incomplete files in the manifest. Unclaimed chunks expire on the server.
        slots = 0
        return null
      }
      ids.push(id)
    }
    parts.push(...ids)
    return { mime, size: bytes.length, sha256, parts: ids }
  }

  function get(value: string, type: Kind) {
    const url = mediaUrl(value, page, social)
    if (!url) return null
    const key = `${type}:${url.href}`
    let task = cache.get(key)
    if (!task) {
      task = save(url, type)
      cache.set(key, task)
    }
    return task
  }

  // Save illustrations before large videos can exhaust the page budget. Keep each
  // result in its original position even when downloads finish out of order.
  const blocks = article.blocks.slice()
  const posters = new Map<number, ClipFile>()
  async function batch(images: boolean) {
    let next = 0
    async function worker() {
      while (next < blocks.length) {
        const i = next++
        const block = blocks[i]
        if (!block || 'runs' in block) continue
        if (images && block.type !== 'image') {
          const poster = block.poster && (await get(block.poster, 'image'))
          if (poster) posters.set(i, poster)
          continue
        }
        if (!images && block.type === 'image') continue
        const video = block.type === 'video' ? publicVideo(block.url) : undefined
        // A player page is never a downloadable file. Limit arbitrary site videos to
        // the page's origin and keep private or temporary CDN URLs out of Markdown.
        const direct = new URL(block.url)
        const localVideo = direct.origin === new URL(page).origin && !direct.search && !direct.hash
        const downloadable =
          block.type !== 'video' || video?.kind === 'mp4' || (!video && localVideo)
        const file = downloadable && (await get(block.url, block.type))
        const thumbnail = posters.get(i)
        if (!file && !video) partial = true
        const url = block.type === 'video' ? (video?.href ?? page) : block.url
        const { poster: _poster, ...rest } = block
        blocks[i] = { ...rest, url, ...(file && { file }), ...(thumbnail && { thumbnail }) }
      }
    }
    await Promise.all([worker(), worker(), worker()])
  }
  await batch(true)
  await batch(false)
  return { article: { ...article, blocks }, parts, partial }
}
