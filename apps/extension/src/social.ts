import type { Answer, Message } from './messages'
import { DEFAULT_SITES, parseSites, postAddress, postOf, ruleFor, saveButton } from './sites'

/**
 * Content script on X, Reddit, YouTube and Instagram: when the person presses the site's own
 * Save / Bookmark, the post is saved to Fixnote too, if they switched that site on in the
 * extension's options (off by default). Listens in the capture phase, so the site's own handler
 * changing the button afterwards does not matter; nothing on the page is changed.
 */

let enabled = false
let config = DEFAULT_SITES

async function load() {
  const [{ social }, sitesRes] = await Promise.all([
    chrome.storage.sync.get('social'),
    chrome.runtime.sendMessage({ type: 'get-sites' }).catch(() => null) as Promise<Answer | null>,
  ])
  config = parseSites(sitesRes?.sites) ?? DEFAULT_SITES
  const rule = ruleFor(config, location.hostname)
  enabled = Boolean(
    sitesRes?.socialAllowed &&
      rule &&
      social &&
      typeof social === 'object' &&
      (social as Record<string, boolean>)[rule.id],
  )
}

void load()
// Settings changed in the options page take effect without reloading the tab.
chrome.storage.onChanged.addListener((changes, area) => {
  if ((area === 'sync' && 'social' in changes) || (area === 'local' && 'pairing' in changes))
    void load()
})

let last = 0
document.addEventListener(
  'click',
  (e) => {
    if (!enabled || !e.isTrusted || !(e.target instanceof Element)) return
    const rule = ruleFor(config, location.hostname)
    if (!rule) return
    const target = e.composedPath().find((node) => node instanceof Element)
    const button = saveButton(rule, target instanceof Element ? target : e.target)
    if (!button) return
    // One save per press (a double click, or a button inside a button).
    const now = Date.now()
    if (now - last < 800) return
    const post = postOf(rule, button, document)
    if (!postAddress(rule.id, new URL(post.url))) return
    last = now
    const message: Message = {
      type: 'social-save',
      source: rule.id,
      post,
    }
    void chrome.runtime.sendMessage(message).catch(() => undefined)
  },
  true,
)
