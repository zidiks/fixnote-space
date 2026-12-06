import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import { sha256Hex } from '../_shared/auth-guard.ts'
import { signStandardWebhook } from '../_shared/webhook.ts'
import { handle, type ResendWebhookDeps } from './handler.ts'

const SECRET = 'whsec_dGVzdC1yZXNlbmQtd2ViaG9vay1zZWNyZXQta2V5IQ=='
const NOW_MS = 1_750_000_000_000
const NOW_SEC = Math.floor(NOW_MS / 1000)

async function svixPost(body: unknown): Promise<Request> {
  const raw = JSON.stringify(body)
  const id = 'msg_resend_1'
  const sig = await signStandardWebhook(raw, id, NOW_SEC, SECRET)
  return new Request('http://fn/resend-webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'svix-id': id,
      'svix-timestamp': String(NOW_SEC),
      'svix-signature': sig,
    },
    body: raw,
  })
}

Deno.test('suppresses permanent bounced emails and alerts on complaints', async () => {
  const recorded: { hash: string; reason: string }[] = []
  let alertMsg = ''
  const deps: ResendWebhookDeps = {
    webhookSecret: SECRET,
    recordSuppression: async (hash, reason) => {
      recorded.push({ hash, reason })
      return { stats: { should_alert: reason === 'complaint', complaints: 1 } }
    },
    alert: async (t) => {
      alertMsg = t
    },
    now: () => NOW_MS,
  }

  const bounce = await handle(
    await svixPost({
      type: 'email.bounced',
      data: { to: ['Dead@Example.com'], bounce: { type: 'Permanent' } },
    }),
    deps,
  )
  assertEquals(bounce.status, 200)
  assertEquals(recorded.length, 1)
  assertEquals(recorded[0]?.hash, await sha256Hex('dead@example.com'))
  assertEquals(recorded[0]?.reason, 'bounce')

  // Transient bounce is ignored.
  const soft = await handle(
    await svixPost({
      type: 'email.bounced',
      data: { to: ['temp@example.com'], bounce: { type: 'Transient' } },
    }),
    deps,
  )
  assertEquals(soft.status, 200)
  assertEquals(recorded.length, 1)

  // Spam complaint suppresses and triggers Telegram alert.
  const complaint = await handle(
    await svixPost({
      type: 'email.complained',
      data: { to: ['angry@example.com'] },
    }),
    deps,
  )
  assertEquals(complaint.status, 200)
  assertEquals(recorded.length, 2)
  assertStringIncludes(alertMsg, 'complaint')
})
