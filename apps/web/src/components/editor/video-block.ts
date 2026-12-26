import { attachmentIdFromUrl, MAX_ATTACHMENT_BYTES, publicVideo, videoHeader } from '@fixnote/core'
import { i18n } from '@fixnote/i18n'
import { Node } from '@tiptap/core'

export interface VideoOptions {
  resolveImage?: (id: string) => Promise<{ url: string; mime: string } | null>
  releaseImage?: (id: string) => void
  loadVideo?: (id: string) => Promise<Blob | null>
  allowOnline?: () => boolean
  openLink?: (url: string) => void
  downloadAttachment?: (file: { id: string; name: string }) => void
}

export function videoLink(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096 || !value.startsWith('https://')) return ''
  try {
    const url = new URL(value)
    if (
      url.port ||
      url.username ||
      url.password ||
      !url.hostname.includes('.') ||
      /(?:^|\.)(?:localhost|local|internal|home\.arpa|\d+)$/.test(url.hostname) ||
      url.hostname.endsWith('.')
    )
      return ''
    return publicVideo(url.href)?.href ?? url.href
  } catch {
    return ''
  }
}

export function posterMarkdown(id: unknown) {
  return typeof id === 'string' && /^[\w-]{1,64}$/.test(id) ? `![](attachment:${id}) ` : ''
}

let active: (() => void) | undefined
export function stopVideo() {
  active?.()
}

/** The idle card contains no remote elements, including poster, favicon or preview links. */
export function videoView(
  opts: VideoOptions,
  source: { id?: string; name?: string; href?: string; poster?: string },
) {
  const { id, name } = source
  const href = videoLink(source.href)
  const remote = publicVideo(href)
  const provider = remote?.provider ?? (href ? new URL(href).hostname : '')
  const poster = source.poster && attachmentIdFromUrl(`attachment:${source.poster}`)
  const dom = document.createElement('div')
  dom.className = 'fixnote-video'
  dom.contentEditable = 'false'
  if (id) {
    dom.dataset.attachmentFile = ''
    dom.dataset.attachmentId = id
  }
  const cover = document.createElement('button')
  cover.type = 'button'
  cover.className = 'fixnote-video-cover'
  const play = document.createElement('span')
  play.className = 'fixnote-video-icon'
  play.ariaHidden = 'true'
  play.textContent = id || remote ? '▶' : '↗'
  const label = document.createElement('span')
  label.textContent = id
    ? i18n.t('note.videoPlay')
    : remote
      ? i18n.t('note.videoOnline', { provider })
      : href
        ? i18n.t('note.videoOpen', { provider })
        : i18n.t('note.videoFailed')
  cover.append(play, label)
  if (name) cover.title = name
  const stage = document.createElement('div')
  stage.className = 'fixnote-video-stage'
  const bar = document.createElement('div')
  bar.className = 'fixnote-video-bar'
  const status = document.createElement('span')
  status.setAttribute('role', 'status')
  bar.append(status)
  function action(title: string, run: () => void) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = title
    button.addEventListener('click', run)
    bar.append(button)
    return button
  }
  function online() {
    if (opts.allowOnline?.() !== false) return true
    status.textContent = i18n.t('note.videoOffline')
    return false
  }
  function open() {
    if (!href || !online()) return
    if (opts.openLink) opts.openLink(href)
    else window.open(href, '_blank', 'noopener,noreferrer')
  }
  if (remote) action(i18n.t('note.videoOpen', { provider }), open)
  if (id && name && opts.downloadAttachment)
    action(i18n.t('viewer.download'), () => opts.downloadAttachment?.({ id, name }))
  const close = action(i18n.t('note.videoClose'), () => {
    reset()
    cover.focus()
  })
  close.hidden = true
  dom.append(cover, stage, bar)
  let destroyed = false
  let sequence = 0
  let objectUrl: string | undefined
  if (poster && opts.resolveImage) {
    void opts
      .resolveImage(poster)
      .then((file) => {
        if (
          destroyed ||
          !file?.url.startsWith('blob:') ||
          !/^image\/(?:png|jpeg|gif|webp|avif)$/.test(file.mime)
        )
          return
        const img = document.createElement('img')
        img.alt = ''
        // The cover is hidden until onload. Lazy loading a hidden image can stall forever.
        img.decoding = 'async'
        img.onload = () => cover.classList.add('has-poster')
        img.onerror = () => img.remove()
        img.src = file.url
        cover.prepend(img)
      })
      .catch(() => {})
  }
  function reset() {
    sequence++
    if (active === reset) active = undefined
    const video = stage.querySelector('video')
    if (video) {
      video.onerror = null
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
    stage.replaceChildren()
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    objectUrl = undefined
    cover.hidden = false
    cover.disabled = false
    close.hidden = true
    status.textContent = ''
  }
  async function start() {
    if (!id && !remote) return open()
    if (!id && !online()) return
    stopVideo()
    active = reset
    const key = ++sequence
    const failed = () => {
      if (destroyed || sequence !== key) return
      reset()
      status.textContent = i18n.t('note.videoFailed')
    }
    close.hidden = false
    cover.disabled = true
    if (remote?.kind === 'frame') {
      const frame = document.createElement('iframe')
      frame.title = remote.provider
      frame.sandbox.add('allow-scripts', 'allow-same-origin', 'allow-presentation')
      frame.allow = 'autoplay; fullscreen; picture-in-picture'
      frame.allowFullscreen = true
      // YouTube requires an embedding client identity. Never send the note path or fragment.
      frame.referrerPolicy = remote.provider === 'YouTube' ? 'origin' : 'no-referrer'
      frame.src = remote.src
      cover.hidden = true
      stage.append(frame)
      return
    }
    const video = document.createElement('video')
    video.controls = true
    video.playsInline = true
    video.onerror = failed
    if (id) {
      status.textContent = i18n.t('common.loading')
      try {
        const blob = await opts.loadVideo?.(id)
        if (destroyed || sequence !== key) return
        if (!blob || blob.size > MAX_ATTACHMENT_BYTES) return failed()
        const bytes = new Uint8Array(await blob.slice(0, 128).arrayBuffer())
        if (destroyed || sequence !== key) return
        if (!videoHeader(bytes, blob.type, blob.size)) return failed()
        objectUrl = URL.createObjectURL(blob)
        video.src = objectUrl
      } catch {
        return failed()
      }
    } else if (remote?.kind === 'mp4') {
      video.crossOrigin = 'anonymous'
      video.src = remote.src
    } else return failed()
    status.textContent = ''
    cover.hidden = true
    stage.append(video)
    // Browser autoplay rules can require a second tap on the native controls.
    void video.play().catch((error) => {
      if (error?.name === 'NotSupportedError') failed()
    })
  }
  cover.addEventListener('click', () => void start())
  return {
    dom,
    stopEvent: (e: Event) => e.type !== 'dragstart' && e.type !== 'contextmenu',
    ignoreMutation: () => true,
    destroy: () => {
      destroyed = true
      reset()
      if (poster && opts.resolveImage) opts.releaseImage?.(poster)
    },
  }
}

/** Store a standard Markdown link with an optional local image on the same line.
 * Older clients can still show the link. Attributes are revalidated on every render. */
export const ClipVideo = Node.create<VideoOptions>({
  name: 'clipVideo',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      href: { default: '', parseHTML: (el) => videoLink(el.getAttribute('data-video-href')) },
      poster: { default: '', parseHTML: (el) => el.getAttribute('data-video-poster') ?? '' },
    }
  },
  parseHTML() {
    return [{ tag: 'div[data-video-href]' }]
  },
  renderHTML({ node }) {
    return [
      'div',
      {
        'data-video-href': videoLink(node.attrs.href),
        'data-video-poster': String(node.attrs.poster ?? ''),
      },
      'Video',
    ]
  },
  renderMarkdown(node) {
    const url = videoLink(node.attrs?.href).replaceAll('(', '%28').replaceAll(')', '%29')
    return url ? `${posterMarkdown(node.attrs?.poster)}[Video](${url} "fixnote-video")` : ''
  },
  addNodeView() {
    return ({ node }) =>
      videoView(this.options, { href: node.attrs.href, poster: node.attrs.poster })
  },
})
