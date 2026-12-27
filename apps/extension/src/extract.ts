import { publicVideo } from '../../../packages/core/src/links/video'
import type { LinkPayload } from './api'
import type { Article, ClipBlock, ClipRun } from './article'

export type Mode = NonNullable<LinkPayload['clip']>
/** Keep headings, formatting and links. Drop media URLs before any media request or encryption. */
export function textClip(link: LinkPayload): LinkPayload {
  if (!link.article) return link
  const blocks = link.article.blocks.filter((block) => 'runs' in block)
  return { ...link, article: blocks.length ? { ...link.article, blocks } : undefined }
}

export interface PageCapture {
  url: string
  title: string
  description: string
  site: string
  text: string
  selection: string
  article?: Article
  /** Local popup only. No page diagnostics go to the server. */
  readIssue?: 'access' | 'article'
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

/** A photo-only post and an explicit quote are valid notes. A bare URL is a bookmark. */
export function missingContent(link: LinkPayload) {
  if (
    link.clip !== 'note' ||
    link.selection?.trim() ||
    link.text?.trim() ||
    link.article?.blocks.length
  )
    return null
  const url = new URL(link.url)
  if (/(^|\.)(x|twitter)\.com$/.test(url.hostname) && /\/(status|article)\/\d+/.test(url.pathname))
    return 'empty-post'
  if (link.description?.trim() && link.description.trim() !== link.title?.trim()) return null
  return 'empty-page'
}

/** Some viewers and store pages expose an address but forbid scripting. */
export async function capture(tab?: chrome.tabs.Tab): Promise<PageCapture | null> {
  if (!tab?.id || !webUrl(tab.url)) return null
  try {
    // X can render the page title and cover before mounting the reading surface.
    let page: PageCapture | undefined
    for (const delay of [0, 250, 600]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: readPage,
      })
      if (!res?.result || !webUrl(res.result.url)) break
      if (page && res.result.url !== page.url) return null
      page = res.result
      if (missingContent(clipPage(page)) !== 'empty-post') break
    }
    if (page) return page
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
    readIssue: 'access',
  }
}

// Keep preview, keyboard, menu and the receiving note's display limits in sync.
export function clipPage(page: PageCapture, clip: Mode = 'note'): LinkPayload {
  const base = { clip, url: page.url, title: page.title.trim().slice(0, 200) }
  if (clip === 'link') return base
  if (page.selection.trim()) return { ...base, selection: page.selection.trim().slice(0, 4000) }
  const player = publicVideo(page.url)
  let article = page.article
  if (player) {
    const body =
      article?.blocks ??
      (page.description ? [{ type: 'paragraph' as const, runs: [{ text: page.description }] }] : [])
    article = {
      ...article,
      blocks: [
        { type: 'video', url: player.href },
        ...body.filter((b) => b.type !== 'video').slice(0, 2999),
      ],
    }
  }
  return {
    ...base,
    site: page.site,
    description: page.description.slice(0, 600),
    text: page.text.slice(0, 60000),
    ...(article ? { article } : {}),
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
  const x = matches('x.com') || matches('twitter.com')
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
    Array.from(
      document.querySelectorAll<HTMLInputElement>('input[type="password"]:not([hidden])'),
    ).some((field) => !x || field.checkVisibility?.({ visibilityProperty: true }) !== false) ||
    /\/(login|checkout|inbox|messages|direct|settings|account)(\/|$)/i.test(path)
  )
    return page

  const one = (selector: string) => document.querySelector<HTMLElement>(selector)
  const article: Article = { blocks: [] }
  // Only capture rendered reading surfaces. Keep editors and navigation out of
  // both the candidate search and the final walk, including any fallback.
  const skip =
    'script,style,noscript,nav,footer,aside,form,input,textarea,select,svg,button,dialog,template,[contenteditable]:not([contenteditable="false"]),[aria-hidden="true"],[hidden],[inert],[role="navigation"],[role="dialog"],[role="banner"],[role="complementary"],[role="textbox"]:not([contenteditable="false"]),[role="toolbar"],#comments,.comments,.comment-list,.related-posts,.recommendations,.advertisement,[data-testid="tweet-text-show-more-link"],[data-testid="UserAvatar-Container"]'
  function readable(el: HTMLElement) {
    if (el.closest(skip)) return false
    // display:contents has no box of its own. Its children can still be visible.
    while (getComputedStyle(el).display === 'contents' && el.parentElement) el = el.parentElement
    return el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false
  }
  function visible(scope: ParentNode, selector: string) {
    return Array.from(scope.querySelectorAll<HTMLElement>(selector)).filter(readable)
  }
  // Take the outermost matching blocks in document order, once per subtree.
  function parts(scope: HTMLElement, selector: string) {
    const result: HTMLElement[] = []
    for (const el of scope.querySelectorAll<HTMLElement>(selector)) {
      if (result.at(-1)?.contains(el) || !readable(el)) continue
      result.push(el)
    }
    return result
  }
  let root: HTMLElement | null = null
  let readingParts: HTMLElement[] | undefined
  let xTitle: HTMLElement | null = null
  let xBody: HTMLElement | null = null
  let specific = true
  if (matches('youtube.com') || matches('youtu.be')) {
    if (path !== '/watch' && !/^\/(shorts|live)\//.test(path) && host !== 'youtu.be') return page
    page.title = one('ytd-watch-metadata h1')?.innerText.trim().slice(0, 200) || page.title
    root = one('ytd-watch-metadata #description-inline-expander, ytd-watch-metadata #description')
  } else if (x) {
    const id = path.match(/\/(?:status|article)\/(\d+)/)?.[1]
    if (!id) return page
    const clicked = bookmark?.item instanceof HTMLElement ? bookmark.item : null
    const column =
      clicked ??
      visible(document, '[data-testid="primaryColumn"]')[0] ??
      visible(document, 'main,[role="main"]')[0] ??
      document.body
    const quote = '[data-slot="embedded-tweet-frame"],[data-testid="simpleTweet"]'
    const viewSelector = '[data-testid="twitterArticleReadView"]'
    const bodySelector =
      '.x-article-body,[data-testid="twitterArticleRichTextView"],[data-testid="longformRichTextComponent"],[data-testid="twitter-article-content"],[data-testid="articleBody"],[itemprop="articleBody"],.public-DraftEditor-content'
    const titleSelector = '[data-testid="twitter-article-title"],h1.font-article'
    const draft =
      '.longform-unstyled,.public-DraftStyleDefault-block,[data-block="true"],[class*="longform-header-"]'
    const postSelector = 'article,[data-testid="tweet"]'
    const tweetText = '[data-testid="tweetText"],div[dir="auto"][lang]'
    const media =
      '[data-testid="tweetPhoto"],[data-testid="tweet-image"],[data-testid="videoPlayer"],video,audio,figure,a[href*="/photo/"] img,img[src*="pbs.twimg.com/media/"],img[src*="pbs.twimg.com/card_img/"],img[src*="_video_thumb/"],[style*="background-image"][style*="pbs.twimg.com/media/"]'

    // Ignore links inside the story and embedded posts. New X no longer always
    // wraps the permalink in a time element, even on a standalone status page.
    function postId(post: HTMLElement) {
      let articleId: string | undefined
      for (const a of post.querySelectorAll<HTMLAnchorElement>(
        'a[href*="/status/"],a[href*="/article/"]',
      )) {
        if (a.closest(postSelector) !== post || a.closest(`${quote},${bodySelector},${tweetText}`))
          continue
        if (!/(^|\.)(x|twitter)\.com$/.test(a.hostname)) continue
        const statusId = a.pathname.match(/^\/(?:\w+\/)?status\/(\d+)\/?$/)?.[1]
        if (statusId) return statusId
        articleId ??= a.pathname.match(/^\/\w+\/article\/(\d+)\/media\/\d+\/?$/)?.[1]
      }
      return articleId
    }
    const posts = visible(column, postSelector).filter(
      (post) => !post.parentElement?.closest(`${quote},${postSelector}`),
    )
    const post = clicked ?? posts.find((p) => postId(p) === id)
    // An X Article can be next to the status header or inside a second article
    // node. Resolve it before considering ordinary tweet text, including quotes.
    function belongs(el: HTMLElement) {
      if (el.closest(quote)) return false
      const owner = el.closest<HTMLElement>(postSelector)
      if (!owner || owner === post || post?.contains(owner)) return true
      const ownerId = postId(owner)
      return !ownerId || ownerId === id
    }
    const heading =
      visible(column, `${titleSelector},h1,[role="heading"][aria-level="1"]`).find(
        (el) =>
          belongs(el) &&
          (el.matches(titleSelector) ||
            (el.innerText.trim().length > 4 && page.title.includes(el.innerText.trim()))),
      ) ??
      visible(column, '[dir="auto"],[role="heading"]').find(
        (el) =>
          page.title.length >= 12 &&
          el.innerText.trim() === page.title &&
          belongs(el) &&
          !el.closest(tweetText),
      )
    const view = visible(column, viewSelector).find(belongs)
    const scope = view ?? heading?.closest<HTMLElement>(postSelector) ?? post ?? column
    const body =
      visible(scope, bodySelector).find(belongs) ??
      (view || heading || !post ? visible(column, bodySelector).find(belongs) : undefined)
    const articleScope = body || view || heading
    if (articleScope) {
      page.readIssue = 'article'
      const owner = articleScope.closest<HTMLElement>(postSelector)
      root = owner ?? view ?? body ?? scope
      xTitle = heading ?? root.querySelector('h1')
      const coverSelector = `[data-testid="article-cover-image"] img,a[href*="/article/${id}/media/"] img,[data-testid="tweetPhoto"],img[src*="pbs.twimg.com/media/"]`
      const cover = visible(owner ?? view ?? column, coverSelector).find(
        (el) =>
          belongs(el) &&
          !body?.contains(el) &&
          Boolean(
            el.compareDocumentPosition(xTitle ?? body ?? articleScope) &
              Node.DOCUMENT_POSITION_FOLLOWING,
          ),
      )
      if (body?.matches('.x-article-body')) {
        xBody = body
        readingParts = cover ? [cover, body] : [body]
      } else {
        let surface = view && (!body || view.contains(body)) ? view : (owner ?? body ?? scope)
        if (
          view &&
          owner &&
          !body &&
          !view.querySelector(`${draft},p,pre`) &&
          owner.querySelector(`${draft},p,pre`)
        )
          surface = owner
        if (surface === column && heading && !body && !view && !owner) {
          // A detached title is not permission to read the entire timeline.
          let section = heading.parentElement
          while (section && section !== column && !section.querySelector(`${draft},p,figure`))
            section = section.parentElement
          if (!section || section === column) return page
          surface = section
          root = section
        }
        const blocks = `${bodySelector},${draft},p,h1,h2,h3,ul,ol,blockquote,pre,[data-testid="markdown-code-block"],${media}`
        readingParts =
          surface === body
            ? [body]
            : parts(surface, blocks).filter(
                (el) =>
                  el !== xTitle &&
                  !xTitle?.contains(el) &&
                  belongs(el) &&
                  !el.closest('[data-testid="User-Name"]'),
              )
        // Some readers expose only unlabelled lines after the title. Require
        // several lines in this article, never fall back to the full page text.
        if (
          !body &&
          xTitle &&
          !readingParts.some((el) => el.matches(`${draft},p,pre,blockquote`))
        ) {
          const title = xTitle
          const lines = parts(
            surface,
            `${media},div:not(:has(div,p,figure,ul,ol)),p,li,blockquote,pre,h2,h3`,
          ).filter(
            (el) =>
              !el.contains(title) &&
              !title.contains(el) &&
              belongs(el) &&
              !el.closest(
                '[role="group"],[role="button"],[data-testid="User-Name"],[data-testid="UserAvatar-Container"]',
              ) &&
              (el.matches(media) ||
                (Boolean(title.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) &&
                  !!el.innerText.trim() &&
                  !el.closest('a') &&
                  !el.querySelector('button,time'))),
          )
          if (lines.filter((el) => el.innerText.trim().length >= 24).length >= 2)
            readingParts = lines
        }
        if (cover && !readingParts.some((el) => el.contains(cover))) readingParts.unshift(cover)
        // Do not save an article's header while X is still loading its body.
        if (!readingParts.some((part) => part !== cover && !cover?.contains(part))) return page
      }
    } else {
      if (!post) return page
      root = post
      const content = `${tweetText},[data-testid="card.wrapper"],a[href*="/i/article/"],${media},${quote}`
      readingParts = parts(post, content).filter(
        (el) =>
          el.closest(postSelector) === post &&
          !el.closest('[data-testid="User-Name"],[role="group"]'),
      )
      if (post.querySelector('[data-testid="tweet-text-show-more-link"],a[href*="/i/article/"]'))
        article.truncated = true
    }
  } else if (matches('reddit.com')) {
    const id = path.match(/\/comments\/(\w+)/)?.[1]
    if (!id) return page
    const post =
      one(`shreddit-post[id="t3_${id}"],shreddit-post[permalink*="/comments/${id}/"]`) ??
      visible(document, 'shreddit-post').find((item) => !item.id && !item.hasAttribute('permalink'))
    if (post) {
      root = post
      readingParts = parts(
        post,
        '[slot="text-body"],[slot="post-media-container"],[slot="media"],[slot="post-media"]',
      )
    } else
      root = one('.thing.link .usertext-body,[data-testid="post-container"] [data-click-id="text"]')
  } else if (matches('t.me')) {
    const key = path.match(/^\/(?:s\/)?(\w+\/\d+)\/?$/)?.[1]
    if (!key) return page
    root = one(`.tgme_widget_message[data-post="${key}"]`)
    if (root)
      readingParts = parts(
        root,
        '.tgme_widget_message_text,.tgme_widget_message_photo_wrap,video,audio',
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
    matches('pinterest.com')
  ) {
    if (!/\/(p|reels?|video|post|posts|pin|update|pulse|watch|wall-?\d+_\d+|\d+)(\/|$)/.test(path))
      return page
    // A detail page can include an entire feed. Require a matching permalink
    // or an unambiguous single post, then read only its caption and media slots.
    function socialPost(card: string, content: string) {
      const items = visible(document, card).filter((el) => !el.parentElement?.closest(card))
      const target =
        items.find((el) =>
          Array.from(el.querySelectorAll<HTMLAnchorElement>('a[href]')).some(
            (a) =>
              a.closest(card) === el &&
              a.origin === location.origin &&
              a.pathname.replace(/\/$/, '') === path.replace(/\/$/, ''),
          ),
        ) ?? (items.length === 1 ? items[0] : null)
      if (!target) return
      root = target
      readingParts = parts(target, content).filter(
        (el) =>
          el.closest(card) === target &&
          !el.closest(
            'header,[role="group"],[data-testid="comment"],[data-testid="postThreadReply"],.comments-comments-list',
          ),
      )
    }
    if (matches('bsky.app'))
      socialPost(
        '[data-testid^="postThreadItem-by-"]',
        '[data-testid="postText"],img[src*="/feed_"],video',
      )
    else if (matches('linkedin.com')) {
      if (path.includes('/pulse/'))
        root = one('.article-content,article [itemprop="articleBody"],.reader-article-content')
      else
        socialPost(
          '.feed-shared-update-v2,[data-urn^="urn:li:activity:"],.main-feed-activity-card',
          '.update-components-text,.feed-shared-update-v2__description,.attributed-text-segment-list__content,.update-components-image img,video',
        )
    } else if (matches('instagram.com'))
      socialPost('article', 'h1,[data-testid="post-caption"],img[srcset]:not(a img),video')
    else if (matches('threads.net') || matches('threads.com'))
      socialPost(
        '[data-pagelet^="threads_post_page_"],article',
        '[dir="auto"][lang],span[dir="auto"]:not(a span),img[srcset]:not(a img),video',
      )
    else if (matches('facebook.com'))
      socialPost(
        '[role="article"]',
        '[data-ad-preview="message"],[data-ad-comet-preview="message"],a[href*="/photo"] img,video',
      )
    else if (matches('tiktok.com'))
      socialPost(
        '[data-e2e="browse-video"],[data-e2e="video-detail"],main',
        '[data-e2e="browse-video-desc"],[data-e2e="video-desc"],[data-e2e="browse-video-container"] video',
      )
    else if (matches('vk.com'))
      socialPost('.post,[data-post-id]', '.wall_post_text,.page_post_sized_thumbs img,video')
    else if (matches('pinterest.com'))
      socialPost(
        '[data-test-id="pin-closeup-container"]',
        '[data-test-id="pin-description"],[data-test-id="pin-closeup-image"] img,video',
      )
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
    const main = visible(document, 'main,[role="main"]')[0] ?? document.body
    const articles = visible(main, 'article').filter((el) => !el.parentElement?.closest('article'))
    const explicit = visible(
      main,
      '[itemprop="articleBody"], [itemprop="recipeInstructions"], .entry-content, .post-content, .theme-doc-markdown, .article-content, .wp-block-post-content',
    )
    // Prefer a labelled reading surface. In an unlabelled layout, let paragraphs
    // vote for nearby containers. Text that is mostly links is usually a list of cards.
    function proseRoot(scope: HTMLElement) {
      const weights = new Map<HTMLElement, number>()
      const paragraphs = scope.querySelectorAll<HTMLElement>(
        'p,pre,blockquote,div:not(:has(div,p,pre,blockquote,article,section))',
      )
      let visited = 0
      for (const el of paragraphs) {
        if (++visited > 5000) break
        if (
          el.closest('a,header,menu,[role="button"],[role="feed"]') ||
          el.parentElement?.closest('pre,blockquote')
        )
          continue
        const n = el.textContent?.trim().length ?? 0
        if (n < 35 || !readable(el)) continue
        let chars = n
        for (const a of el.querySelectorAll('a')) chars -= a.textContent?.trim().length ?? 0
        if (chars < n / 2) continue
        let score = Math.min(chars, 550)
        let parent = el.parentElement
        for (let i = 0; parent && i < 6 && scope.contains(parent); i++) {
          weights.set(parent, (weights.get(parent) ?? 0) + score)
          if (parent === scope || parent.tagName === 'ARTICLE') break
          score *= 0.72
          parent = parent.parentElement
        }
      }
      const [best, second] = [...weights].sort((a, b) => b[1] - a[1])
      if (!best || best[1] < 180) return null
      // Avoid merging independent feed entries when there is no dominant story.
      if (
        second &&
        !best[0].contains(second[0]) &&
        !second[0].contains(best[0]) &&
        second[1] > best[1] * 0.65
      )
        return null
      return best[0]
    }
    root = explicit.length === 1 ? (explicit[0] ?? null) : null
    if (!root && articles.length === 1) root = articles[0] ?? null
    if (!root) root = proseRoot(main)
    if (!root && (articles.length > 1 || explicit.length > 1 || main.closest('[role="feed"]')))
      return page
    root ??= main
  }

  page.description = bookmark
    ? ''
    : meta('og:description', 'twitter:description', 'description')
        .replace(/\s+/g, ' ')
        .slice(0, 601)
  if (!root) return page

  if (!readable(root)) return page
  if (xTitle && readable(xTitle) && xTitle.innerText.trim())
    page.title = xTitle.innerText.trim().slice(0, 200)

  const container = root.closest('article') ?? root
  // Some publishers put the cover and its caption just before the article body.
  // Read only the lead media, without expanding the walk to the entire header.
  if (!specific && container !== root) {
    const body = root
    const cover = Array.from(
      container.querySelectorAll<HTMLElement>(
        'figure:has(img,video), img.wp-post-image, img[itemprop="image"], .post-thumbnail img',
      ),
    ).find(
      (el) =>
        el.closest('article') === container &&
        !el.contains(root) &&
        !el.closest('.byline, [itemprop="author"], [rel="author"]') &&
        !!(el.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING) &&
        readable(el),
    )
    if (cover) readingParts = [cover, root]
  }
  const authorPath = `/${path.split('/')[1]}`
  const byline =
    container.querySelector<HTMLElement>(
      x ? '[data-testid="User-Name"]' : '[rel="author"],[itemprop="author"],.byline',
    ) ??
    (xBody &&
      Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href]')).find(
        (a) => !xBody?.contains(a) && a.pathname === authorPath && a.innerText.trim(),
      ))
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
    if (
      previous &&
      'url' in previous &&
      previous.url === src &&
      previous.type === type &&
      previous.poster === poster
    ) {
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

    if (x && node.matches('[data-slot="embedded-tweet-frame"],[data-testid="simpleTweet"]')) {
      const previous = format
      flush()
      format = { type: 'quote' }
      for (const child of parts(
        node,
        '[data-testid="User-Name"],[data-testid="tweetText"],div[dir="auto"][lang],img[src*="pbs.twimg.com/media/"],video',
      )) {
        walk(child, depth + 1, marks)
        flush()
      }
      format = previous
      return
    }
    if (x && node.matches('figure,[data-testid="videoPlayer"]')) {
      // Some players mount only a thumbnail until scrolled into view. Avoid
      // importing the controls or the second copy of a mounted player's poster.
      const videos = visible(node, 'video')
      const poster = link(node.querySelector<HTMLImageElement>('img[src*="_video_thumb/"]')?.src)
      if (videos.length || poster?.startsWith('https://pbs.twimg.com/')) {
        if (!videos.length) media('video', url, undefined, poster)
        for (const child of [...videos, ...visible(node, 'figcaption')])
          walk(child, depth + 1, marks)
        return
      }
    }
    if (xBody && node.matches('.x-article-code > :not(.x-article-code-body)')) return

    if (node instanceof HTMLIFrameElement) {
      // Link public player embeds without reading a frame or copying its query string.
      const youtube = node.src.match(
        /^https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})(?:[?#/]|$)/,
      )
      const vimeo = node.src.match(/^https:\/\/player\.vimeo\.com\/video\/(\d+)(?:[?#/]|$)/)
      const href = youtube
        ? link(`https://www.youtube.com/watch?v=${youtube[1]}`)
        : vimeo && link(`https://vimeo.com/${vimeo[1]}`)
      if (href && !new URL(node.src).searchParams.has('h')) media('video', href, node.title)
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
      if (
        x &&
        /^https:\/\/pbs\.twimg\.com\/(?:amplify_video|ext_tw_video|tweet_video)_thumb\//.test(src)
      ) {
        media('video', url, undefined, src)
        return
      }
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
      const poster = video
        ? (link(node.getAttribute('poster')) ??
          (x
            ? link(
                node
                  .closest('figure,[data-testid="videoPlayer"]')
                  ?.querySelector<HTMLImageElement>('img[src*="_video_thumb/"]')?.src,
              )
            : undefined))
        : undefined
      // Blob players have no portable URL. Preserve a poster and the original source.
      const target = src ?? (video ? link(node.dataset.src) : undefined) ?? link(url)
      if (target) media(video ? 'video' : 'audio', target, node.title, poster)
      return
    }
    const telegramPhoto = matches('t.me') && node.matches('.tgme_widget_message_photo_wrap')
    if ((x || telegramPhoto) && node.style.backgroundImage) {
      // X can paint a photo as a background with a transparent image over it.
      const src = link(style.backgroundImage.match(/^url\(["']?([^"']+)["']?\)$/)?.[1])
      if (src && (telegramPhoto || /^https:\/\/pbs\.twimg\.com\/(?:media|card_img)\//.test(src)))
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
    if (!readable(part)) {
      if (part === xBody) return page
      continue
    }
    const before = blocks.length
    walk(part, 0, {})
    flush()
    if (part === xBody && blocks.length === before) return page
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
    if (blocks.length) {
      page.article = article
      delete page.readIssue
    }
    if (bookmark && !xTitle)
      page.title = text.replace(/\s+/g, ' ').slice(0, 120) || article.author || page.title
  }
  if (page.text.startsWith(page.description) || page.description === page.title)
    page.description = ''
  return page
}
