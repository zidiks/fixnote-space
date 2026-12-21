import {
  formatAuthAnomalyAlert,
  type HourlyAuthStats,
  isDisposableDomain,
  isMajorProvider,
  normalizeEmail,
  sendTelegramAlert,
  sha256Hex,
} from '../_shared/auth-guard.ts'
import { verifyStandardWebhook } from '../_shared/webhook.ts'

export interface SignupCheckResult {
  allowed: boolean
  reason?: string
  retry_after?: number
  stats?: HourlyAuthStats
}

export interface BeforeSignupDeps {
  hookSecret: string
  /** Optional DB-backed disposable domain check (`is_disposable_domain` RPC). */
  isDisposableDomain?(domain: string): Promise<boolean>
  checkSignup(params: {
    emailHash: string
    canonHash: string
    domainHash: string
    isMajorProvider: boolean
    isDisposable: boolean
  }): Promise<SignupCheckResult>
  alert?: (text: string) => Promise<void>
  now?: () => number
}

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

function reject(status: number, code: string) {
  return json({ error: { http_code: status, message: code } }, status)
}

interface BeforeSignupPayload {
  user?: {
    email?: string
  }
}

function waitUntil(p: Promise<unknown>): void {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (task: Promise<unknown>) => void } })
    .EdgeRuntime
  if (typeof rt?.waitUntil === 'function') {
    rt.waitUntil(p.catch(() => undefined))
  } else {
    void p.catch(() => undefined)
  }
}

export async function handle(req: Request, deps: BeforeSignupDeps): Promise<Response> {
  if (req.method !== 'POST') return reject(405, 'method_not_allowed')

  const now = deps.now ? deps.now() : Date.now()
  const rawBody = await req.text()
  const valid = await verifyStandardWebhook(rawBody, req.headers, deps.hookSecret, now)
  if (!valid) return reject(401, 'invalid_signature')

  let payload: BeforeSignupPayload
  try {
    payload = JSON.parse(rawBody) as BeforeSignupPayload
  } catch {
    return reject(400, 'invalid_json')
  }

  const email = payload.user?.email?.trim() ?? ''
  if (!email) return json({})

  const norm = normalizeEmail(email)
  const [emailHash, canonHash, domainHash, dbDisposable] = await Promise.all([
    sha256Hex(norm.lower),
    sha256Hex(norm.canonical),
    norm.domain ? sha256Hex(norm.domain) : Promise.resolve(''),
    norm.domain && deps.isDisposableDomain
      ? deps.isDisposableDomain(norm.domain).catch(() => false)
      : Promise.resolve(false),
  ])

  const check = await deps.checkSignup({
    emailHash,
    canonHash,
    domainHash,
    isMajorProvider: isMajorProvider(norm.domain),
    isDisposable: isDisposableDomain(norm.domain) || dbDisposable,
  })

  if (check.stats?.should_alert && deps.alert) {
    waitUntil(
      deps
        .alert(formatAuthAnomalyAlert(check.reason ?? 'signup_blocked', check.stats))
        .catch(() => undefined),
    )
  }

  if (!check.allowed) {
    const retry = Math.max(0, check.retry_after ?? 0)
    if (check.reason === 'disposable') return reject(403, 'otp_disposable')
    if (check.reason === 'suppressed') return reject(403, 'otp_suppressed')
    if (check.reason === 'frozen') return reject(429, `otp_frozen:${retry}`)
    return reject(429, `otp_budget:${retry}`)
  }

  return json({})
}

export function createTelegramAlerter(
  botToken: string | null,
  chatId: string | null,
): ((text: string) => Promise<void>) | undefined {
  if (!botToken || !chatId) return undefined
  return (text) => sendTelegramAlert(botToken, chatId, text)
}
