import { createHandler } from './handler.ts'

const web = 'https://app.fixnote.space'
const settings = { project: '381138', token: 'phc_mock' }
const input = {
  journey: 'f53d2733-641f-4f66-9c95-8c37ac864015',
  session: '019b5835-9400-71ab-a000-123456789abc',
  platform: 'web',
  os: 'macos',
  device_type: 'desktop',
  browser: 'chrome',
  plan: 'trial',
  theme: 'dark',
  layout: 'assistant',
  viewport_w: 1400,
  viewport_h: 900,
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

Deno.test('app-metrics: creates person profiles by journey, strips request metadata', async () => {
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
    assert(event === original.name)
    assert(Date.parse(timestamp) === Date.UTC(2026, 11, 26) - 2 + index)
    assert(p.distinct_id === `user_${input.journey}`)
    assert(p.session === input.session && p.$session_id === input.session)
    assert(p.journey === input.journey && p.event_source === 'fixnote_app')
    assert(p.$process_person_profile === true && p.$geoip_disable === true && p.$ip === null)
    assert(p.action === original.name && p.seq === original.seq && !('name' in p))
    assert(
      p.$lib === 'fixnote-web' &&
        p.$lib_version === input.version &&
        p.$app_version === input.version,
    )
    assert(p.$os === 'Mac OS X' && p.$device_type === 'Desktop' && p.$browser === 'Chrome')
    assert(p.$current_url === 'https://app.fixnote.space/' && p.$host === 'app.fixnote.space')
    assert(p.$viewport_width === 1400 && p.$viewport_height === 900)
    assert(p.plan === 'trial' && p.app_theme === 'dark' && p.app_layout === 'assistant')
    assert(
      p.locale === 'ru' && p.platform === 'web' && p.os === 'macos' && p.version === input.version,
    )
  }
  assert(batch[0].properties.$set.$os === 'Mac OS X' && batch[0].properties.$set.plan === 'trial')
  assert(batch[0].properties.creative === 'ny27_b' && batch[2].properties.duration === '1_3s')
  // Legacy UUIDv4 sessions from older clients stay accepted without populating `$session_id`.
  const legacyDesktop = JSON.stringify({
    journey: input.journey,
    session: 'bcde4321-1234-41ab-a000-123456789abc',
    platform: 'desktop',
    os: 'macos',
    version: '0.2.47',
    locale: 'ru',
    events: [{ name: 'screen_viewed', seq: 1, screen: 'note' }],
  })
  assert((await handle(request(legacyDesktop, { Origin: 'tauri://localhost' }))).status === 204)
  const legacyPayload = JSON.parse(await calls[1].text()).batch[0]
  assert(legacyPayload.event === 'screen_viewed')
  assert(legacyPayload.properties.$lib === 'fixnote-desktop')
  assert(legacyPayload.properties.$screen_name === 'note')
  assert(legacyPayload.properties.$current_url === 'https://desktop.fixnote.space/note')
  assert(legacyPayload.properties.$session_id === undefined)
})

Deno.test('app-metrics: emits $identify for account_linked and merges optional site_visitor', async () => {
  const { handle, calls } = fixture()
  const alias = '11111111-1111-4111-8111-111111111111'
  const siteVisitor = '22222222-2222-4222-8222-222222222222'
  const response = await handle(
    request(
      JSON.stringify({
        ...input,
        site_visitor: siteVisitor,
        events: [
          { name: 'account_linked', seq: 1, account_alias: alias },
          { name: 'call_started', seq: 2 },
        ],
      }),
    ),
  )
  assert(response.status === 204)
  const { batch } = JSON.parse(await calls[0].text())
  assert(batch[0].event === '$identify')
  assert(batch[0].properties.distinct_id === `acct_${alias}`)
  assert(batch[0].properties.$anon_distinct_id === `user_${input.journey}`)
  assert(batch[0].properties.$process_person_profile === true)
  assert(batch[1].event === '$identify')
  assert(batch[1].properties.distinct_id === `acct_${alias}`)
  assert(batch[1].properties.$anon_distinct_id === `user_${siteVisitor}`)
  assert(batch[2].event === 'account_linked' && batch[2].properties.distinct_id === `acct_${alias}`)
  assert(batch[3].event === 'call_started' && batch[3].properties.action === 'call_started')
  assert(batch[3].properties.distinct_id === `acct_${alias}`)
})

Deno.test('app-metrics: accepts $exception error reports and strips PII defensively', async () => {
  const { handle, calls } = fixture()
  const alias = '33333333-3333-4333-8333-333333333333'
  const response = await handle(
    request(
      JSON.stringify({
        journey: input.journey,
        session: input.session,
        platform: 'desktop',
        os: 'macos',
        version: '1.21.0',
        locale: 'ru',
        account: alias,
        events: [],
        errors: [
          {
            type: 'SystemAudioError',
            message: 'Tap failed for alice@example.com at /Users/alice/notes',
            area: 'call',
            handled: true,
            screen: 'note',
            fingerprint: 'call:system_audio_failed',
            frames: [
              {
                function: 'startCall',
                filename: 'https://app.fixnote.space/assets/call-abc123.js',
                lineno: 1,
                colno: 4201,
                chunk_id: '0197e6db-9a73-7b91-9e80-4e1b7158db5c',
                in_app: true,
              },
            ],
          },
        ],
      }),
    ),
  )
  assert(response.status === 204)
  const payload = await calls[0].text()
  assert(!payload.includes('alice@example.com') && !payload.includes('/Users/alice'))
  const { batch } = JSON.parse(payload)
  assert(batch.length === 1)
  const ex = batch[0]
  assert(ex.event === '$exception')
  assert(ex.properties.distinct_id === `acct_${alias}`)
  assert(ex.properties.$process_person_profile === true)
  assert(ex.properties.$exception_fingerprint === 'call:system_audio_failed')
  assert(ex.properties.$exception_list[0].type === 'SystemAudioError')
  assert(ex.properties.$exception_list[0].value.includes('<email>'))
  assert(ex.properties.$exception_list[0].value.includes('<user-dir>'))
  assert(
    ex.properties.$exception_list[0].stacktrace.frames[0].chunk_id ===
      '0197e6db-9a73-7b91-9e80-4e1b7158db5c',
  )
  assert(ex.properties.$exception_list[0].stacktrace.frames[0].platform === 'web:javascript')
})

Deno.test('app-metrics: reject malformed, oversized or non-allowlisted batches before sending', async () => {
  const { handle, calls } = fixture()
  const event = input.events[0]
  for (const data of [
    null,
    { ...input, email: 'private' },
    { ...input, journey: 'private' },
    { ...input, journey: input.session },
    { ...input, os: 'plan9' },
    { ...input, account: input.journey },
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
    {
      ...input,
      events: [],
      errors: [{ type: 'Error', message: 'bad', area: 'unknown_area', handled: true }],
    },
    {
      ...input,
      events: [],
      errors: [
        {
          type: 'Error',
          message: 'bad',
          area: 'call',
          handled: true,
          frames: [{ function: 'f', filename: 'https://a.test/x.js?secret=1', in_app: true }],
        },
      ],
    },
  ]) {
    assert((await handle(request(JSON.stringify(data)))).status === 400)
  }
  assert((await handle(request('{'))).status === 400)
  assert((await handle(request(null))).status === 400)
  assert((await handle(request(undefined, { 'Content-Length': '32769' }))).status === 413)
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(JSON.stringify(input)))
      controller.enqueue(new Uint8Array(32768).fill(32))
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
