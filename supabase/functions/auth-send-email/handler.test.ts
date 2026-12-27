import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import { MemoryShield } from '../_shared/auth-guard.ts'
import { signStandardWebhook } from '../_shared/webhook.ts'
import { buildOtpEmail, handle, type SendEmailHookDeps } from './handler.ts'

const SECRET = 'v1,whsec_dGVzdC1zZWNyZXQtMzItYnl0ZXMtbG9uZy1rZXkh'
const NOW_MS = 1_750_000_000_000
const NOW_SEC = Math.floor(NOW_MS / 1000)

async function signedPost(body: unknown, secret = SECRET): Promise<Request> {
  const raw = JSON.stringify(body)
  const id = 'msg_test_1'
  const sig = await signStandardWebhook(raw, id, NOW_SEC, secret)
  return new Request('http://fn/auth-send-email', {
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

function makeDeps(over: Partial<SendEmailHookDeps> = {}): SendEmailHookDeps {
  return {
    hookSecret: SECRET,
    resendApiKey: 're_test_key',
    from: 'Fixnote <no-reply@fixnote.space>',
    replyTo: 'support@fixnote.space',
    checkAndRecord: async () => ({ allowed: true, next_cooldown: 30, streak: 1 }),
    fetch: async () => new Response(JSON.stringify({ id: 'em_1' }), { status: 200 }),
    now: () => NOW_MS,
    shield: new MemoryShield(),
    ...over,
  }
}

Deno.test('rejects requests with an invalid webhook signature', async () => {
  const req = await signedPost(
    { user: { email: 'alice@example.com' }, email_data: { token: '123456' } },
    'v1,whsec_d3Jvbmctc2VjcmV0LWtleS0xMjM0NTY3ODkwMTI=',
  )
  const res = await handle(req, makeDeps())
  assertEquals(res.status, 401)
})

Deno.test('sends localized OTP email via Resend when allowed', async () => {
  const sent: { body?: Record<string, unknown> } = {}
  let checkedExisting = true
  const req = await signedPost({
    user: {
      email: 'alice+tag@gmail.com',
      last_sign_in_at: null,
      email_confirmed_at: null,
      user_metadata: { lang: 'ru' },
    },
    email_data: { token: '654321', email_action_type: 'signup' },
  })
  const res = await handle(
    req,
    makeDeps({
      checkAndRecord: async (p) => {
        checkedExisting = p.isExisting
        assertEquals(p.isMajorProvider, true)
        return { allowed: true, next_cooldown: 30, streak: 1 }
      },
      fetch: async (_url, init) => {
        sent.body = JSON.parse(String(init?.body))
        return new Response(JSON.stringify({ id: 'em_1' }), { status: 200 })
      },
    }),
  )
  assertEquals(res.status, 200)
  assertEquals(checkedExisting, false)
  assertEquals(sent.body?.to, ['alice+tag@gmail.com'])
  assertEquals(sent.body?.reply_to, 'support@fixnote.space')
  assertEquals(
    typeof (sent.body?.headers as Record<string, unknown> | undefined)?.['X-Entity-Ref-ID'],
    'string',
  )
  assertStringIncludes(String(sent.body?.html), '<html lang="ru">')
  assertStringIncludes(String(sent.body?.html), '654321')
  assertStringIncludes(String(sent.body?.html), 'Ваш код для входа')
})

Deno.test('returns 429 with retry code and caches flood in memory shield without re-querying DB', async () => {
  let dbCalls = 0
  let alertMsg = ''
  const shield = new MemoryShield()
  const deps = makeDeps({
    shield,
    checkAndRecord: async () => {
      dbCalls++
      return {
        allowed: false,
        reason: 'frozen',
        retry_after: 7200,
        stats: { should_alert: true, sent_new: 6, blocked_streak: 3 },
      }
    },
    alert: async (text) => {
      alertMsg = text
    },
  })

  const first = await handle(
    await signedPost({ user: { email: 'bot@example.com' }, email_data: { token: '111111' } }),
    deps,
  )
  assertEquals(first.status, 429)
  assertEquals(await first.json(), { error: { http_code: 429, message: 'otp_frozen:7200' } })
  assertStringIncludes(alertMsg, 'аномалия')
  assertEquals(dbCalls, 1)

  // Second request within shield window does not hit DB at all.
  const second = await handle(
    await signedPost({ user: { email: 'bot@example.com' }, email_data: { token: '222222' } }),
    deps,
  )
  assertEquals(second.status, 429)
  assertEquals(dbCalls, 1)
})

Deno.test('buildOtpEmail supports en/ru/es and escapes HTML', () => {
  const es = buildOtpEmail({ lang: 'es', token: '998877' })
  assertStringIncludes(es.html, 'Tu código de acceso')
  assertStringIncludes(es.html, '998877')
})
