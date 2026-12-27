import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import {
  buildInviteEmail,
  handle,
  type NotifyInviteDeps,
  resetNotifyInviteStateForTests,
} from './handler.ts'

const CALLER_ID = '11111111-1111-4111-8111-111111111111'
const RECIPIENT_ID = '22222222-2222-4222-8222-222222222222'
const SHARED_ID = '33333333-3333-4333-8333-333333333333'

const post = (body: unknown) =>
  new Request('http://fn/notify-invite', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

function makeDeps(over: Partial<NotifyInviteDeps> = {}): NotifyInviteDeps {
  return {
    verifyAuth: async () => ({ id: CALLER_ID, email: 'alice@example.com' }),
    resendApiKey: 're_test_key',
    from: 'Fixnote <no-reply@fixnote.space>',
    replyTo: 'support@fixnote.space',
    appUrl: 'https://app.fixnote.space',
    lookupInvite: async () => ({
      ownerEmail: 'alice@example.com',
      recipientEmail: 'bob@example.com',
      role: 'edit',
      recipientLang: 'ru',
    }),
    fetch: async () => new Response(JSON.stringify({ id: 'email_1' }), { status: 200 }),
    now: () => 1_000_000,
    ...over,
  }
}

Deno.test('sends a zero-knowledge invite email via Resend with /?invites=1 link', async () => {
  resetNotifyInviteStateForTests()
  const sent: { body?: Record<string, unknown>; auth?: string | null } = {}
  const res = await handle(
    post({ kind: 'folder', sharedId: SHARED_ID, recipientUserId: RECIPIENT_ID }),
    makeDeps({
      fetch: async (_url, init) => {
        sent.auth = new Headers(init?.headers).get('authorization')
        sent.body = JSON.parse(String(init?.body))
        return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 })
      },
    }),
  )
  assertEquals(res.status, 200)
  assertEquals(await res.json(), { ok: true })
  assertEquals(sent.auth, 'Bearer re_test_key')
  assertEquals(sent.body?.to, ['bob@example.com'])
  assertEquals(sent.body?.reply_to, 'support@fixnote.space')
  assertEquals(
    typeof (sent.body?.headers as Record<string, unknown> | undefined)?.['X-Entity-Ref-ID'],
    'string',
  )
  assertEquals(String(sent.body?.subject).includes('@'), false)
  assertStringIncludes(String(sent.body?.html), 'alice@example.com')
  assertStringIncludes(String(sent.body?.html), 'https://app.fixnote.space/?invites=1')
  assertStringIncludes(String(sent.body?.html), 'Модератор')
})

Deno.test('rejects unauthenticated or non-owner requests', async () => {
  resetNotifyInviteStateForTests()
  const unauth = await handle(
    post({ kind: 'note', sharedId: SHARED_ID, recipientUserId: RECIPIENT_ID }),
    makeDeps({ verifyAuth: async () => null }),
  )
  assertEquals(unauth.status, 401)

  const forbidden = await handle(
    post({ kind: 'note', sharedId: SHARED_ID, recipientUserId: RECIPIENT_ID }),
    makeDeps({ lookupInvite: async () => null }),
  )
  assertEquals(forbidden.status, 403)
})

Deno.test('skips cleanly when RESEND_API_KEY is not configured', async () => {
  resetNotifyInviteStateForTests()
  const res = await handle(
    post({ kind: 'note', sharedId: SHARED_ID, recipientUserId: RECIPIENT_ID }),
    makeDeps({ resendApiKey: '' }),
  )
  assertEquals(res.status, 200)
  assertEquals(await res.json(), { ok: true, skipped: 'unconfigured' })
})

Deno.test('deduplicates repeated emails for the same invite within the cooldown window', async () => {
  resetNotifyInviteStateForTests()
  let calls = 0
  const deps = makeDeps({
    fetch: async () => {
      calls++
      return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 })
    },
  })
  const first = await handle(
    post({ kind: 'note', sharedId: SHARED_ID, recipientUserId: RECIPIENT_ID }),
    deps,
  )
  const second = await handle(
    post({ kind: 'note', sharedId: SHARED_ID, recipientUserId: RECIPIENT_ID }),
    deps,
  )
  assertEquals(first.status, 200)
  assertEquals(second.status, 200)
  assertEquals(await second.json(), { ok: true, skipped: 'recent' })
  assertEquals(calls, 1)
})

Deno.test('buildInviteEmail escapes HTML and localizes en/ru/es', () => {
  const en = buildInviteEmail({
    lang: 'en',
    kind: 'note',
    role: 'view',
    ownerEmail: 'a<script>@example.com',
    appUrl: 'https://app.fixnote.space/',
  })
  assertStringIncludes(en.html, 'a&lt;script&gt;@example.com')
  assertStringIncludes(en.html, 'https://app.fixnote.space/?invites=1')
  assertStringIncludes(en.html, 'Can view')

  const es = buildInviteEmail({
    lang: 'es',
    kind: 'folder',
    role: 'admin',
    ownerEmail: 'ana@example.com',
    appUrl: 'https://app.fixnote.space',
  })
  assertStringIncludes(es.html, 'Administrador')
  assertStringIncludes(es.html, 'Ver invitación')
})
