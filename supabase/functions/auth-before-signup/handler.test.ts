import { assertEquals } from 'jsr:@std/assert@1'
import { signStandardWebhook } from '../_shared/webhook.ts'
import { type BeforeSignupDeps, handle } from './handler.ts'

const SECRET = 'v1,whsec_dGVzdC1zZWNyZXQtMzItYnl0ZXMtbG9uZy1rZXkh'
const NOW_MS = 1_750_000_000_000
const NOW_SEC = Math.floor(NOW_MS / 1000)

async function signedPost(body: unknown): Promise<Request> {
  const raw = JSON.stringify(body)
  const id = 'msg_signup_1'
  const sig = await signStandardWebhook(raw, id, NOW_SEC, SECRET)
  return new Request('http://fn/auth-before-signup', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'webhook-id': id,
      'webhook-timestamp': String(NOW_SEC),
      'webhook-signature': sig,
    },
    body: raw,
  })
}

function makeDeps(over: Partial<BeforeSignupDeps> = {}): BeforeSignupDeps {
  return {
    hookSecret: SECRET,
    checkSignup: async () => ({ allowed: true }),
    now: () => NOW_MS,
    ...over,
  }
}

Deno.test('blocks disposable email domains before creating auth.users row', async () => {
  let sawDisposable = false
  const res = await handle(
    await signedPost({ user: { email: 'bot@mailinator.com' } }),
    makeDeps({
      checkSignup: async (p) => {
        sawDisposable = p.isDisposable
        return { allowed: false, reason: 'disposable', retry_after: 0 }
      },
    }),
  )
  assertEquals(sawDisposable, true)
  assertEquals(res.status, 403)
  assertEquals(await res.json(), { error: { http_code: 403, message: 'otp_disposable' } })
})

Deno.test('allows normal new signups within budget', async () => {
  const res = await handle(await signedPost({ user: { email: 'alice@gmail.com' } }), makeDeps())
  assertEquals(res.status, 200)
  assertEquals(await res.json(), {})
})

Deno.test('blocks signup when new-user hourly budget is exhausted', async () => {
  const res = await handle(
    await signedPost({ user: { email: 'new@company.io' } }),
    makeDeps({
      checkSignup: async () => ({ allowed: false, reason: 'new_budget', retry_after: 1800 }),
    }),
  )
  assertEquals(res.status, 429)
  assertEquals(await res.json(), { error: { http_code: 429, message: 'otp_budget:1800' } })
})
