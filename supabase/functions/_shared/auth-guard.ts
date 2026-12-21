/**
 * Shared helpers for Auth OTP anti-spam, email canonicalization, in-memory flood shield,
 * and Telegram anomaly alerts (counts only — zero PII ever leaves the server).
 */

export interface NormalizedEmail {
  lower: string
  canonical: string
  domain: string
  isAlias: boolean
}

const MAJOR_PROVIDERS = new Set([
  'gmail.com',
  'googlemail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'yandex.ru',
  'yandex.com',
  'ya.ru',
  'mail.ru',
  'bk.ru',
  'inbox.ru',
  'list.ru',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'fastmail.com',
  'zoho.com',
  'aol.com',
  'gmx.com',
  'gmx.de',
  'web.de',
  'ukr.net',
  'rambler.ru',
])

const DISPOSABLE_DOMAINS = new Set([
  '10minutemail.com',
  '10minutemail.net',
  'burnermail.io',
  'dispostable.com',
  'emailondeck.com',
  'fakeinbox.com',
  'getairmail.com',
  'getnada.com',
  'grr.la',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.info',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'maildrop.cc',
  'mailinator.com',
  'mailnesia.com',
  'mintemail.com',
  'mohmal.com',
  'pokemail.net',
  'sharklasers.com',
  'spam4.me',
  'temp-mail.io',
  'temp-mail.org',
  'tempmail.com',
  'tempmail.net',
  'tempmailo.com',
  'throwawaymail.com',
  'trashmail.com',
  'trashmail.me',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
])

export function normalizeEmail(raw: string): NormalizedEmail {
  const lower = raw.trim().toLowerCase()
  const at = lower.lastIndexOf('@')
  if (at <= 0 || at === lower.length - 1) {
    return { lower, canonical: lower, domain: '', isAlias: false }
  }
  let local = lower.slice(0, at)
  let domain = lower.slice(at + 1)

  if (domain === 'googlemail.com') domain = 'gmail.com'
  const plus = local.indexOf('+')
  if (plus > 0) local = local.slice(0, plus)
  if (domain === 'gmail.com') local = local.replace(/\./g, '')

  const canonical = `${local}@${domain}`
  return { lower, canonical, domain, isAlias: canonical !== lower }
}

export const isMajorProvider = (domain: string): boolean => MAJOR_PROVIDERS.has(domain)

export function isDisposableDomain(domain: string): boolean {
  let host = domain.trim().toLowerCase().replace(/\.+$/, '')
  while (host) {
    if (DISPOSABLE_DOMAINS.has(host)) return true
    const dot = host.indexOf('.')
    if (dot === -1) break
    host = host.slice(dot + 1)
  }
  return false
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  let hex = ''
  for (const b of new Uint8Array(digest)) hex += b.toString(16).padStart(2, '0')
  return hex
}

/**
 * Bounded per-isolate in-memory shield so flood retries during an active cooldown or freeze
 * never hit Postgres at all.
 */
export class MemoryShield {
  private readonly entries = new Map<string, { until: number; reason: string; blockedAt: number }>()
  private readonly maxEntries: number
  constructor(maxEntries = 2000) {
    this.maxEntries = maxEntries
  }

  check(
    key: string,
    now: number,
    lastSignInMs?: number | null,
  ): { retryAfter: number; reason: string } | null {
    const hit = this.entries.get(key)
    if (!hit) return null
    if (hit.until <= now) {
      this.entries.delete(key)
      return null
    }
    if (
      hit.reason !== 'suppressed' &&
      typeof lastSignInMs === 'number' &&
      Number.isFinite(lastSignInMs) &&
      lastSignInMs > hit.blockedAt
    ) {
      this.entries.delete(key)
      return null
    }
    return { retryAfter: Math.max(1, Math.ceil((hit.until - now) / 1000)), reason: hit.reason }
  }

  block(key: string, retryAfterSec: number, reason: string, now: number) {
    if (retryAfterSec <= 0) return
    this.entries.set(key, { until: now + retryAfterSec * 1000, reason, blockedAt: now })
    if (this.entries.size > this.maxEntries) {
      for (const [k, v] of this.entries) {
        if (v.until <= now) this.entries.delete(k)
      }
      if (this.entries.size > this.maxEntries) {
        const oldest = this.entries.keys().next().value
        if (oldest !== undefined) this.entries.delete(oldest)
      }
    }
  }

  clear() {
    this.entries.clear()
  }
}

export interface HourlyAuthStats {
  should_alert?: boolean
  sent_existing?: number
  sent_new?: number
  blocked_cooldown?: number
  blocked_streak?: number
  blocked_budget?: number
  blocked_suppressed?: number
  blocked_disposable?: number
  bounces?: number
  complaints?: number
}

/** Formats a PII-free anomaly alert for the metrics Telegram chat. */
export function formatAuthAnomalyAlert(trigger: string, stats: HourlyAuthStats): string {
  const sentExisting = stats.sent_existing ?? 0
  const sentNew = stats.sent_new ?? 0
  const blocked =
    (stats.blocked_cooldown ?? 0) +
    (stats.blocked_streak ?? 0) +
    (stats.blocked_budget ?? 0) +
    (stats.blocked_suppressed ?? 0) +
    (stats.blocked_disposable ?? 0)
  const details: string[] = []
  if (stats.blocked_cooldown) details.push(`cooldown ${stats.blocked_cooldown}`)
  if (stats.blocked_streak) details.push(`freeze ${stats.blocked_streak}`)
  if (stats.blocked_budget) details.push(`budget ${stats.blocked_budget}`)
  if (stats.blocked_disposable) details.push(`disposable ${stats.blocked_disposable}`)
  if (stats.blocked_suppressed) details.push(`suppressed ${stats.blocked_suppressed}`)
  if (stats.bounces) details.push(`bounce ${stats.bounces}`)
  if (stats.complaints) details.push(`spam ${stats.complaints}`)

  return [
    `⚠️ Fixnote Auth · аномалия за час (${trigger})`,
    `Отправлено OTP: ${sentExisting + sentNew} (сущ. ${sentExisting} / нов. ${sentNew})`,
    `Заблокировано: ${blocked}${details.length ? ` (${details.join(', ')})` : ''}`,
  ].join('\n')
}

export async function sendTelegramAlert(
  botToken: string | null,
  chatId: string | null,
  text: string,
  fetcher: typeof fetch = fetch,
  timeoutMs = 2500,
): Promise<void> {
  if (!botToken || !chatId) return
  try {
    await fetcher(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      ...(timeoutMs > 0 ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    })
  } catch {
    // Alerts are best-effort and never break auth.
  }
}
