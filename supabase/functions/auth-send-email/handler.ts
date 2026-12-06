import {
  formatAuthAnomalyAlert,
  type HourlyAuthStats,
  isMajorProvider,
  MemoryShield,
  normalizeEmail,
  sendTelegramAlert,
  sha256Hex,
} from '../_shared/auth-guard.ts'
import { verifyStandardWebhook } from '../_shared/webhook.ts'

export type EmailLang = 'en' | 'ru' | 'es'

export interface OtpCheckResult {
  allowed: boolean
  reason?: string
  retry_after?: number
  next_cooldown?: number
  streak?: number
  stats?: HourlyAuthStats
}

export interface SendEmailHookDeps {
  hookSecret: string
  resendApiKey: string
  from: string
  checkAndRecord(params: {
    emailHash: string
    canonHash: string
    domainHash: string
    isExisting: boolean
    isMajorProvider: boolean
    lastSignInAt: string | null
  }): Promise<OtpCheckResult>
  alert?: (text: string) => Promise<void>
  fetch?: typeof fetch
  now?: () => number
  shield?: MemoryShield
}

const RESEND_URL = 'https://api.resend.com/emails'
const MAX_SHIELD_TTL_SEC = 120
const defaultShield = new MemoryShield()

function normalizeLang(raw: unknown): EmailLang {
  const code = typeof raw === 'string' ? raw.trim().slice(0, 2).toLowerCase() : ''
  if (code === 'ru' || code === 'es') return code
  return 'en'
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Matches supabase/templates/otp.html visual design in en/ru/es. */
export function buildOtpEmail(opts: { lang: EmailLang; token: string }): {
  subject: string
  html: string
  text: string
} {
  const safeToken = escapeHtml(opts.token)
  const copy =
    opts.lang === 'ru'
      ? {
          subject: 'Fixnote: код для входа',
          heading: 'Ваш код для входа',
          note: 'Код действует 10 минут. Если вы не запрашивали вход, просто проигнорируйте это письмо.',
        }
      : opts.lang === 'es'
        ? {
            subject: 'Fixnote: tu código de acceso',
            heading: 'Tu código de acceso',
            note: 'El código es válido durante 10 minutos. Si no lo pediste, ignora este correo.',
          }
        : {
            subject: 'Fixnote: your sign-in code',
            heading: 'Your sign-in code',
            note: "The code is valid for 10 minutes. If you didn't ask to sign in, you can ignore this email.",
          }

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:32px 16px;background:#fbfaf8;font-family:-apple-system,'Segoe UI',Inter,Arial,sans-serif;color:#2b2926">
    <div style="max-width:420px;margin:0 auto;background:#ffffff;border:1px solid #ece9e4;border-radius:14px;padding:28px">
      <p style="margin:0 0 20px;font-weight:600;font-size:15px">Fixnote</p>
      <h2 style="margin:0 0 12px;font-size:20px">${escapeHtml(copy.heading)}</h2>
      <p style="margin:0 0 20px;font-size:32px;letter-spacing:6px;font-weight:600">${safeToken}</p>
      <p style="margin:0;font-size:13px;color:#77726b">${escapeHtml(copy.note)}</p>
    </div>
  </body>
</html>`

  const text = `Fixnote\n\n${copy.heading}: ${opts.token}\n\n${copy.note}`
  return { subject: copy.subject, html, text }
}

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

function hookError(status: number, code: string) {
  return json({ error: { http_code: status, message: code } }, status)
}

function rejectionCode(
  reason: string | undefined,
  retryAfter: number,
): { status: number; code: string } {
  if (reason === 'suppressed') return { status: 403, code: 'otp_suppressed' }
  if (reason === 'frozen') return { status: 429, code: `otp_frozen:${retryAfter}` }
  if (reason === 'existing_budget' || reason === 'new_budget' || reason === 'domain_budget') {
    return { status: 429, code: `otp_budget:${retryAfter}` }
  }
  return { status: 429, code: `otp_cooldown:${retryAfter}` }
}

interface HookPayload {
  user?: {
    id?: string
    email?: string
    last_sign_in_at?: string | null
    email_confirmed_at?: string | null
    user_metadata?: { lang?: unknown }
  }
  email_data?: {
    token?: string
    token_new?: string
    email_action_type?: string
  }
}

export async function handle(req: Request, deps: SendEmailHookDeps): Promise<Response> {
  if (req.method !== 'POST') return hookError(405, 'method_not_allowed')

  const now = deps.now ? deps.now() : Date.now()
  const rawBody = await req.text()
  const valid = await verifyStandardWebhook(rawBody, req.headers, deps.hookSecret, now)
  if (!valid) return hookError(401, 'invalid_signature')

  let payload: HookPayload
  try {
    payload = JSON.parse(rawBody) as HookPayload
  } catch {
    return hookError(400, 'invalid_json')
  }

  const email = payload.user?.email?.trim() ?? ''
  const token = (payload.email_data?.token || payload.email_data?.token_new || '').trim()
  if (!email || !token) return hookError(400, 'missing_email_or_token')

  const norm = normalizeEmail(email)
  const [emailHash, canonHash, domainHash] = await Promise.all([
    sha256Hex(norm.lower),
    sha256Hex(norm.canonical),
    norm.domain ? sha256Hex(norm.domain) : Promise.resolve(''),
  ])

  const shield = deps.shield ?? defaultShield
  const shielded = shield.check(emailHash, now)
  if (shielded) {
    const { status, code } = rejectionCode(shielded.reason, shielded.retryAfter)
    return hookError(status, code)
  }

  const isExisting = Boolean(payload.user?.last_sign_in_at || payload.user?.email_confirmed_at)
  const check = await deps.checkAndRecord({
    emailHash,
    canonHash,
    domainHash,
    isExisting,
    isMajorProvider: isMajorProvider(norm.domain),
    lastSignInAt: payload.user?.last_sign_in_at ?? null,
  })

  if (check.stats?.should_alert && deps.alert) {
    const trigger = check.allowed ? 'volume' : (check.reason ?? 'blocked')
    await deps.alert(formatAuthAnomalyAlert(trigger, check.stats)).catch(() => undefined)
  }

  if (!check.allowed) {
    const retryAfter = Math.max(0, check.retry_after ?? 0)
    if (retryAfter > 0) {
      shield.block(
        emailHash,
        Math.min(retryAfter, MAX_SHIELD_TTL_SEC),
        check.reason ?? 'cooldown',
        now,
      )
    }
    const { status, code } = rejectionCode(check.reason, retryAfter)
    return hookError(status, code)
  }

  if (!deps.resendApiKey) return hookError(500, 'email_provider_unconfigured')

  const lang = normalizeLang(payload.user?.user_metadata?.lang)
  const mail = buildOtpEmail({ lang, token })
  const fetcher = deps.fetch ?? fetch
  const res = await fetcher(RESEND_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${deps.resendApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: deps.from,
      to: [email],
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    }),
  })

  if (!res.ok) return hookError(502, 'email_delivery_failed')
  return json({})
}

export function createTelegramAlerter(
  botToken: string | null,
  chatId: string | null,
): ((text: string) => Promise<void>) | undefined {
  if (!botToken || !chatId) return undefined
  return (text) => sendTelegramAlert(botToken, chatId, text)
}
