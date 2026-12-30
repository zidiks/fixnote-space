// node --experimental-strip-types --test scripts/verify-landing-worker.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import worker from '../apps/landing/worker.ts'

test('landing proxy uses edge country, drops injected analytics properties and rejects unknown events', async (t) => {
  const sent = []
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    sent.push(JSON.parse(options.body))
    return new Response()
  })
  const request = async (event, origin = 'https://fixnote.space') => {
    const req = new Request('https://fixnote.space/e', {
      method: 'POST',
      headers: { origin, 'user-agent': 'Example browser', 'cf-connecting-ip': '192.0.2.1' },
      body: JSON.stringify({
        event,
        properties: {
          session: crypto.randomUUID(),
          view: crypto.randomUUID(),
          path: '/',
          active_seconds: 13,
          sec_pricing: 2,
          $current_url: 'https://example.com/?token=PRIVATE',
          $ip: '192.0.2.1',
          visitor_country: 'US',
          secret: 'PRIVATE',
          sec_notes: 99,
        },
      }),
    })
    req.cf = { country: 'DE', continent: 'EU' }
    await worker.fetch(req, { POSTHOG_API_KEY: 'test' }, { waitUntil() {} })
  }
  await request('page_summary')
  await request('unknown')
  await request('page_summary', 'https://other.invalid')
  assert.equal(sent.length, 1)
  const { properties: p } = sent[0]
  assert.equal(p.visitor_country, 'DE')
  assert.equal(p.$geoip_disable, true)
  assert.equal(p.active_seconds, 13)
  assert.equal(p.sec_pricing, 2)
  assert.doesNotMatch(JSON.stringify(sent), /PRIVATE|192\.0\.2\.1|Example browser|sec_notes/)
})

test('only app openings may include a fresh v4 handoff distinct from tab and view', async (t) => {
  const sent = []
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    sent.push(JSON.parse(options.body))
    return new Response()
  })
  const session = crypto.randomUUID()
  const visitor = crypto.randomUUID()
  const view = crypto.randomUUID()
  const handoff = crypto.randomUUID()
  const post = async (event, transition) => {
    const request = new Request('https://fixnote.space/e', {
      method: 'POST',
      headers: { origin: 'https://fixnote.space', 'user-agent': 'Example browser' },
      body: JSON.stringify({
        event,
        properties: { path: '/', session, visitor, view, handoff: transition, cta_id: 'hero-web' },
      }),
    })
    return (await worker.fetch(request, { POSTHOG_API_KEY: 'test' }, { waitUntil() {} })).status
  }
  assert.equal(await post('open_web_app', handoff), 204)
  assert.equal(sent[0].properties.handoff, handoff)
  assert.equal(sent[0].properties.cta_id, 'hero-web')
  assert.equal(sent[0].properties.$process_person_profile, true)
  assert.equal(sent[0].properties.session, session)
  assert.equal(sent[0].distinct_id, `user_${visitor}`)
  assert.equal(await post('open_web_app', undefined), 204)
  assert.equal(sent[1].properties.handoff, undefined)
  for (const bad of [
    session,
    visitor,
    view,
    null,
    0,
    [handoff],
    'not-an-id',
    `${handoff}&gift=PRIVATE`,
    '00000000-0000-7000-8000-000000000000',
    '00000000-0000-4000-c000-000000000000',
  ]) {
    assert.equal(await post('open_web_app', bad), 400)
  }
  for (const event of ['download_click', 'page_summary', '$pageview']) {
    assert.equal(await post(event, handoff), 400)
  }
  assert.equal(sent.length, 2)
})

const click = {
  'user-agent': 'Mozilla/5.0 Chrome/132.0.0.0 Safari/537.36',
  referer: 'https://fixnote.space/ru/download/',
  'sec-fetch-site': 'same-origin',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-user': '?1',
}
async function download(path, overrides = {}, method = 'GET') {
  const request = new Request('https://fixnote.space/download/' + path, {
    method,
    headers: { ...click, ...overrides },
  })
  return worker.fetch(request, { ASSETS: { fetch: async () => new Response('asset') } }, {})
}

test('installer clicks redirect without caching or forwarding the query, updater stays static', async () => {
  const config = readFileSync(new URL('../apps/landing/wrangler.jsonc', import.meta.url), 'utf8')
  const routes = JSON.parse(config.replace(/^\s*\/\/.*$/gm, '')).assets.run_worker_first
  const redirects = readFileSync(
    new URL('../apps/landing/public/_redirects', import.meta.url),
    'utf8',
  )
  for (const [platform, file] of Object.entries({
    windows: 'FixNote-Windows-x64-setup.exe',
    'mac-arm': 'FixNote-macOS-arm64.dmg',
    'mac-intel': 'FixNote-macOS-x64.dmg',
  })) {
    assert.ok(routes.includes('/download/' + platform))
    assert.ok(!redirects.includes('/download/' + platform + ' '))
    const r = await download(platform + '?utm_source=x')
    assert.equal(r.status, 302)
    assert.equal(
      r.headers.get('location'),
      'https://github.com/zidiks/fixnote-space/releases/latest/download/' + file,
    )
    assert.match(r.headers.get('cache-control'), /no-store/)
  }
  assert.ok(!routes.includes('/download/latest.json'))
  assert.match(
    redirects,
    /\/download\/latest\.json\s+https:\/\/github\.com\/.*\/latest\.json\s+302/,
  )
  for (const path of ['latest.json', 'windows/', 'unknown', ''])
    assert.equal(await (await download(path)).text(), 'asset')
})

test('bot and empty UAs are blocked on the installer routes', async () => {
  for (const ua of ['', ' ', 'Googlebot/2.1', 'Twitterbot/1.0', 'curl/8.9', 'python-requests/1']) {
    const r = await download('windows', { 'user-agent': ua })
    assert.equal(r.status, 403, ua)
    assert.equal(r.headers.get('location'), null)
  }
  assert.equal((await download('windows', {}, 'POST')).status, 405)
})

test('direct, automated and speculative requests still redirect but never count', async () => {
  for (const headers of [
    { referer: '' },
    { referer: 'https://t.co/' },
    { referer: 'https://fixnote.space.example.com/' },
    { referer: 'https://fixnote.space@other.test/' },
    { referer: 'broken' },
    { 'sec-fetch-site': 'same-site' },
    { 'sec-fetch-mode': 'cors' },
    { 'sec-fetch-user': '' },
    { purpose: 'prefetch' },
    { 'sec-purpose': 'prefetch;prerender' },
    { 'x-moz': 'prefetch' },
    { 'user-agent': 'Mozilla/5.0 HeadlessChrome/124 Safari/537.36' },
    { 'user-agent': 'Mozilla/5.0 Chrome/89.0 Safari/537.36' },
    {
      'user-agent': 'Mozilla/5.0 Version/17.0 CriOS/120.0 Mobile Safari/604.1',
      'sec-fetch-user': '',
    },
  ]) {
    const r = await download('mac-arm', headers)
    assert.equal(r.status, 307, JSON.stringify(headers))
    assert.match(r.headers.get('location'), /arm64\.dmg$/)
    assert.match(r.headers.get('cache-control'), /no-store/)
  }
  assert.equal((await download('windows', {}, 'HEAD')).status, 307)
  assert.equal((await download('windows', { 'user-agent': 'Chrome/90.0' })).status, 302)
  assert.equal(
    (
      await download('mac-intel', {
        'user-agent': 'Mozilla/5.0 Version/17.4 Safari/605.1.15',
        'sec-fetch-user': '',
      })
    ).status,
    302,
  )
})

test('UUIDv7 landing sessions map to $session_id and 302 downloads emit unsampled installer_download', async (t) => {
  const sent = []
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    sent.push(JSON.parse(options.body))
    return new Response()
  })
  const session = '019b5835-9400-71ab-a000-123456789abc'
  const view = crypto.randomUUID()
  const req = new Request('https://fixnote.space/e', {
    method: 'POST',
    headers: { origin: 'https://fixnote.space', 'user-agent': 'Example browser' },
    body: JSON.stringify({
      event: '$pageview',
      properties: {
        session,
        view,
        path: '/',
        lang: 'ru',
        device: 'desktop',
        source: 'chatgpt.com',
      },
    }),
  })
  req.cf = { country: 'US', continent: 'NA' }
  await worker.fetch(req, { POSTHOG_API_KEY: 'test' }, { waitUntil() {} })
  assert.equal(sent[0].properties.$session_id, session)
  assert.equal(sent[0].properties.$device_type, 'Desktop')
  assert.equal(sent[0].properties.$referring_domain, 'chatgpt.com')
  assert.equal(sent[0].properties.$host, 'fixnote.space')

  const dl = new Request('https://fixnote.space/download/mac-arm', {
    method: 'GET',
    headers: click,
  })
  dl.cf = { country: 'DE', continent: 'EU' }
  const res = await worker.fetch(
    dl,
    { POSTHOG_API_KEY: 'test', ASSETS: { fetch: async () => new Response('asset') } },
    {
      waitUntil(p) {
        return p
      },
    },
  )
  assert.equal(res.status, 302)
  assert.equal(sent[1].event, 'installer_download')
  assert.equal(sent[1].properties.platform, 'mac-arm')
  assert.equal(sent[1].properties.visitor_country, 'DE')
  assert.equal(sent[1].properties.$process_person_profile, false)
})
