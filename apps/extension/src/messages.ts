import type { LinkPayload, Pairing } from './api'
import { isArticle } from './article'
import { webUrl } from './extract'
import { DEFAULT_SITES, ruleFor, type SavedPost } from './sites'

/** What the content scripts and the options page ask the service worker. */
export type Message =
  | { type: 'save'; link: LinkPayload; tabId?: number }
  | { type: 'social-save'; source: string; post: SavedPost }
  | { type: 'get-sites' }
  | { type: 'unpair' }
  | { type: 'status' }

export interface Answer {
  ok: boolean
  partial?: boolean
  textOnly?: boolean
  socialAllowed?: boolean
  pairing?: Pick<Pairing, 'label' | 'pro'> | null
  sites?: unknown
  error?: string
}

export function isExtensionMessage(value: unknown): value is Message {
  if (typeof value !== 'object' || value === null || !('type' in value)) return false
  const t = (value as { type?: unknown }).type
  if (t === 'save' || t === 'social-save') {
    const data = value as Record<string, unknown>
    if (t === 'save' && data.tabId !== undefined && !Number.isSafeInteger(data.tabId)) return false
    const item = data[t === 'save' ? 'link' : 'post']
    if (
      !item ||
      typeof item !== 'object' ||
      !('url' in item) ||
      typeof item.url !== 'string' ||
      !webUrl(item.url)
    )
      return false
    for (const [k, v] of Object.entries(item)) {
      if (k === 'article' ? !isArticle(v) : typeof v !== 'string') return false
    }
    return t === 'save' || typeof data.source === 'string'
  }
  return t === 'unpair' || t === 'status' || t === 'get-sites'
}

export interface SenderLike {
  id?: string
  tab?: { url?: string }
  url?: string
}

/**
 * Validates runtime message senders:
 * - Always requires `sender.id === runtimeId` (rejects external extensions/pages).
 * - Content-script `social-save` messages must come from an HTTPS tab.
 * - Privileged messages (`status`, `unpair`, etc.) are restricted to extension pages (never web tabs):
 *   either no `sender.tab` (popup/embedded options) or an extension-origin tab (`chrome-extension://<id>/`).
 */
export function isAllowedSender(
  message: Message,
  sender: SenderLike,
  runtimeId: string,
  extensionOrigin: string,
): boolean {
  if (!runtimeId || sender.id !== runtimeId) return false
  if (message.type === 'social-save') {
    const url = sender.url ?? sender.tab?.url ?? ''
    if (!sender.tab || !webUrl(url) || !url.startsWith('https://') || !webUrl(message.post.url))
      return false
    const rule = ruleFor(DEFAULT_SITES, new URL(url).hostname)
    const post = new URL(message.post.url)
    return (
      rule?.id === message.source &&
      post.protocol === 'https:' &&
      rule.hosts.includes(post.hostname)
    )
  }
  if (message.type === 'get-sites') {
    if (!sender.tab && !sender.url) return true
    const url = sender.url ?? sender.tab?.url ?? ''
    return (
      (Boolean(extensionOrigin) && url.startsWith(extensionOrigin)) ||
      (Boolean(sender.tab) && webUrl(url) && url.startsWith('https://'))
    )
  }
  if (!sender.tab && !sender.url) return true
  const pageUrl = sender.url ?? sender.tab?.url ?? ''
  return Boolean(extensionOrigin) && pageUrl.startsWith(extensionOrigin)
}

/** A text from _locales in the browser's language (en, ru, es). */
export const msg = (name: string, sub?: string) => chrome.i18n.getMessage(name, sub) || name

/** "Chrome on Windows": the label the app shows for this connection. */
export function browserLabel(): string {
  const ua = navigator.userAgent
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /YaBrowser\//.test(ua)
        ? 'Yandex Browser'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Vivaldi\//.test(ua)
            ? 'Vivaldi'
            : 'brave' in navigator
              ? 'Brave'
              : /Safari\//.test(ua) && !/Chrom/.test(ua)
                ? 'Safari'
                : 'Chrome'
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Mac OS X/.test(ua)
        ? 'macOS'
        : /Android/.test(ua)
          ? 'Android'
          : /Linux/.test(ua)
            ? 'Linux'
            : ''
  return os ? `${browser} · ${os}` : browser
}
