import { ApiError, type LinkPayload, type Pairing, refreshKey, saveLink, unpair } from './api'
import { SITES_URL } from './config'
import { capture, clipPage, webUrl } from './extract'
import { type Answer, isAllowedSender, isExtensionMessage, type Message, msg } from './messages'
import { DEFAULT_SITES, parseSites } from './sites'
import { resolveXVideos } from './x-video'

/**
 * The extension's service worker. Saving: the toolbar button, the shortcut (Alt+Shift+S) and the
 * right-click menu save the page (its text read in the page, `readPage`), a link or the selection;
 * the content script on social networks sends posts saved with their own Save button. Everything
 * is sealed here and queued for the person's devices, which file it (packages/core/src/links).
 */

const PAIRING = 'pairing'
const SITES = 'sites'
const SITES_AT = 'sitesAt'
const DAY = 24 * 3600 * 1000

// Keep pairing.token and connectRequest.secret out of content-script contexts.
void chrome.storage.local
  .setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })
  .catch(() => undefined)

let badgeTimer: ReturnType<typeof setTimeout> | null = null

async function pairing(): Promise<Pairing | null> {
  const { [PAIRING]: p } = await chrome.storage.local.get(PAIRING)
  return p && typeof p === 'object' && 'token' in p ? (p as Pairing) : null
}

async function badge(text: string, color: string, title?: string) {
  if (badgeTimer !== null) {
    clearTimeout(badgeTimer)
    badgeTimer = null
  }
  try {
    await chrome.action?.setBadgeBackgroundColor?.({ color })
    await chrome.action?.setBadgeText?.({ text })
    if (title) await chrome.action?.setTitle?.({ title })
    if (text === '✓') {
      badgeTimer = setTimeout(() => {
        badgeTimer = null
        void chrome.action?.setBadgeText?.({ text: '' })
      }, 2500)
    }
  } catch {
    // Badges are optional on mobile browsers.
  }
}

/** Why saving failed, in the browser's language. */
function failure(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'empty-post') return msg('errorXContent')
    if (err.code === 'empty-page') return msg('errorNoContent')
    if (err.code === 'needs-pro') return msg('errorPro')
    if (err.code === 'media-only') return msg('mediaOnly')
    if (err.code === 'reconnect') return msg('reconnect')
    if (err.code === 'inbox-full') return msg('inboxFull')
    if (err.code === 'not-paired' || err.code === 'key-mismatch') return msg('errorNotPaired')
    if (err.code === 'too-many') return msg('errorTooMany')
  }
  return msg('errorFailed')
}

async function send(link: LinkPayload, interactive = true, tabId?: number): Promise<Answer> {
  if (!webUrl(link.url)) {
    await badge('!', '#dc2626', msg('errorPage'))
    return { ok: false, error: msg('errorPage') }
  }
  const p = await pairing()
  if (!p) {
    if (interactive) await chrome.runtime.openOptionsPage()
    return { ok: false, error: msg('errorNotPaired'), pairing: null }
  }
  try {
    // The plan can change while a browser stays paired. Check before fetching media.
    const current = await refreshKey(p)
    if ((await pairing())?.token !== p.token) return { ok: false, error: msg('errorNotPaired') }
    if (current.pro !== p.pro) await chrome.storage.local.set({ [PAIRING]: current })
    if (current.pro && tabId) await resolveXVideos(link, tabId)
    const { partial } = await saveLink(current, link)
    await badge('✓', partial ? '#b45309' : '#16a34a', msg(partial ? 'partial' : 'actionTitle'))
    return { ok: true, partial, textOnly: !current.pro }
  } catch (err) {
    const disconnected =
      err instanceof ApiError && ['not-paired', 'key-mismatch'].includes(err.code)
    if (disconnected && (await pairing())?.token === p.token)
      await chrome.storage.local.remove(PAIRING)
    const error = failure(err)
    await badge('!', '#dc2626', error)
    return { ok: false, error, ...(disconnected ? { pairing: null } : {}) }
  }
}

async function savePage(tab?: chrome.tabs.Tab, mode?: 'page' | 'selection', selection?: string) {
  const page = await capture(tab)
  if (page && mode === 'selection' && selection?.trim()) page.selection = selection.trim()
  if (!page || (mode === 'selection' && !page.selection)) {
    await badge('!', '#dc2626', msg('errorPage'))
    return
  }
  if (mode === 'page') page.selection = ''
  const link = clipPage(page)
  await send(link, true, tab?.id)
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  return tab
}

/** The social sites' rules from fixnote.space, once a day (the shipped ones until then). */
async function refreshSites() {
  const { [SITES_AT]: at } = await chrome.storage.local.get(SITES_AT)
  if (typeof at === 'number' && Date.now() - at < DAY) return
  try {
    const res = await fetch(SITES_URL, {
      cache: 'no-cache',
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) return
    const parsed = parseSites(await res.json())
    if (parsed) await chrome.storage.local.set({ [SITES]: parsed })
    await chrome.storage.local.set({ [SITES_AT]: Date.now() })
  } catch {
    // Offline: keep what we have.
  }
}

chrome.runtime.onInstalled.addListener((details) => {
  void (async () => {
    if (details.reason === 'install' && !(await pairing())) {
      await chrome.runtime.openOptionsPage().catch(() => undefined)
    }
    if (chrome.contextMenus) {
      await chrome.contextMenus.removeAll()
      chrome.contextMenus.create({ id: 'image', title: msg('menuImage'), contexts: ['image'] })
      chrome.contextMenus.create({ id: 'page', title: msg('menuPage'), contexts: ['page'] })
      chrome.contextMenus.create({ id: 'link', title: msg('menuLink'), contexts: ['link'] })
      chrome.contextMenus.create({
        id: 'selection',
        title: msg('menuSelection'),
        contexts: ['selection'],
      })
    }
    const { [SITES]: sites } = await chrome.storage.local.get(SITES)
    if (!sites) await chrome.storage.local.set({ [SITES]: DEFAULT_SITES })
    await refreshSites()
  })()
})

// Fallback for hosts that dispatch an action click without displaying the popup.
chrome.action?.onClicked?.addListener((tab) => void savePage(tab))

chrome.commands?.onCommand.addListener((command, tab) => {
  if (command !== 'save-page') return
  void (async () => savePage(tab ?? (await activeTab())))()
})

chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'link' || info.menuItemId === 'image') {
    const url = info.menuItemId === 'image' ? info.srcUrl : info.linkUrl
    void send({ url: url ?? '', clip: 'link' })
  } else if (info.menuItemId === 'selection') void savePage(tab, 'selection', info.selectionText)
  else if (info.menuItemId === 'page') void savePage(tab, 'page')
})

async function answer(message: Message, tabId?: number): Promise<Answer> {
  switch (message.type) {
    case 'save':
      return send(message.link, false, message.tabId)
    case 'social-save': {
      const { social } = await chrome.storage.sync.get('social')
      if (!social || (social as Record<string, unknown>)[message.source] !== true)
        return { ok: false }
      void refreshSites()
      const link = { ...message.post, clip: 'note' as const, source: message.source }
      return send(link, false, tabId)
    }
    case 'get-sites': {
      const { [SITES]: sites } = await chrome.storage.local.get(SITES)
      return {
        ok: true,
        sites: parseSites(sites) ?? DEFAULT_SITES,
        socialAllowed: (await pairing())?.pro === true,
      }
    }
    case 'unpair': {
      const p = await pairing()
      if (p) await unpair(p)
      await chrome.storage.local.remove(PAIRING)
      return { ok: true }
    }
    case 'status': {
      let p = await pairing()
      if (p) {
        try {
          p = await refreshKey(p)
          if ((await pairing())?.token === p.token) await chrome.storage.local.set({ [PAIRING]: p })
          else p = await pairing()
        } catch (err) {
          if (
            err instanceof ApiError &&
            (err.code === 'not-paired' || err.code === 'key-mismatch')
          ) {
            if (p && (await pairing())?.token === p.token)
              await chrome.storage.local.remove(PAIRING)
            p = null
          }
        }
      }
      return { ok: true, pairing: p ? { label: p.label, pro: p.pro } : null }
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!isExtensionMessage(message)) return undefined
  if (!isAllowedSender(message, sender, chrome.runtime.id, chrome.runtime.getURL(''))) {
    sendResponse({ ok: false, error: 'forbidden' })
    return false
  }
  void answer(message, sender.tab?.id).then(sendResponse, () =>
    sendResponse({ ok: false, error: msg('errorFailed') }),
  )
  return true
})
