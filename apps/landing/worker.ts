/**
 * Minimal Cloudflare Worker for fixnote.space static assets + cookieless PostHog EU proxy (/e).
 *
 * All static routes (including _redirects) are served directly by Cloudflare Assets without
 * invoking this Worker (see `run_worker_first: ["/e"]` in wrangler.jsonc). Only POST /e runs here:
 * - Validates same-origin and event whitelist (prevents third-party spam).
 * - Derives an anonymous daily-rotating distinct_id from SHA-256(salt + UTC date + IP + UA),
 *   so same-day multi-page funnels work in PostHog with zero cookies, zero localStorage, and
 *   zero cross-day tracking. Raw IP is never sent to PostHog.
 * - Forwards to PostHog EU (`eu.i.posthog.com/capture/`) with `$process_person_profile: false`.
 *
 * Required Wrangler secret (in apps/landing):
 *   npx wrangler secret put POSTHOG_API_KEY
 * Optional Wrangler secret (random string for daily hash salting; defaults to API key):
 *   npx wrangler secret put POSTHOG_HASH_SALT
 */

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> }
  POSTHOG_API_KEY?: string
  POSTHOG_HOST?: string
  POSTHOG_HASH_SALT?: string
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void
}

interface IncomingEvent {
  event?: unknown
  properties?: unknown
}

const ALLOWED_EVENTS = new Set([
  '$pageview',
  'download_click',
  'download_page_click',
  'open_web_app',
  'pricing_toggle',
])

const ALLOWED_HOSTS = new Set(['fixnote.space', 'www.fixnote.space', 'localhost', '127.0.0.1'])

const BOT_RE =
  /bot|crawler|spider|slurp|mediapartners|facebookexternalhit|bingpreview|headlesschrome|phantomjs|puppeteer|playwright|wget|curl|python-requests|go-http-client|bytespider|gptbot|claudebot|amazonbot|petalbot|semrush|ahrefs|mj12bot|dotbot|yandexbot|duckduckbot/i

const MAX_BODY_BYTES = 4096

async function dailyDistinctId(salt: string, ip: string, ua: string): Promise<string> {
  const day = new Date().toISOString().slice(0, 10)
  const data = new TextEncoder().encode(`${salt}|${day}|${ip}|${ua}`)
  const hash = await crypto.subtle.digest('SHA-256', data)
  const bytes = new Uint8Array(hash)
  let hex = ''
  for (let i = 0; i < 16; i++) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, '0')
  }
  return `anon_${hex}`
}

function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get('origin') || request.headers.get('referer')
  if (!origin) return false
  try {
    return ALLOWED_HOSTS.has(new URL(origin).hostname)
  } catch {
    return false
  }
}

function sanitizeProperties(raw: unknown): Record<string, string | number | boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string | number | boolean> = {}
  let count = 0
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 20) break
    if (k.length > 64) continue
    if (typeof v === 'string') {
      out[k] = v.slice(0, 512)
      count++
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v
      count++
    } else if (typeof v === 'boolean') {
      out[k] = v
      count++
    }
  }
  return out
}

async function handleEvent(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405 })
  const apiKey = env.POSTHOG_API_KEY?.trim()
  if (!apiKey) return new Response(null, { status: 204 })
  if (!isAllowedOrigin(request)) return new Response(null, { status: 204 })

  const ua = request.headers.get('user-agent') ?? ''
  if (!ua || BOT_RE.test(ua)) return new Response(null, { status: 204 })

  const len = Number(request.headers.get('content-length') ?? '0')
  if (len > MAX_BODY_BYTES) return new Response(null, { status: 413 })

  let body: IncomingEvent
  try {
    const text = await request.text()
    if (text.length > MAX_BODY_BYTES) return new Response(null, { status: 413 })
    body = JSON.parse(text) as IncomingEvent
  } catch {
    return new Response(null, { status: 400 })
  }

  if (typeof body.event !== 'string' || !ALLOWED_EVENTS.has(body.event)) {
    return new Response(null, { status: 204 })
  }

  const ip = request.headers.get('cf-connecting-ip') ?? ''
  const salt = env.POSTHOG_HASH_SALT?.trim() || apiKey
  const distinctId = await dailyDistinctId(salt, ip, ua)
  const cf = (request as Request & { cf?: { country?: string; continent?: string } }).cf

  const properties: Record<string, unknown> = {
    ...sanitizeProperties(body.properties),
    $process_person_profile: false,
    $lib: 'fixnote-beacon',
    $raw_user_agent: ua.slice(0, 300),
    $ip: null,
  }
  if (cf?.country) properties.$geoip_country_code = cf.country
  if (cf?.continent) properties.$geoip_continent_code = cf.continent

  const host = (env.POSTHOG_HOST?.trim() || 'https://eu.i.posthog.com').replace(/\/$/, '')
  const payload = JSON.stringify({
    api_key: apiKey,
    event: body.event,
    distinct_id: distinctId,
    properties,
    timestamp: new Date().toISOString(),
  })

  ctx.waitUntil(
    fetch(`${host}/capture/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    }).catch(() => undefined),
  )

  return new Response(null, { status: 204 })
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === '/e') return handleEvent(request, env, ctx)
    return env.ASSETS.fetch(request)
  },
}
