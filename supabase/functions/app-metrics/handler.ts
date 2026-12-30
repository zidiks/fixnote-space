import {
  type AppBrowser,
  type AppDeviceType,
  type AppOs,
  isUuidV7,
  sanitizeErrorMessage,
  sanitizeStackFilename,
  validBatch,
} from '../_shared/app-metrics.ts'

const POSTHOG_OS: Record<AppOs, string | undefined> = {
  macos: 'Mac OS X',
  windows: 'Windows',
  linux: 'Linux',
  ios: 'iOS',
  android: 'Android',
  unknown: undefined,
}

const POSTHOG_DEVICE: Record<AppDeviceType, string> = {
  desktop: 'Desktop',
  mobile: 'Mobile',
  tablet: 'Tablet',
}

const POSTHOG_BROWSER: Record<AppBrowser, string> = {
  chrome: 'Chrome',
  safari: 'Safari',
  firefox: 'Firefox',
  edge: 'Microsoft Edge',
  webkit: 'WebKit',
  webview2: 'WebView2',
  other: 'Other',
}

function screenContext(
  platform: 'web' | 'desktop',
  screen?: string,
  section?: string,
): Record<string, string> {
  const host = platform === 'desktop' ? 'desktop.fixnote.space' : 'app.fixnote.space'
  const screenName = section ? `settings/${section}` : screen || undefined
  const pathname = section ? `/settings/${section}` : screen ? `/${screen}` : '/'
  return {
    $host: host,
    $pathname: pathname,
    $current_url: `https://${host}${pathname}`,
    ...(screenName ? { $screen_name: screenName } : {}),
  }
}

const origins = new Set([
  'https://app.fixnote.space',
  'tauri://localhost',
  'https://tauri.localhost',
  'http://tauri.localhost',
])
const maxBytes = 32768

// Bound the bytes actually read, even when Content-Length is absent or inaccurate.
async function readBody(body: ReadableStream<Uint8Array>): Promise<unknown> {
  const buffer = new Uint8Array(maxBytes)
  let size = 0
  for await (const chunk of body) {
    if (size + chunk.length > maxBytes) return undefined
    buffer.set(chunk, size)
    size += chunk.length
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size)))
}

type Options = {
  token?: string
  project?: string
  send?: (url: string, init: RequestInit) => Promise<Response>
  now?: () => number
}

export function createHandler({ token, project, send = fetch, now = Date.now }: Options) {
  // Best-effort per-isolate limits. Fixed counters indexed by a random session prefix
  // expire each minute. We keep no IP addresses, request headers or session IDs.
  const counts = new Uint16Array(65536)
  let reset = 0
  let requests = 0
  let events = 0

  return async (req: Request) => {
    const origin = req.headers.get('origin')
    if (!origin || !origins.has(origin)) return new Response(null, { status: 403 })
    const reply = (status: number) =>
      new Response(null, {
        status,
        headers: {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          'Access-Control-Max-Age': '600',
          'Cache-Control': 'no-store',
          Vary: 'Origin',
        },
      })
    if (req.method === 'OPTIONS') return reply(204)
    if (req.method !== 'POST') return reply(405)
    if (!token?.startsWith('phc_') || project !== '381138') return reply(503)
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return reply(415)
    if (!req.body) return reply(400)
    if (Number(req.headers.get('content-length')) > maxBytes) return reply(413)

    const received = now()
    if (received >= reset) {
      reset = received + 60_000
      counts.fill(0)
      requests = 0
      events = 0
    }
    if (++requests > 1200) return reply(429)
    let data: unknown
    try {
      data = await readBody(req.body)
    } catch {
      return reply(400)
    }
    if (data === undefined) return reply(413)
    if (!validBatch(data)) return reply(400)
    const slot = Number.parseInt(data.session.slice(0, 4), 16)
    const errorCount = data.errors?.length ?? 0
    const size = data.events.length + errorCount
    if (counts[slot] + size > 180 || events + size > 3000) return reply(429)
    counts[slot] += size
    events += size

    const {
      session,
      platform,
      version,
      locale,
      journey,
      os,
      device_type,
      browser,
      plan,
      theme,
      layout,
      viewport_w,
      viewport_h,
      account,
      site_visitor,
    } = data
    const deviceId = `user_${journey}`
    let activeAccount = account
    const lib = platform === 'desktop' ? 'fixnote-desktop' : 'fixnote-web'
    const phOs = os ? POSTHOG_OS[os] : undefined
    const phDevice = device_type
      ? POSTHOG_DEVICE[device_type]
      : platform === 'desktop'
        ? 'Desktop'
        : undefined
    const phBrowser = browser ? POSTHOG_BROWSER[browser] : undefined
    const sessionIdProp = isUuidV7(session) ? { $session_id: session } : {}
    const commonMeta: Record<string, unknown> = {
      $lib: lib,
      $lib_version: version,
      $app_version: version,
      $locale: locale,
      ...(phOs ? { $os: phOs } : {}),
      ...(phDevice ? { $device_type: phDevice } : {}),
      ...(phBrowser ? { $browser: phBrowser } : {}),
      ...(viewport_w !== undefined ? { $viewport_width: viewport_w } : {}),
      ...(viewport_h !== undefined ? { $viewport_height: viewport_h } : {}),
      ...sessionIdProp,
      event_source: 'fixnote_app',
      session,
      journey,
      platform,
      version,
      locale,
      ...(os ? { os } : {}),
      ...(plan ? { plan } : {}),
      ...(theme ? { app_theme: theme } : {}),
      ...(layout ? { app_layout: layout } : {}),
    }
    const personSet: Record<string, unknown> = {
      platform,
      version,
      $app_version: version,
      locale,
      $locale: locale,
      ...(os ? { os } : {}),
      ...(phOs ? { $os: phOs } : {}),
      ...(phDevice ? { $device_type: phDevice } : {}),
      ...(phBrowser ? { $browser: phBrowser } : {}),
      ...(plan ? { plan } : {}),
      ...(theme ? { app_theme: theme } : {}),
      ...(layout ? { app_layout: layout } : {}),
    }
    const personSetOnce: Record<string, unknown> = {
      initial_platform: platform,
      initial_version: version,
      initial_locale: locale,
      ...(os ? { initial_os: os } : {}),
      ...(phOs ? { $initial_os: phOs } : {}),
      ...(phDevice ? { $initial_device_type: phDevice } : {}),
    }

    const batch: Array<{
      event: string
      timestamp: string
      properties: Record<string, unknown>
    }> = []
    let mergedSiteVisitor = false

    const pushSiteMerge = (acctId: string, tsMs: number) => {
      if (!site_visitor || site_visitor === journey || mergedSiteVisitor) return
      mergedSiteVisitor = true
      batch.push({
        event: '$identify',
        timestamp: new Date(tsMs).toISOString(),
        properties: {
          distinct_id: acctId,
          $anon_distinct_id: `user_${site_visitor}`,
          $process_person_profile: true,
          $geoip_disable: true,
          $ip: null,
        },
      })
    }

    for (const [index, item] of data.events.entries()) {
      const { name, ...fields } = item
      const tsMs = received - size + index + 1
      if (name === 'account_linked' && item.account_alias) {
        activeAccount = item.account_alias
        const acctId = `acct_${activeAccount}`
        batch.push({
          event: '$identify',
          timestamp: new Date(tsMs - 1).toISOString(),
          properties: {
            distinct_id: acctId,
            $anon_distinct_id: deviceId,
            $process_person_profile: true,
            $geoip_disable: true,
            $ip: null,
            $set: { ...personSet, has_account: true },
            $set_once: personSetOnce,
          },
        })
        pushSiteMerge(acctId, tsMs - 1)
      } else if (name === 'landing_arrived' && activeAccount) {
        pushSiteMerge(`acct_${activeAccount}`, tsMs - 1)
      }

      const distinctId = activeAccount ? `acct_${activeAccount}` : deviceId
      // Emit each allowlisted action as its own PostHog event name (e.g. `note_created`,
      // `call_started`, `screen_viewed`) while preserving `properties.action` for legacy queries.
      batch.push({
        event: name,
        timestamp: new Date(tsMs).toISOString(),
        properties: {
          distinct_id: distinctId,
          $process_person_profile: true,
          $geoip_disable: true,
          $ip: null,
          ...(index === 0 || name === 'session_started'
            ? { $set: personSet, $set_once: personSetOnce }
            : {}),
          ...commonMeta,
          ...screenContext(platform, item.screen, item.section),
          action: name,
          ...fields,
        },
      })
    }

    const errorDistinctId = activeAccount ? `acct_${activeAccount}` : deviceId
    for (const [index, err] of (data.errors ?? []).entries()) {
      const tsMs = received - errorCount + index + 1
      const frames = (err.frames ?? []).map((f) => ({
        platform: 'web:javascript',
        lang: 'javascript',
        function: f.function,
        filename: sanitizeStackFilename(f.filename),
        ...(f.lineno !== undefined ? { lineno: f.lineno } : {}),
        ...(f.colno !== undefined ? { colno: f.colno } : {}),
        ...(f.chunk_id ? { chunk_id: f.chunk_id } : {}),
        in_app: f.in_app,
      }))
      batch.push({
        event: '$exception',
        timestamp: new Date(tsMs).toISOString(),
        properties: {
          distinct_id: errorDistinctId,
          $process_person_profile: true,
          $geoip_disable: true,
          $ip: null,
          ...(data.events.length === 0 && index === 0
            ? { $set: personSet, $set_once: personSetOnce }
            : {}),
          ...commonMeta,
          ...screenContext(platform, err.screen),
          $exception_level: 'error',
          $exception_list: [
            {
              type: err.type,
              value: sanitizeErrorMessage(err.message),
              module: err.area,
              mechanism: { handled: err.handled, synthetic: false },
              ...(frames.length ? { stacktrace: { type: 'raw', frames } } : {}),
            },
          ],
          ...(err.fingerprint ? { $exception_fingerprint: err.fingerprint } : {}),
          area: err.area,
          ...(err.screen ? { screen: err.screen } : {}),
        },
      })
    }

    try {
      const response = await send('https://eu.i.posthog.com/batch/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
        body: JSON.stringify({ api_key: token, batch }),
      })
      await response.body?.cancel()
      return reply(response.ok ? 204 : 502)
    } catch {
      return reply(502)
    }
  }
}
