import { assertEquals } from 'jsr:@std/assert@1'
import { type ExtensionStore, handle, sha256Hex } from './handler.ts'

interface ExtensionRequest {
  secretHash: string
  label: string
  status: 'pending' | 'approved' | 'denied'
  userId: string | null
  expired: boolean
}

function setup() {
  const requests = new Map<string, ExtensionRequest>()
  const links = new Map<string, string>()
  const parts = new Map<string, { user: string; sealed: string }>()
  const items: { user: string; sealed: string }[] = []
  const store: ExtensionStore = {
    createRequest: async ({ secretHash, label }) => {
      const id = crypto.randomUUID()
      requests.set(id, { secretHash, label, status: 'pending', userId: null, expired: false })
      return id
    },
    // Match the single jsonb result and the row lifetime of claim_extension_request.
    async claimRequest(id, secretHash) {
      const r = requests.get(id)
      if (!r) return { state: 'gone' }
      if (r.secretHash !== secretHash) return { state: 'forbidden' }
      if (!r.expired && r.status === 'pending') return { state: 'pending' }
      requests.delete(id)
      if (r.expired) return { state: 'expired' }
      if (r.status === 'denied') return { state: 'denied' }
      if (!r.userId) throw new Error('Missing user')
      return { state: 'approved', user_id: r.userId, label: r.label }
    },
    link: async (hash, user) => void links.set(hash, user),
    unlink: async (hash) => void links.delete(hash),
    userFor: async (hash) => links.get(hash) ?? null,
    publicKey: async () => 'PUBLIC',
    isPro: async (user) => user !== 'free-user',
    addFreeClip: async (user, sealed) => {
      items.push({ user, sealed })
      return 'ok'
    },
    addPart: async (user, sealed) => {
      if (user === 'full-user') return null
      const id = crypto.randomUUID()
      parts.set(id, { user, sealed })
      return id
    },
    addItem: async (user, sealed, ids) => {
      if (ids.some((id) => parts.get(id)?.user !== user)) return false
      for (const id of ids) parts.delete(id)
      items.push({ user, sealed })
      return true
    },
  }
  let n = 0
  const ip = crypto.randomUUID()
  const deps = {
    store,
    newToken: () => `token-${++n}-abcdefghijklmnopqrstuvwxyz`,
    newCode: () => 'K7QM',
  }
  const call = (
    action: string,
    body: object = {},
    token?: string,
    extraHeaders: Record<string, string> = {},
  ) =>
    handle(
      new Request(`http://fn/capture-extension/${action}`, {
        method: 'POST',
        headers: {
          'x-forwarded-for': ip,
          ...(token ? { 'x-fixnote-token': token } : {}),
          ...extraHeaders,
        },
        body: JSON.stringify(body),
      }),
      deps,
    )
  /** The app's Connect / Deny, as the SQL function does it. */
  const answer = (id: string, user: string | null) => {
    const r = requests.get(id)
    if (r) Object.assign(r, { status: user ? 'approved' : 'denied', userId: user })
  }
  /** A connected browser's token. */
  const connect = async (user: string) => {
    const { id, secret } = await (await call('request', { label: 'Chrome' })).json()
    answer(id, user)
    return (await (await call('poll', { id, secret })).json()).token as string
  }
  return { call, answer, connect, requests, links, items, parts, store }
}

Deno.test('a request waits for the app, then gives its secret holder a token', async () => {
  const { call, answer, requests, links } = setup()
  const req = await (await call('request', { label: 'Chrome · Windows' })).json()
  assertEquals(req.code, 'K7QM')
  assertEquals(requests.get(req.id)?.secretHash, await sha256Hex(req.secret))

  assertEquals(await (await call('poll', { id: req.id, secret: req.secret })).json(), {
    status: 'pending',
  })
  // Someone with only the id (the page that opened the app) gets nothing.
  assertEquals(
    (await call('poll', { id: req.id, secret: 'wrong-secret-wrong-secret' })).status,
    404,
  )

  answer(req.id, 'user-1')
  const done = await (await call('poll', { id: req.id, secret: req.secret })).json()
  assertEquals(done.status, 'approved')
  assertEquals(done.label, 'Chrome · Windows')
  assertEquals(requests.has(req.id), false)
  assertEquals(done.publicKey, 'PUBLIC')
  assertEquals(links.get(await sha256Hex(done.token)), 'user-1')
  assertEquals([...links.keys()].includes(done.token), false)
  // Used once.
  assertEquals((await call('poll', { id: req.id, secret: req.secret })).status, 404)
})

Deno.test('simultaneous polls can only create one link for an approved browser', async () => {
  const { call, answer, links } = setup()
  const req = await (await call('request', {})).json()
  answer(req.id, 'user-1')
  const results = await Promise.all([call('poll', req), call('poll', req)])
  assertEquals(results.map((r) => r.status).sort(), [200, 404])
  assertEquals(links.size, 1)
})

Deno.test('failed RPC is retryable and does not report an expired approval', async () => {
  const { call, answer, store, links } = setup()
  const req = await (await call('request', {})).json()
  answer(req.id, 'user-1')
  const claim = store.claimRequest
  store.claimRequest = () => Promise.reject(new Error('temporarily unavailable'))
  assertEquals((await call('poll', req)).status, 503)
  assertEquals(links.size, 0)
  store.claimRequest = claim
  assertEquals((await (await call('poll', req)).json()).status, 'approved')
  assertEquals(links.size, 1)
})

Deno.test('a denied request says so once', async () => {
  const { call, answer } = setup()
  const req = await (await call('request', {})).json()
  answer(req.id, null)
  assertEquals(await (await call('poll', req)).json(), { status: 'denied' })
  assertEquals((await call('poll', req)).status, 404)
})

Deno.test('an expired request is gone', async () => {
  const { call, requests } = setup()
  const req = await (await call('request', {})).json()
  const r = requests.get(req.id)
  if (r) r.expired = true
  assertEquals((await call('poll', req)).status, 404)
})

Deno.test('legacy captures require a connected Pro browser', async () => {
  const { call, connect, items } = setup()
  const token = await connect('user-1')
  assertEquals((await call('save', { sealed: 'abc_DEF-123' }, token)).status, 200)
  assertEquals(items, [{ user: 'user-1', sealed: 'abc_DEF-123' }])
  assertEquals((await call('save', { sealed: 'not base64!' }, token)).status, 400)
  assertEquals((await call('save', { sealed: 'abc' }, 'wrong-token-wrong-token')).status, 401)

  const free = await connect('free-user')
  assertEquals((await call('save', { sealed: 'abc' }, free)).status, 402)
})

Deno.test('Free accepts explicit manual text only and reports delivery failures', async () => {
  const { call, connect, store, items } = setup()
  const token = await connect('free-user')
  const body = { sealed: 'sealed_text', mode: 'manual-text' }
  store.addItem = async () => {
    throw new Error('ordinary inbox path')
  }
  assertEquals((await call('save', body, token)).status, 200)
  assertEquals((await call('save', { ...body, parts: [crypto.randomUUID()] }, token)).status, 402)
  assertEquals((await call('save', { ...body, mode: 'social' }, token)).status, 402)
  assertEquals((await call('part', body, token)).status, 402)
  assertEquals(items, [{ user: 'free-user', sealed: body.sealed }])
  store.addFreeClip = async () => 'reconnect'
  assertEquals((await (await call('save', body, token)).json()).error, 'reconnect')
  store.addFreeClip = async () => 'full'
  assertEquals((await (await call('save', body, token)).json()).error, 'inbox-full')
  await call('unpair', {}, token)
  assertEquals((await call('save', body, token)).status, 401)
})

Deno.test('only a paired Pro browser can stage bounded sealed parts', async () => {
  const { call, connect, parts } = setup()
  const body = { sealed: 'abc_DEF-123' }
  assertEquals((await call('part', body)).status, 401)
  assertEquals((await call('part', body, await connect('free-user'))).status, 402)
  assertEquals((await call('part', body, await connect('full-user'))).status, 429)
  const token = await connect('uploader')
  for (const sealed of ['', 'not base64!', 'a'.repeat(1_500_001)]) {
    assertEquals((await call('part', { sealed }, token)).status, 400)
  }
  assertEquals(parts.size, 0)
  const { id } = await (await call('part', body, token)).json()
  assertEquals(parts.get(id), { user: 'uploader', sealed: body.sealed })
  await call('unpair', {}, token)
  assertEquals((await call('part', body, token)).status, 401)
})

Deno.test('a save atomically claims only its own distinct, unused parts', async () => {
  const { call, connect, parts, items } = setup()
  const alice = await connect('alice')
  const bob = await connect('bob')
  const stage = async (token: string) =>
    (await (await call('part', { sealed: 'abc' }, token)).json()).id
  const a = await stage(alice)
  const b = await stage(bob)
  const save = (ids: unknown) => call('save', { sealed: 'clip', parts: ids }, alice)
  for (const ids of [
    null,
    a,
    [1],
    ['not-id'],
    [a, a.toUpperCase()],
    [a, b],
    [a, crypto.randomUUID()],
  ]) {
    assertEquals((await save(ids)).status, 400)
  }
  assertEquals(items.length, 0)
  assertEquals(parts.size, 2)
  const ids = [a]
  while (ids.length < 97) ids.push(await stage(alice))
  assertEquals((await save(ids)).status, 400)
  assertEquals((await save(ids.slice(0, 96))).status, 200)
  assertEquals((await save([a])).status, 400)
  assertEquals(items, [{ user: 'alice', sealed: 'clip' }])
  assertEquals(parts.size, 2)
})

Deno.test('a burst of uploads cannot use up the final save or another account’s quota', async () => {
  const { call, connect } = setup()
  const token = await connect('busy-user')
  const body = { sealed: 'chunk' }
  for (let i = 0; i < 192; i++) assertEquals((await call('part', body, token)).status, 200)
  assertEquals((await call('part', body, token)).status, 429)
  assertEquals((await call('save', { sealed: 'note', parts: [] }, token)).status, 200)
  assertEquals((await call('part', body, await connect('other-user'))).status, 200)
})

Deno.test('unpairing stops the token', async () => {
  const { call, connect } = setup()
  const token = await connect('user-1')
  assertEquals((await call('key', {}, token)).status, 200)
  await call('unpair', {}, token)
  assertEquals((await call('key', {}, token)).status, 401)
})

Deno.test('rate-limits /request by cf-connecting-ip and rightmost x-forwarded-for', async () => {
  const { call } = setup()
  // Spoofing the leftmost x-forwarded-for cannot bypass the per-IP rate limit.
  for (let i = 0; i < 10; i++) {
    const res = await call('request', {}, undefined, {
      'x-forwarded-for': `10.0.0.${i}, 198.51.100.77`,
    })
    assertEquals(res.status, 200)
  }
  const blocked = await call('request', {}, undefined, {
    'x-forwarded-for': '10.0.0.99, 198.51.100.77',
  })
  assertEquals(blocked.status, 429)

  // cf-connecting-ip takes precedence over x-forwarded-for.
  for (let i = 0; i < 10; i++) {
    const res = await call('request', {}, undefined, {
      'cf-connecting-ip': '203.0.113.42',
      'x-forwarded-for': `1.2.3.${i}`,
    })
    assertEquals(res.status, 200)
  }
  const blockedCf = await call('request', {}, undefined, {
    'cf-connecting-ip': '203.0.113.42',
    'x-forwarded-for': '9.9.9.9',
  })
  assertEquals(blockedCf.status, 429)
})
