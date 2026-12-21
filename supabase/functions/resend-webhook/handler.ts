import {
  formatAuthAnomalyAlert,
  type HourlyAuthStats,
  normalizeEmail,
  sendTelegramAlert,
  sha256Hex,
} from '../_shared/auth-guard.ts'
import { verifyStandardWebhook } from '../_shared/webhook.ts'

export interface ResendWebhookDeps {
  webhookSecret: string
  /** Returns true if this svix-id has not been processed before (optional in unit tests). */
  claimEvent?(svixId: string): Promise<boolean>
  recordSuppression(
    emailHash: string,
    reason: 'bounce' | 'complaint',
  ): Promise<{ stats?: HourlyAuthStats }>
  alert?: (text: string) => Promise<void>
  now?: () => number
}

interface ResendEvent {
  type?: string
  data?: {
    to?: string[] | string
    bounce?: { type?: string }
  }
}

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

function extractEmailAddress(raw: string): string {
  const angle = raw.match(/<([^<>]+)>/)
  return (angle ? angle[1] : raw).trim()
}

export async function handle(req: Request, deps: ResendWebhookDeps): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const now = deps.now ? deps.now() : Date.now()
  const rawBody = await req.text()
  const valid = await verifyStandardWebhook(rawBody, req.headers, deps.webhookSecret, now)
  if (!valid) return json({ error: 'Invalid signature' }, 401)

  const svixId = (req.headers.get('svix-id') ?? req.headers.get('webhook-id') ?? '').trim()
  if (deps.claimEvent && svixId) {
    const claimed = await deps.claimEvent(svixId)
    if (!claimed) return json({ ok: true, duplicate: true })
  }

  let event: ResendEvent
  try {
    event = JSON.parse(rawBody) as ResendEvent
  } catch {
    return json({ error: 'Invalid JSON' }, 400)
  }

  const type = event.type ?? ''
  if (type !== 'email.bounced' && type !== 'email.complained') {
    return json({ ok: true, ignored: true })
  }

  // Only suppress permanent (hard) bounces; transient/soft bounces recover on their own.
  if (type === 'email.bounced') {
    const bounceType = (event.data?.bounce?.type ?? '').toLowerCase()
    if (bounceType && bounceType !== 'permanent') {
      return json({ ok: true, ignored: 'transient_bounce' })
    }
  }

  const rawTo = event.data?.to
  const recipients = Array.isArray(rawTo) ? rawTo : typeof rawTo === 'string' ? [rawTo] : []
  const reason: 'bounce' | 'complaint' = type === 'email.complained' ? 'complaint' : 'bounce'

  let alertStats: HourlyAuthStats | null = null
  for (const rawAddr of recipients) {
    const addr = extractEmailAddress(rawAddr)
    const norm = normalizeEmail(addr)
    if (!norm.lower || !norm.domain) continue
    const lowerHash = await sha256Hex(norm.lower)
    const res = await deps.recordSuppression(lowerHash, reason)
    if (res.stats?.should_alert) alertStats = res.stats
    if (norm.canonical && norm.canonical !== norm.lower) {
      const canonHash = await sha256Hex(norm.canonical)
      const cres = await deps.recordSuppression(canonHash, reason)
      if (cres.stats?.should_alert) alertStats = cres.stats
    }
  }

  if (alertStats && deps.alert) {
    await deps.alert(formatAuthAnomalyAlert(reason, alertStats)).catch(() => undefined)
  }

  return json({ ok: true, suppressed: recipients.length })
}

export function createTelegramAlerter(
  botToken: string | null,
  chatId: string | null,
): ((text: string) => Promise<void>) | undefined {
  if (!botToken || !chatId) return undefined
  return (text) => sendTelegramAlert(botToken, chatId, text)
}
