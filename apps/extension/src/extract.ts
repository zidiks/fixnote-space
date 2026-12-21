import type { LinkPayload } from './api'

export type Mode = NonNullable<LinkPayload['clip']>
export interface PageCapture {
  url: string
  title: string
  description: string
  site: string
  text: string
  selection: string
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
  }
}

/** Injected by scripting.executeScript. Keep the whole reader self-contained. */
export function readPage(): PageCapture {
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
  const url = location.href
  const host = location.hostname.replace(/^(www|m|mobile)\./, '')
  const path = location.pathname
  const page: PageCapture = {
    url,
    title: (meta('og:title', 'twitter:title') || document.title.trim() || host)
      .replace(/\s+/g, ' ')
      .slice(0, 200),
    site: (meta('og:site_name') || host).slice(0, 100),
    selection: (getSelection()?.toString() ?? '').trim().slice(0, 4001),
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
  let root: HTMLElement | null = null
  let specific = true
  if (matches('youtube.com') || matches('youtu.be')) {
    if (path !== '/watch' && !/^\/(shorts|live)\//.test(path) && host !== 'youtu.be') return page
    page.title = one('ytd-watch-metadata h1')?.innerText.trim().slice(0, 200) || page.title
    root = one('ytd-watch-metadata #description-inline-expander, ytd-watch-metadata #description')
  } else if (matches('x.com') || matches('twitter.com')) {
    const id = path.match(/\/status\/(\d+)/)?.[1]
    if (!id) return page
    const post = Array.from(document.querySelectorAll('article')).find((a) =>
      Array.from(a.querySelectorAll('a[href*="/status/"]')).some(
        (l) =>
          l.querySelector('time') && (l as HTMLAnchorElement).pathname.endsWith(`/status/${id}`),
      ),
    )
    root = post?.querySelector('[data-testid="tweetText"]') ?? null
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
    const articles = document.querySelectorAll('article')
    root = one(
      '[itemprop="articleBody"], [itemprop="recipeInstructions"], .entry-content, .post-content, .theme-doc-markdown',
    )
    if (!root && articles.length === 1) root = one('article')
    if (!root && articles.length > 1 && !meta('og:type').includes('article')) return page
    root ??= one('main, [role="main"]') ?? document.body
  }

  page.description = meta('og:description', 'twitter:description', 'description')
    .replace(/\s+/g, ' ')
    .slice(0, 601)
  if (!root) return page
  // Walk visible nodes only. Never copy form values, draft editors, dialogs or hidden text.
  const skipTags = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'NAV',
    'FOOTER',
    'ASIDE',
    'FORM',
    'INPUT',
    'TEXTAREA',
    'SELECT',
    'IFRAME',
    'SVG',
    'BUTTON',
    'DIALOG',
    'TEMPLATE',
  ])
  const skipAttr =
    '[contenteditable]:not([contenteditable="false"]),[aria-hidden="true"],[hidden],[inert],[role="navigation"],[role="dialog"],[role="banner"],[role="complementary"],#comments,.comments,.related-posts,.advertisement'
  const skip = `script,style,noscript,nav,footer,aside,form,input,textarea,select,iframe,svg,button,dialog,template,${skipAttr}`
  if (
    root.closest(skip) ||
    root.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false
  )
    return page
  const parts: string[] = []
  let length = 0
  let nodes = 0
  function walk(node: Node, depth: number) {
    if (++nodes > 30000 || length > 61000 || depth > 100) return
    if (node.nodeType === Node.TEXT_NODE) {
      const value = (node.nodeValue ?? '').slice(0, 61000)
      length += value.length
      parts.push(value)
      return
    }
    if (!(node instanceof HTMLElement)) return
    if (skipTags.has(node.tagName) || node.hidden || node.matches(skipAttr)) return
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return
    const block = /^(P|DIV|LI|H[1-6]|BR|TR|PRE|BLOCKQUOTE|SECTION|HEADER|ARTICLE|DT|DD)$/.test(
      node.tagName,
    )
    if (block) parts.push('\n')
    if (node.tagName === 'TD' || node.tagName === 'TH') parts.push(' ')
    for (const child of node.childNodes) {
      if (nodes >= 30000 || length > 61000) break
      walk(child, depth + 1)
    }
    if (block) parts.push('\n')
  }
  walk(root, 0)
  const text = parts
    .join('')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (specific || root !== document.body || (text.length >= 180 && root.querySelector('p,pre'))) {
    page.text = text.slice(0, 60001)
  }
  if (page.text.startsWith(page.description) || page.description === page.title)
    page.description = ''
  return page
}
