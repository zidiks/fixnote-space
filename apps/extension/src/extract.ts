import type { LinkPayload } from './api'
import type { Article, ClipBlock, ClipRun } from './article'

export type Mode = NonNullable<LinkPayload['clip']>
export interface PageCapture {
  url: string
  title: string
  description: string
  site: string
  text: string
  selection: string
  article?: Article
}

export function webUrl(value?: string): value is string {
  if (!value || !/^https?:\/\//i.test(value)) return false
  try {
    const url = new URL(value)
    return !url.username && !url.password
  } catch {
    return false
  }
}

/** Some viewers and store pages expose an address but forbid scripting. */
export async function capture(tab?: chrome.tabs.Tab): Promise<PageCapture | null> {
  if (!tab?.id || !webUrl(tab.url)) return null
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: readPage,
    })
    if (res?.result && webUrl(res.result.url)) return res.result
  } catch {
    // URL-only fallback below.
  }
  return {
    url: tab.url,
    title: (tab.title ?? '').slice(0, 200),
    description: '',
    site: '',
    text: '',
    selection: '',
  }
}

// Keep preview, keyboard, menu and the receiving note's display limits in sync.
export function clipPage(page: PageCapture, clip: Mode = 'note'): LinkPayload {
  const base = { clip, url: page.url, title: page.title.trim().slice(0, 200) }
  if (clip === 'link') return base
  if (page.selection.trim()) return { ...base, selection: page.selection.trim().slice(0, 4000) }
  return {
    ...base,
    site: page.site,
    description: page.description.slice(0, 600),
    text: page.text.slice(0, 60000),
    ...(page.article ? { article: page.article } : {}),
  }
}

/** Injected by scripting.executeScript. Also used directly at the clicked bookmark on X. */
export function readPage(bookmark?: { url: string; item: Element | null }): PageCapture {
  const meta = (...names: string[]) => {
    for (const name of names) {
      const el = document.querySelector<HTMLMetaElement>(
        `meta[property="${name}"], meta[name="${name}"]`,
      )
      const value = el?.content?.trim()
      if (value) return value
    }
    return ''
  }
  const url = bookmark?.url ?? location.href
  const host = location.hostname.replace(/^(www|m|mobile)\./, '')
  const path = new URL(url).pathname
  const page: PageCapture = {
    url,
    title: (meta('og:title', 'twitter:title') || document.title.trim() || host)
      .replace(/\s+/g, ' ')
      .slice(0, 200),
    site: (meta('og:site_name') || host).slice(0, 100),
    selection: bookmark ? '' : (getSelection()?.toString() ?? '').trim().slice(0, 4001),
    text: '',
    description: '',
  }
  // Keep the address the user saw, including SPA routes, video timestamps and anchors.
  if (!document.body || document.contentType === 'application/pdf' || /\.pdf$/i.test(path))
    return page
  const matches = (domain: string) => host === domain || host.endsWith(`.${domain}`)
  if (
    [
      'mail.google.com',
      'outlook.live.com',
      'outlook.office.com',
      'proton.me',
      'web.whatsapp.com',
      'web.telegram.org',
      'discord.com',
      'slack.com',
      'messenger.com',
      'chatgpt.com',
      'claude.ai',
      'docs.google.com',
      'drive.google.com',
      'notion.so',
      'figma.com',
    ].some(matches) ||
    document.querySelector('input[type="password"]:not([hidden])') ||
    /\/(login|checkout|inbox|messages|direct|settings|account)(\/|$)/i.test(path)
  )
    return page

  const one = (selector: string) => document.querySelector<HTMLElement>(selector)
  const article: Article = { blocks: [] }
  const x = matches('x.com') || matches('twitter.com')
  let root: HTMLElement | null = null
  let readingParts: HTMLElement[] | undefined
  let xTitle: HTMLElement | null = null
  let specific = true
  if (matches('youtube.com') || matches('youtu.be')) {
    if (path !== '/watch' && !/^\/(shorts|live)\//.test(path) && host !== 'youtu.be') return page
    page.title = one('ytd-watch-metadata h1')?.innerText.trim().slice(0, 200) || page.title
    root = one('ytd-watch-metadata #description-inline-expander, ytd-watch-metadata #description')
  } else if (x) {
    const id = path.match(/\/(?:status|article)\/(\d+)/)?.[1]
    if (!id) return page
    // The first timestamp belongs to the post. A later one may belong to a quoted post.
    const stamp = 'a[href*="/status/"]:has(time)'
    const post =
      bookmark?.item instanceof HTMLElement
        ? bookmark.item
        : Array.from(document.querySelectorAll('article')).find((a) =>
            a.querySelector<HTMLAnchorElement>(stamp)?.pathname.endsWith(`/status/${id}`),
          )
    const viewSelector = '[data-testid="twitterArticleReadView"]'
    const bodySelector =
      '[data-testid="twitterArticleRichTextView"],[data-testid="longformRichTextComponent"],[data-testid="twitter-article-content"],[itemprop="articleBody"],.public-DraftEditor-content'
    // A standalone article may not be wrapped in a tweet. Never borrow another post's body.
    const view = post
      ? post.querySelector<HTMLElement>(viewSelector)
      : (one(viewSelector) ?? one(bodySelector))
    const owner = view?.closest('article')
    if (!post && !path.includes('/article/') && owner?.querySelector(stamp)) return page
    root = post ?? owner ?? view
    if (!root) return page
    const body = root.querySelector<HTMLElement>(bodySelector)
    const media =
      '[data-testid="tweetPhoto"],[data-testid="videoPlayer"],video,audio,figure img,a[href*="/photo/"] img,img[src*="pbs.twimg.com/media/"],img[src*="pbs.twimg.com/card_img/"]'
    if (body || view) {
      xTitle =
        root.querySelector('[data-testid="twitter-article-title"]') ?? root.querySelector('h1')
      // The cover, body sections and embedded media may be siblings. Walk each once in order.
      const content = `${body ? bodySelector : viewSelector},${media},${viewSelector} img,[data-testid="article-cover-image"] img`
      readingParts =
        root.matches(content) || root.matches(bodySelector)
          ? [root]
          : Array.from(root.querySelectorAll<HTMLElement>(content)).filter(
              (el) =>
                el.closest('article') === root?.closest('article') &&
                !el.parentElement?.closest(content),
            )
    } else {
      // Read only the text and cards of this post, never its toolbar, counters or neighbours.
      const content = `[data-testid="tweetText"],[data-testid="card.wrapper"],a[href*="/i/article/"],${media}`
      readingParts = Array.from(root.querySelectorAll<HTMLElement>(content)).filter(
        (el) => el.closest('article') === root && !el.parentElement?.closest(content),
      )
      if (root.querySelector('[data-testid="tweet-text-show-more-link"],a[href*="/i/article/"]'))
        article.truncated = true
    }
  } else if (matches('reddit.com')) {
    if (!path.includes('/comments/')) return page
    root = one(
      'shreddit-post [slot="text-body"], .thing.link .usertext-body, [data-testid="post-container"]',
    )
  } else if (
    matches('instagram.com') ||
    matches('tiktok.com') ||
    matches('threads.net') ||
    matches('threads.com') ||
    matches('linkedin.com') ||
    matches('facebook.com') ||
    matches('vk.com') ||
    matches('bsky.app') ||
    matches('pinterest.com') ||
    matches('t.me')
  ) {
    if (!/\/(p|reels?|video|post|posts|pin|update|pulse|watch|wall-?\d+_\d+|\d+)(\/|$)/.test(path))
      return page
    // Keep only the post metadata. Feeds and recommendations are unrelated.
  } else if (matches('github.com') || matches('gitlab.com')) {
    root = one(
      '#readme article, .readme-holder, .js-comment-body, [data-testid="issue-body"], article.markdown-body',
    )
  } else if (matches('wikipedia.org')) {
    root = one('#mw-content-text')
  } else if (matches('stackoverflow.com') || matches('stackexchange.com')) {
    root = one('#question .s-prose, #question .post-text')
  } else if (matches('arxiv.org')) {
    root = one('blockquote.abstract')
  } else if (
    matches('vimeo.com') ||
    matches('spotify.com') ||
    matches('soundcloud.com') ||
    matches('twitch.tv') ||
    matches('music.apple.com')
  ) {
    // Avoid playlists, recommendations and comments.
  } else if (meta('og:type').startsWith('product') || one('[itemtype$="/Product"]')) {
    root = one('[itemprop="description"], #productDescription, #feature-bullets')
  } else {
    specific = false
    const articles = Array.from(document.querySelectorAll('article')).filter(
      (a) =>
        !a.parentElement?.closest('article,aside,nav,footer,#comments,.comments,.related-posts'),
    )
    root = one(
      '[itemprop="articleBody"], [itemprop="recipeInstructions"], .entry-content, .post-content, .theme-doc-markdown',
    )
    if (!root && articles.length === 1) root = articles[0] ?? null
    if (!root && articles.length > 1 && !meta('og:type').includes('article')) return page
    root ??= one('main, [role="main"]') ?? document.body
  }

  page.description = bookmark
    ? ''
    : meta('og:description', 'twitter:description', 'description')
        .replace(/\s+/g, ' ')
        .slice(0, 601)
  if (!root) return page

  // Keep the walk in the visible reading surface. Never copy HTML, editors or form values.
  const skip =
    'script,style,noscript,nav,footer,aside,form,input,textarea,select,svg,button,dialog,template,[contenteditable]:not([contenteditable="false"]),[aria-hidden="true"],[hidden],[inert],[role="navigation"],[role="dialog"],[role="banner"],[role="complementary"],#comments,.comments,.related-posts,.advertisement,[data-testid="tweet-text-show-more-link"],[data-testid="UserAvatar-Container"]'
  const readable = (el: HTMLElement) =>
    !el.closest(skip) &&
    el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false
  if (!readable(root)) return page
  if (xTitle && readable(xTitle) && xTitle.innerText.trim())
    page.title = xTitle.innerText.trim().slice(0, 200)

  const container = root.closest('article') ?? root
  // Some publishers put the cover and its caption just before the article body.
  // Read only the lead media, without expanding the walk to the entire header.
  if (!specific && container !== root) {
    const cover = Array.from(
      container.querySelectorAll<HTMLElement>(
        'figure:has(img,video), img.wp-post-image, img[itemprop="image"], .post-thumbnail img',
      ),
    ).find(
      (el) =>
        el.closest('article') === container &&
        !el.contains(root) &&
        !el.closest('.byline, [itemprop="author"], [rel="author"]') &&
        !!(el.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_FOLLOWING) &&
        readable(el),
    )
    if (cover) readingParts = [cover, root]
  }
  const byline = container.querySelector<HTMLElement>(
    x ? '[data-testid="User-Name"]' : '[rel="author"],[itemprop="author"],.byline',
  )
  const stamp = container.querySelector<HTMLElement>(
    x ? 'time[datetime]' : 'time[datetime][pubdate],time[itemprop="datePublished"],header time',
  )
  const author = byline && readable(byline) ? byline.innerText : !x && meta('author')
  const date =
    stamp && readable(stamp) ? stamp.getAttribute('datetime') : !x && meta('article:published_time')
  if (author) article.author = author.replace(/\s+/g, ' ').trim().slice(0, 512)
  if (date) article.date = date.slice(0, 128)

  function link(value?: string | null) {
    if (!value?.trim() || value.length > 4096) return
    try {
      const target = new URL(value, document.baseURI)
      if (
        /^https?:$/.test(target.protocol) &&
        !target.username &&
        !target.password &&
        target.href.length <= 4096
      )
        return target.href
    } catch {}
  }

  type Format = Omit<Extract<ClipBlock, { runs: ClipRun[] }>, 'runs'>
  type Marks = Omit<ClipRun, 'text'>
  let format: Format = { type: 'paragraph' }
  let runs: ClipRun[] = []
  let length = 0
  let nodes = 0
  let mediaCount = 0
  let runCount = 0
  const blocks = article.blocks
  function flush() {
    if (!runs.length) return
    if (runs.some((r) => r.text.trim())) {
      if (blocks.length < 3000) blocks.push({ ...format, runs })
      else article.truncated = true
    }
    runs = []
  }
  function append(text: string, marks: Marks) {
    const prev = runs.at(-1)
    if (format.type !== 'code') {
      text = text.replace(x && text.trim() ? /[ \t\u00a0]+/g : /[ \t\r\n\u00a0]+/g, ' ')
      if (!prev || /\s$/.test(prev.text)) text = text.trimStart()
    }
    if (!text) return
    if (length + text.length > 200000) {
      text = text.slice(0, 200000 - length)
      article.truncated = true
    }
    length += text.length
    if (
      prev &&
      prev.href === marks.href &&
      prev.bold === marks.bold &&
      prev.italic === marks.italic &&
      prev.code === marks.code &&
      prev.strike === marks.strike
    )
      prev.text += text
    else if (++runCount <= 30000) runs.push({ text, ...marks })
    else article.truncated = true
  }
  function media(type: 'image' | 'video' | 'audio', src: string, alt?: string, poster?: string) {
    flush()
    const previous = blocks.at(-1)
    if (previous && 'url' in previous && previous.url === src && previous.type === type) {
      if (alt) previous.alt = alt.slice(0, 2048)
      return
    }
    if (++mediaCount > 64 || blocks.length >= 3000) {
      article.truncated = true
      return
    }
    blocks.push({
      type,
      url: src,
      ...(alt && { alt: alt.slice(0, 2048) }),
      ...(poster && { poster }),
    })
  }
  function walk(node: Node, depth: number, marks: Marks) {
    if (++nodes > 60000 || depth > 100 || length >= 200000 || blocks.length >= 3000) {
      article.truncated = true
      return
    }
    if (node.nodeType === Node.TEXT_NODE) {
      append(node.nodeValue ?? '', marks)
      return
    }
    if (!(node instanceof HTMLElement) || node === xTitle || node.matches(skip)) return
    if ((author && node === byline) || (date && node === stamp)) return
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return

    if (node instanceof HTMLIFrameElement) {
      // Link public player embeds without reading a frame or copying its query string.
      const youtube = node.src.match(
        /^https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([\w-]+)/,
      )
      const vimeo = node.src.match(/^https:\/\/player\.vimeo\.com\/video\/(\d+)/)
      const href = youtube
        ? link(`https://www.youtube.com/watch?v=${youtube[1]}`)
        : vimeo && link(`https://vimeo.com/${vimeo[1]}`)
      if (href) {
        flush()
        append(node.title || href, { href })
        flush()
      }
      return
    }

    if (node instanceof HTMLImageElement) {
      if (node.classList.contains('emoji') || /\/(?:emoji|twemoji)\//.test(node.src)) {
        append(node.alt, marks)
        return
      }
      const src =
        link(node.dataset.src) ??
        link(node.dataset.lazySrc) ??
        link(node.currentSrc) ??
        link(node.getAttribute('src'))
      if (!src || /\/(?:profile_images|profile_banners)\//.test(src)) return
      if (!node.dataset.src && !node.dataset.lazySrc) {
        if ((node.width && node.width <= 2) || (node.height && node.height <= 2)) return
      }
      media('image', src, node.alt)
      return
    }
    if (node instanceof HTMLMediaElement) {
      const src =
        link(node.currentSrc) ??
        link(node.getAttribute('src')) ??
        Array.from(node.querySelectorAll('source'), (s) => link(s.src)).find(Boolean)
      const video = node instanceof HTMLVideoElement
      const poster = video ? link(node.getAttribute('poster')) : undefined
      // Blob players have no portable URL. Preserve a poster and the original source.
      const target = src ?? link(url)
      if (target) media(video ? 'video' : 'audio', target, node.title, poster)
      return
    }
    if (x && node.style.backgroundImage) {
      // X can paint a photo as a background with a transparent image over it.
      const src = link(style.backgroundImage.match(/^url\(["']?([^"']+)["']?\)$/)?.[1])
      if (src && /^https:\/\/pbs\.twimg\.com\/(?:media|card_img)\//.test(src))
        media('image', src, node.getAttribute('aria-label') ?? undefined)
    }

    const tag = node.tagName
    if (tag === 'BR') {
      if (format.type === 'code') append('\n', {})
      else flush()
      return
    }
    if (tag === 'TD' || tag === 'TH') append(' ', {})
    const previous = format
    const kind = x ? node.className.match(/\blongform-([\w-]+)/)?.[1] : ''
    const block =
      kind ||
      /^(P|DIV|LI|H[1-6]|TR|PRE|BLOCKQUOTE|SECTION|HEADER|ARTICLE|DT|DD|FIGCAPTION)$/.test(tag)
    if (block) {
      if (format.type === 'code') append('\n', {})
      else {
        flush()
        if (tag === 'PRE' || kind === 'code-block') format = { type: 'code' }
        else if (tag === 'BLOCKQUOTE' || kind === 'blockquote' || node.dataset.testid === 'tweet')
          format = { type: 'quote' }
        else if (tag === 'LI' || kind?.endsWith('list-item'))
          format = {
            type: 'list',
            ordered: node.parentElement?.tagName === 'OL' || kind === 'ordered-list-item',
          }
        else if (/^H[1-6]$/.test(tag) || kind?.startsWith('header-'))
          format = {
            type: 'heading',
            level: Number(tag[1]) || (kind === 'header-one' ? 1 : kind === 'header-three' ? 3 : 2),
          }
      }
    }

    const next = { ...marks }
    const href = tag === 'A' ? link(node.getAttribute('href')) : undefined
    if (href) next.href = href
    if (
      tag === 'B' ||
      tag === 'STRONG' ||
      node.style.fontWeight === 'bold' ||
      Number(node.style.fontWeight) >= 600
    )
      next.bold = true
    if (tag === 'I' || tag === 'EM' || node.style.fontStyle === 'italic') next.italic = true
    if (tag === 'CODE' && format.type !== 'code') next.code = true
    if (
      tag === 'S' ||
      tag === 'DEL' ||
      tag === 'STRIKE' ||
      node.style.textDecorationLine === 'line-through'
    )
      next.strike = true
    const before = length
    for (const child of node.childNodes) {
      if (node instanceof HTMLDetailsElement && !node.open && child.nodeName !== 'SUMMARY') continue
      walk(child, depth + 1, next)
      if (nodes > 60000 || length >= 200000 || blocks.length >= 3000) {
        if (child.nextSibling) article.truncated = true
        break
      }
    }
    if (href && x && before === length && href.includes('/i/article/')) append(href, next)
    if (block && previous.type !== 'code') {
      flush()
      format = previous
    }
  }

  for (const part of readingParts ?? [root]) {
    if (!readable(part)) continue
    walk(part, 0, {})
    flush()
  }
  const text = blocks
    .map((b) =>
      'runs' in b
        ? b.runs
            .map((r) => r.text)
            .join('')
            .trim()
        : '',
    )
    .filter(Boolean)
    .join('\n\n')
  if (specific || root !== document.body || (text.length >= 180 && root.querySelector('p,pre'))) {
    page.text = text.slice(0, 60001)
    if (blocks.length) page.article = article
    if (bookmark && !xTitle)
      page.title = text.replace(/\s+/g, ' ').slice(0, 120) || article.author || page.title
  }
  if (page.text.startsWith(page.description) || page.description === page.title)
    page.description = ''
  return page
}
