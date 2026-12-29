import { sanitizeErrorMessage, sanitizeStackFilename, validBatch } from '../_shared/app-metrics.ts'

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

    const { session, platform, version, locale, journey, os, account, site_visitor } = data
    const deviceId = `user_${journey}`
    let activeAccount = account
    const personSet: Record<string, unknown> = {
      platform,
      version,
      locale,
      ...(os ? { os } : {}),
    }
    const personSetOnce: Record<string, unknown> = {
      initial_platform: platform,
      initial_version: version,
      initial_locale: locale,
      ...(os ? { initial_os: os } : {}),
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
      batch.push({
        event: 'fixnote_app_v1',
        timestamp: new Date(tsMs).toISOString(),
        properties: {
          distinct_id: distinctId,
          $process_person_profile: true,
          $geoip_disable: true,
          $ip: null,
          ...(index === 0 || name === 'session_started'
            ? { $set: personSet, $set_once: personSetOnce }
            : {}),
          action: name,
          session,
          journey,
          platform,
          version,
          locale,
          ...(os ? { os } : {}),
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
          session,
          journey,
          platform,
          version,
          locale,
          ...(os ? { os } : {}),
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
