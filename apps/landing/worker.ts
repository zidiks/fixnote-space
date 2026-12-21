// Only POST /e reaches this Worker. Configure POSTHOG_API_KEY as a Wrangler secret.
// No request headers, visitor IPs, raw URLs or client-supplied PostHog overrides forwarded.
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> }
  POSTHOG_API_KEY?: string
  POSTHOG_HOST?: string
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
  'page_summary',
  'faq_open',
  'demo_click',
  'outbound_click',
  'navigation_click',
])

const ALLOWED_HOSTS = new Set(['fixnote.space', 'www.fixnote.space', 'localhost', '127.0.0.1'])

const BOT_RE =
  /bot|crawler|spider|slurp|mediapartners|facebookexternalhit|bingpreview|headlesschrome|phantomjs|puppeteer|playwright|wget|curl|python-requests|go-http-client|bytespider|gptbot|claudebot|amazonbot|petalbot|semrush|ahrefs|mj12bot|dotbot|yandexbot|duckduckbot/i

const MAX_BODY_BYTES = 4096

function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get('origin') || request.headers.get('referer')
  if (!origin) return false
  try {
    return (
      new URL(origin).origin === new URL(request.url).origin &&
      ALLOWED_HOSTS.has(new URL(origin).hostname)
    )
  } catch {
    return false
  }
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const sections = [
  'intro',
  'experience',
  'voice',
  'tidy',
  'recall',
  'integrations',
  'privacy',
  'pricing',
  'faq',
  'closing',
]

function sanitizeProperties(event: string, raw: unknown) {
  if (!raw || typeof raw !== 'object') return null
  const p = raw as Record<string, unknown>
  const valid = (key: string, re: RegExp) => typeof p[key] === 'string' && re.test(p[key])
  if (!valid('session', uuid) || !valid('view', uuid) || !valid('path', /^\/[a-z0-9_/-]{0,160}$/i))
    return null
  const result: Record<string, unknown> = {
    view: p.view,
    $pathname: p.path,
    $current_url: 'https://fixnote.space' + p.path,
  }
  const copy = (key: string, re: RegExp) => {
    if (valid(key, re)) result[key] = p[key]
  }
  copy('lang', /^(en|ru|es)$/)
  copy('device', /^(mobile|tablet|desktop)$/)
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign']) copy(key, /^[a-z0-9_-]{1,48}$/i)
  if (event === '$pageview') copy('source', /^[a-z0-9.-]{1,100}$/i)
  if (event === 'pricing_toggle') copy('plan', /^(monthly|yearly)$/)
  if (event === 'download_click') copy('platform', /^(windows|mac-arm|mac-intel)$/)
  if (event.endsWith('_click') || event === 'open_web_app') copy('cta_id', /^[a-z0-9_-]{1,40}$/i)
  const count = (key: string, max: number) => {
    const value = p[key]
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0)
      result[key] = Math.min(value, max)
  }
  if (event === 'faq_open') count('question', 100)
  if (event === 'page_summary') {
    count('scroll_depth', 100)
    count('sections_seen', sections.length)
    count('interactions', 10000)
    for (const key of [
      'active_seconds',
      'visible_seconds',
      'elapsed_seconds',
      ...sections.map((s) => 'sec_' + s),
    ])
      count(key, 86400)
  }
  return { distinctId: 'tab_' + p.session, result }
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
    if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
      return new Response(null, { status: 413 })
    }
    body = JSON.parse(text) as IncomingEvent
  } catch {
    return new Response(null, { status: 400 })
  }

  if (!body || typeof body.event !== 'string' || !ALLOWED_EVENTS.has(body.event)) {
    return new Response(null, { status: 204 })
  }

  const clean = sanitizeProperties(body.event, body.properties)
  if (!clean) return new Response(null, { status: 400 })
  const cf = (request as Request & { cf?: { country?: string; continent?: string } }).cf
  const properties = {
    ...clean.result,
    $process_person_profile: false,
    $lib: 'fixnote-beacon',
    $geoip_disable: true,
    $ip: null,
    visitor_country: cf?.country || 'unknown',
    visitor_continent: cf?.continent || 'unknown',
  }

  const host = (env.POSTHOG_HOST?.trim() || 'https://eu.i.posthog.com').replace(/\/$/, '')
  const payload = JSON.stringify({
    api_key: apiKey,
    event: body.event,
    distinct_id: clean.distinctId,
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
