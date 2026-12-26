import { createHandler } from './handler.ts'

const web = 'https://app.fixnote.space'
const settings = { project: '381138', token: 'phc_mock' }
const input = {
  journey: 'f53d2733-641f-4f66-9c95-8c37ac864015',
  session: 'bcde4321-1234-41ab-a000-123456789abc',
  platform: 'web',
  version: '1.20.3',
  locale: 'ru',
  events: [
    { name: 'email_started', seq: 4, flow: 'gift', channel: 'x_paid', creative: 'ny27_b' },
    { name: 'send_code_clicked', seq: 5, step: 'email' },
    { name: 'code_sent', seq: 6, duration: '1_3s' },
  ],
}

function assert(ok: unknown, detail = 'assertion failed'): asserts ok {
  if (!ok) throw new Error(detail)
}

function request(body: BodyInit | null = JSON.stringify(input), headers = {}, method = 'POST') {
  return new Request('https://endpoint.invalid/app-metrics', {
    method,
    body,
    headers: { Origin: web, 'Content-Type': 'application/json', ...headers },
  })
}

function fixture() {
  let time = Date.UTC(2026, 11, 26)
  const calls: Request[] = []
  const handle = createHandler({
    ...settings,
    now: () => time,
    send: (url, init) => {
      calls.push(new Request(url, init))
      return Promise.resolve(new Response('ok'))
    },
  })
  return {
    handle,
    calls,
    advance: () => {
      time += 60_000
    },
  }
}

Deno.test('app-metrics: exact CORS origins, no authentication or unrestricted preflight', async () => {
  const { handle, calls } = fixture()
  for (const origin of [
    web,
    'tauri://localhost',
    'https://tauri.localhost',
    'http://tauri.localhost',
  ]) {
    const response = await handle(request(null, { Origin: origin }, 'OPTIONS'))
    assert(response.status === 204)
    assert(response.headers.get('access-control-allow-origin') === origin)
    assert(response.headers.get('access-control-allow-headers') === 'Content-Type, Authorization')
    assert(!response.headers.has('access-control-allow-credentials'))
  }
  for (const origin of ['', 'null', 'https://app.fixnote.space.example.org', 'http://localhost']) {
    const response = await handle(request(undefined, { Origin: origin }))
    assert(response.status === 403 && !response.headers.has('access-control-allow-origin'))
  }
  assert((await handle(new Request('https://endpoint.invalid'))).status === 403)
  assert((await handle(request(null, {}, 'GET'))).status === 405)
  assert((await handle(request(undefined, { 'Content-Type': 'text/plain' }))).status === 415)
  assert(calls.length === 0)
})

Deno.test('app-metrics: only validated fields, server order, no request metadata or profile', async () => {
  const { handle, calls } = fixture()
  const response = await handle(
    request(undefined, {
      'Content-Type': 'application/json; charset=utf-8',
      'User-Agent': 'private',
      Cookie: 'private',
      Authorization: 'Bearer private',
      Referer: 'https://private.invalid/',
      'X-Forwarded-For': '192.0.2.1',
    }),
  )
  assert(response.status === 204 && response.body === null)
  assert(calls.length === 1)
  const sent = calls[0]
  assert(sent.url === 'https://eu.i.posthog.com/batch/' && sent.method === 'POST')
  assert(sent.redirect === 'error')
  assert([...sent.headers.keys()].join() === 'content-type')
  const text = await sent.text()
  assert(!text.includes('private') && !text.includes('192.0.2.1'))
  const { batch, api_key } = JSON.parse(text)
  assert(api_key === settings.token && batch.length === 3)
  for (const [index, original] of input.events.entries()) {
    const { timestamp, properties: p, event } = batch[index]
    assert(event === 'fixnote_app_v1')
    assert(Date.parse(timestamp) === Date.UTC(2026, 11, 26) - 2 + index)
    assert(p.distinct_id === `usage_${input.session}`)
    assert(p.journey === input.journey)
    assert(p.$process_person_profile === false && p.$geoip_disable === true && p.$ip === null)
    assert(p.action === original.name && p.seq === original.seq && !('name' in p))
    assert(p.locale === 'ru' && p.platform === 'web' && p.version === input.version)
  }
  assert(batch[0].properties.creative === 'ny27_b' && batch[2].properties.duration === '1_3s')
  const desktop = JSON.stringify({ ...input, platform: 'desktop' })
  assert((await handle(request(desktop, { Origin: 'tauri://localhost' }))).status === 204)
})

Deno.test('app-metrics: reject malformed, oversized or non-allowlisted batches before sending', async () => {
  const { handle, calls } = fixture()
  const event = input.events[0]
  for (const data of [
    null,
    { ...input, email: 'private' },
    { ...input, journey: 'private' },
    { ...input, journey: input.session },
    { ...input, events: [{ ...event, account_alias: input.journey }] },
    { ...input, events: [{ ...event, name: 'account_linked' }] },
    { ...input, events: [{ ...event, name: 'landing_arrived', handoff: 'private' }] },
    { ...input, session: 'private' },
    { ...input, locale: 'private' },
    { ...input, version: '1.0.private' },
    { ...input, events: [] },
    { ...input, events: [event, event] },
    { ...input, events: [event, { ...event, seq: 5, text: 'private' }] },
    { ...input, events: [{ ...event, creative: 'private' }] },
    { ...input, events: [{ ...event, name: 'private' }] },
    { ...input, events: [{ ...event, $ip: '192.0.2.1' }] },
    { ...input, events: Array.from({ length: 21 }, (_, i) => ({ ...event, seq: i + 1 })) },
  ]) {
    assert((await handle(request(JSON.stringify(data)))).status === 400)
  }
  assert((await handle(request('{'))).status === 400)
  assert((await handle(request(null))).status === 400)
  assert((await handle(request(undefined, { 'Content-Length': '8193' }))).status === 413)
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(JSON.stringify(input)))
      controller.enqueue(new Uint8Array(8192).fill(32))
      controller.close()
    },
  })
  assert((await handle(request(stream))).status === 413)
  assert(calls.length === 0)
})

Deno.test('app-metrics: rate limit a session, reset after a minute', async () => {
  const { handle, calls, advance } = fixture()
  const body = JSON.stringify({
    ...input,
    events: Array.from({ length: 20 }, (_, i) => ({ name: 'screen_viewed', seq: i + 1 })),
  })
  for (let i = 0; i < 9; i++) assert((await handle(request(body))).status === 204)
  assert((await handle(request(body))).status === 429)
  assert(calls.length === 9)
  advance()
  assert((await handle(request(body))).status === 204)
})

Deno.test('app-metrics: pin project, hide downstream failures and never retry', async () => {
  let calls = 0
  const send = () => {
    calls++
    return calls === 1
      ? Promise.resolve(new Response('private', { status: 503 }))
      : Promise.reject(new Error('private'))
  }
  for (const config of [{ project: 'other' }, { token: 'other' }]) {
    const handle = createHandler({ ...settings, ...config, send })
    assert((await handle(request())).status === 503)
  }
  const handle = createHandler({ ...settings, send })
  for (let i = 0; i < 2; i++) {
    const response = await handle(request())
    assert(response.status === 502 && response.body === null)
  }
  assert(calls === 2)
})
