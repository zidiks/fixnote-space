import { publicVideo } from '../../../packages/core/src/links/video'
import type { LinkPayload } from './api'

function posterId(value?: string) {
  return value?.match(
    /^https:\/\/pbs\.twimg\.com\/(?:amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\/([\w-]+)(?:\/|[.?]|$)/,
  )?.[1]
}

/** Runs only on the active X page. Return just public MP4 candidates for the selected posters.
 * Never request a timeline, inspect cookies, intercept network traffic, or expose extension data.
 * This isolated function is serialized by Chrome, and all results are untrusted in the caller. */
function mountedSources(ids: string[]) {
  if (!/^(?:www\.|mobile\.)?(?:x|twitter)\.com$/.test(location.hostname)) return []
  const wanted = new Set(ids)
  const found = new Set<string>()
  function add(value: unknown) {
    if (typeof value !== 'string' || value.length > 1024 || found.size >= 256) return
    const id = value.match(
      /^https:\/\/video\.twimg\.com\/(?:amplify_video|ext_tw_video|tweet_video)\/([\w-]+)(?:\/|\.mp4)/,
    )?.[1]
    if (id && wanted.has(id) && /\.mp4(?:\?tag=\d+)?$/.test(value)) found.add(value)
  }
  for (const entry of performance.getEntriesByType('resource')) add(entry.name)
  for (const el of document.querySelectorAll(
    'video,video source,meta[property="og:video:url"],meta[property="og:video"],link[as="video"]',
  )) {
    add(el.getAttribute('src') ?? el.getAttribute('content') ?? el.getAttribute('href'))
  }
  // With MediaSource the element exposes only a tab-local blob URL. Look for published
  // playback variants on this player's component, using only named media properties.
  let budget = 6000
  const seen = new WeakSet<object>()
  function inspect(value: unknown, depth: number) {
    if (!value || typeof value !== 'object' || depth > 7 || seen.has(value) || --budget < 0) return
    seen.add(value)
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 32)) inspect(item, depth + 1)
      return
    }
    const data = value as Record<string, unknown>
    add(data.url)
    add(data.src)
    for (const name of [
      'media',
      'mediaEntity',
      'media_entity',
      'mediaDetails',
      'video',
      'videoInfo',
      'video_info',
      'videoConfig',
      'video_config',
      'variants',
      'sources',
      'playbackVariants',
      'playback_variants',
      'source',
      'content',
      'props',
      'children',
    ]) {
      inspect(data[name], depth + 1)
    }
  }
  for (const item of document.querySelectorAll('video, img[src*="_video_thumb/"]')) {
    const poster = item.getAttribute('poster') || item.getAttribute('src') || ''
    const id = poster.match(/_video_thumb\/([\w-]+)(?:\/|[.?]|$)/)?.[1]
    if (!id || !wanted.has(id)) continue
    let node: Element | null = item
    for (let i = 0; node && i < 10; i++, node = node.parentElement) {
      const key = Object.keys(node).find((k) => k.startsWith('__reactProps$'))
      if (!key) continue
      inspect(Reflect.get(node, key), 0)
      const fiberKey = Object.keys(node).find((k) => k.startsWith('__reactFiber$'))
      let fiber = fiberKey && Reflect.get(node, fiberKey)
      for (let j = 0; fiber && j < 12; j++, fiber = fiber.return) inspect(fiber.memoizedProps, 0)
      if (node.matches('article,figure')) break
    }
  }
  return [...found]
}

export function matchXVideos(link: LinkPayload, sources: unknown) {
  if (!Array.isArray(sources)) return
  const best = new Map<string, { url: string; score: number }>()
  for (const raw of sources.slice(0, 256)) {
    if (typeof raw !== 'string') continue
    const video = publicVideo(raw)
    if (video?.kind !== 'mp4') continue
    const id = video.href.match(
      /\/(?:amplify_video|ext_tw_video|tweet_video)\/([\w-]+)(?:\/|\.mp4)/,
    )?.[1]
    if (!id) continue
    // Prefer a legible 720p variant to keep more of a course available offline.
    const dims = video.href.match(/\/(\d{2,5})x(\d{2,5})\//)
    const score = dims ? Math.abs(Math.min(Number(dims[1]), Number(dims[2])) - 720) : 10000
    if (score < (best.get(id)?.score ?? Infinity)) best.set(id, { url: video.href, score })
  }
  for (const block of link.article?.blocks ?? []) {
    if (block.type !== 'video' || publicVideo(block.url)) continue
    const id = posterId(block.poster)
    const source = id && best.get(id)
    if (source) block.url = source.url
  }
}

/** Enrich only when saving a note. Nothing from a signed-in session is sent to another provider. */
export async function resolveXVideos(link: LinkPayload, tabId?: number) {
  if (
    !tabId ||
    link.clip !== 'note' ||
    !link.article ||
    !/^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\//.test(link.url)
  )
    return
  const ids = link.article.blocks.flatMap((b) => {
    const id = b.type === 'video' && !publicVideo(b.url) && posterId(b.poster)
    return id ? [id] : []
  })
  if (!ids.length) return
  try {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: mountedSources,
      args: [ids],
    })
    matchXVideos(link, frame?.result)
  } catch {
    // Unsupported browser, background bookmark without activeTab, or navigation.
    // Keep the poster and link to the original post.
  }
}
