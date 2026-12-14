import { events, type Snapshot } from './report.ts'

const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const token = Deno.env.get('FIXNOTE_OVERVIEW_PROJECT_TOKEN')
const rest = `${Deno.env.get('SUPABASE_URL')}/rest/v1/`
async function request(path: string, body: unknown, method = 'POST') {
  const response = await fetch(rest + path, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  })
  if (!response.ok) throw new Error('Database request failed')
  return response
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response(null, { status: 405 })
  const ticket = req.headers.get('x-gift-ticket')
  if (!ticket || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(ticket))
    return new Response(null, { status: 403 })
  if (!token?.startsWith('phc_') || Deno.env.get('POSTHOG_PROJECT_ID') !== '381138')
    return new Response(null, { status: 503 })
  try {
    const snapshot: Snapshot | null = await (
      await request('rpc/gift_snapshot', { p_ticket: ticket })
    ).json()
    if (!snapshot) return new Response(null, { status: 403 })
    const response = await fetch('https://eu.i.posthog.com/batch/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify({ api_key: token, batch: await events(snapshot) }),
    })
    await response.body?.cancel()
    if (!response.ok) throw new Error('PostHog delivery failed')
    const ack = await request(
      `gift_exports?day=eq.${snapshot.day}`,
      { sent_at: new Date().toISOString() },
      'PATCH',
    )
    await ack.body?.cancel()
    return new Response(null, { status: 204 })
  } catch {
    console.error('gift-metrics: export failed')
    return new Response(null, { status: 502 })
  }
})
