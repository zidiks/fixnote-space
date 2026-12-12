// node --experimental-strip-types --test scripts/verify-landing-worker.mjs
import assert from 'node:assert/strict'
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
