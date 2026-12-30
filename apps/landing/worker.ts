// Installer redirects and the POST /e event proxy. Configure POSTHOG_API_KEY as a Wrangler secret.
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
  /bot|crawler|spider|slurp|mediapartners|facebookexternalhit|bingpreview|wget|curl|python-requests|go-http-client|bytespider|gptbot|claudebot|amazonbot|petalbot|semrush|ahrefs|mj12bot|dotbot|yandexbot|duckduckbot/i

const AUTOMATION_RE = /headlesschrome|phantomjs|puppeteer|playwright/i

const installers = new Map([
  ['/download/windows', 'FixNote-Windows-x64-setup.exe'],
  ['/download/mac-arm', 'FixNote-macOS-arm64.dmg'],
  ['/download/mac-intel', 'FixNote-macOS-x64.dmg'],
])

// 302 is reserved for likely user-initiated downloads on the site. Other browsers
// still get the installer, but their 307 responses stay out of the site digest.
function installer(
  request: Request,
  platform: string,
  file: string,
  env: Env,
  ctx: ExecutionContext,
) {
  const h = request.headers
  const headers = new Headers({ 'Cache-Control': 'private, no-store' })
  const ua = h.get('user-agent')?.trim()
  if (!ua || BOT_RE.test(ua)) return new Response(null, { status: 403, headers })
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    headers.set('Allow', 'GET, HEAD')
    return new Response(null, { status: 405, headers })
  }
  const referer = h.get('referer')
  const origin = new URL(request.url).origin
  const sameSite =
    referer &&
    URL.canParse(referer) &&
    origin === 'https://fixnote.space' &&
    new URL(referer).origin === origin
  const prefetch = ['purpose', 'sec-purpose', 'x-purpose', 'x-moz'].some((key) =>
    /prefetch|prerender/i.test(h.get(key) ?? ''),
  )
  const chrome = ua.match(/(?:Chrome|Chromium|CriOS)\/(\d+)/i)
  const safari =
    /Version\/[\d.]+.*Safari\//i.test(ua) && !chrome && !/Android|FxiOS|Edg|OPR|Opera/i.test(ua)
  const fromSite =
    request.method === 'GET' &&
    sameSite &&
    h.get('sec-fetch-site') === 'same-origin' &&
    h.get('sec-fetch-mode') === 'navigate' &&
    !prefetch &&
    !AUTOMATION_RE.test(ua) &&
    (!chrome || Number(chrome[1]) >= 90) &&
    (safari || h.get('sec-fetch-user') === '?1')
  if (fromSite) {
    const apiKey = env.POSTHOG_API_KEY?.trim()
    if (apiKey) {
      const cf = (request as Request & { cf?: { country?: string; continent?: string } }).cf
      const host = (env.POSTHOG_HOST?.trim() || 'https://eu.i.posthog.com').replace(/\/$/, '')
      const payload = JSON.stringify({
        api_key: apiKey,
        event: 'installer_download',
        distinct_id: 'fixnote-installer-v1',
        properties: {
          $process_person_profile: false,
          $geoip_disable: true,
          $ip: null,
          $lib: 'fixnote-worker',
          $host: 'fixnote.space',
          $pathname: `/download/${platform}`,
          $current_url: `https://fixnote.space/download/${platform}`,
          platform,
          visitor_country: cf?.country || 'unknown',
          visitor_continent: cf?.continent || 'unknown',
        },
        timestamp: new Date().toISOString(),
      })
      ctx.waitUntil?.(
        fetch(`${host}/capture/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
        }).catch(() => undefined),
      )
    }
  }
  headers.set(
    'Location',
    'https://github.com/zidiks/fixnote-space/releases/latest/download/' + file,
  )
  return new Response(null, { status: fromSite ? 302 : 307, headers })
}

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
const uuidv7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const handoffId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const DEVICE_TYPE: Record<string, string> = {
  desktop: 'Desktop',
  mobile: 'Mobile',
  tablet: 'Tablet',
}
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
  const visitor =
    p.visitor === undefined
      ? undefined
      : valid('visitor', handoffId) && p.visitor !== p.view
        ? (p.visitor as string)
        : null
  if (visitor === null) return null
  const result: Record<string, unknown> = {
    session: p.session,
    ...(uuidv7.test(p.session as string) ? { $session_id: p.session } : {}),
    view: p.view,
    $host: 'fixnote.space',
    $pathname: p.path,
    $current_url: 'https://fixnote.space' + p.path,
  }
  if (p.handoff !== undefined) {
    if (
      event !== 'open_web_app' ||
      !valid('handoff', handoffId) ||
      p.handoff === p.session ||
      p.handoff === p.view ||
      p.handoff === visitor
    )
      return null
    result.handoff = p.handoff
  }
  const copy = (key: string, re: RegExp) => {
    if (valid(key, re)) result[key] = p[key]
  }
  copy('lang', /^(en|ru|es)$/)
  if (typeof result.lang === 'string') result.$locale = result.lang
  copy('device', /^(mobile|tablet|desktop)$/)
  if (typeof result.device === 'string' && DEVICE_TYPE[result.device]) {
    result.$device_type = DEVICE_TYPE[result.device]
  }
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign']) copy(key, /^[a-z0-9_-]{1,48}$/i)
  if (event === '$pageview') {
    copy('source', /^[a-z0-9.-]{1,100}$/i)
    if (
      typeof result.source === 'string' &&
      result.source !== 'direct' &&
      result.source !== 'internal'
    ) {
      result.$referring_domain = result.source
    }
  }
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
  return { distinctId: visitor ? 'user_' + visitor : 'tab_' + p.session, result }
}

async function handleEvent(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405 })
  const apiKey = env.POSTHOG_API_KEY?.trim()
  if (!apiKey) return new Response(null, { status: 204 })
  if (!isAllowedOrigin(request)) return new Response(null, { status: 204 })

  const ua = request.headers.get('user-agent') ?? ''
  if (!ua || BOT_RE.test(ua) || AUTOMATION_RE.test(ua)) return new Response(null, { status: 204 })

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
  const country = cf?.country || 'unknown'
  const continent = cf?.continent || 'unknown'
  const personProps =
    body.event === '$pageview'
      ? {
          $set: {
            ...(clean.result.lang ? { lang: clean.result.lang } : {}),
            ...(clean.result.device ? { device: clean.result.device } : {}),
            visitor_country: country,
            visitor_continent: continent,
            last_landing_path: clean.result.$pathname,
          },
          $set_once: {
            initial_landing_path: clean.result.$pathname,
            ...(clean.result.source ? { initial_source: clean.result.source } : {}),
            ...(clean.result.utm_source ? { initial_utm_source: clean.result.utm_source } : {}),
            ...(clean.result.utm_medium ? { initial_utm_medium: clean.result.utm_medium } : {}),
            ...(clean.result.utm_campaign
              ? { initial_utm_campaign: clean.result.utm_campaign }
              : {}),
            initial_country: country,
            first_surface: 'landing',
          },
        }
      : {}
  const properties = {
    ...clean.result,
    ...personProps,
    $process_person_profile: true,
    $lib: 'fixnote-beacon',
    $geoip_disable: true,
    $ip: null,
    visitor_country: country,
    visitor_continent: continent,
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
    const file = installers.get(url.pathname)
    if (file) {
      const platform = url.pathname.replace('/download/', '')
      return Promise.resolve(installer(request, platform, file, env, ctx))
    }
    return env.ASSETS.fetch(request)
  },
}
