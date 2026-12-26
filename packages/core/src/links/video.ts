/** Public, portable identifiers only. No raw embed HTML, access tokens or arbitrary player URLs. */
export function publicVideo(value: string) {
  if (value.length > 4096 || !value.startsWith('https://')) return
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return
  }
  if (url.port || url.username || url.password) return
  const host = url.hostname.replace(/^www\./, '')
  const path = url.pathname
  if (url.hostname === 'video.twimg.com') {
    const match = path.match(
      /^\/(?:amplify_video|ext_tw_video|tweet_video)\/(?:[\w-]+\/)*[\w-]+\.mp4$/,
    )
    if (!match || (url.search && !/^\?tag=\d{1,5}$/.test(url.search))) return
    const href = url.origin + path + url.search
    return { kind: 'mp4', provider: 'X', href, src: href } as const
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = path.match(/^\/(?:video\/)?(\d{1,16})\/?$/)?.[1]
    if (!id || url.searchParams.has('h')) return
    return {
      kind: 'frame',
      provider: 'Vimeo',
      href: `https://vimeo.com/${id}`,
      src: `https://player.vimeo.com/video/${id}?dnt=1&autoplay=1`,
    } as const
  }
  if (!['youtube.com', 'm.youtube.com', 'youtu.be', 'youtube-nocookie.com'].includes(host)) return
  const id =
    host === 'youtu.be'
      ? path.slice(1)
      : path === '/watch'
        ? url.searchParams.get('v')
        : path.match(/^\/(?:live|shorts|embed)\/([\w-]+)\/?$/)?.[1]
  if (!id || !/^[\w-]{11}$/.test(id)) return
  const start = (url.searchParams.get('start') || url.searchParams.get('t'))?.match(
    /^(\d{1,6})s?$/,
  )?.[1]
  return {
    kind: 'frame',
    provider: 'YouTube',
    href: `https://www.youtube.com/watch?v=${id}${start ? `&t=${start}` : ''}`,
    src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1${start ? `&start=${start}` : ''}`,
  } as const
}

/** Cheap container check before accepting a download. The native decoder still checks codecs. */
export function videoHeader(bytes: Uint8Array, mime: string, fileSize = bytes.length) {
  if (bytes.length < 12) return false
  if (mime === 'video/mp4') {
    const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)
    return size >= 12 && size <= fileSize && String.fromCharCode(...bytes.subarray(4, 8)) === 'ftyp'
  }
  return (
    mime === 'video/webm' &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3 &&
    new TextDecoder().decode(bytes.subarray(4, 128)).includes('webm')
  )
}
