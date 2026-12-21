/**
 * review-login: the fixed sign-in code of the accounts app reviewers use (OpenAI and Anthropic
 * test the ChatGPT and Claude connectors, store reviewers may test the app; none of them can read
 * our mailbox). The accounts and the code are function secrets, never in the repository:
 * `REVIEW_ACCOUNTS` (emails, comma-separated) and `REVIEW_CODE` (8–10 digits, so it never looks
 * like the 6-digit email code). A right code gets a one-time magic-link token hash, which the app
 * turns into a session with `verifyOtp({ token_hash, type: 'email' })`, as with an emailed code.
 * Without both secrets the function does nothing. Any other email or code: the same 401.
 */

import { CORS, jsonError, rateLimiter, timingSafeEqual } from '../_shared/auth.ts'

export interface ReviewDeps {
  accounts: string[]
  code: string
  /** A one-time sign-in token hash for an existing account (Auth admin `generate_link`). */
  tokenHash: (email: string) => Promise<string | null>
  perMinute: number
  now?: () => number
}

export function depsFromDeno(): ReviewDeps {
  const url = Deno.env.get('SUPABASE_URL') ?? ''
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  return {
    accounts: (Deno.env.get('REVIEW_ACCOUNTS') ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    code: (Deno.env.get('REVIEW_CODE') ?? '').trim(),
    tokenHash: async (email) => {
      const res = await fetch(`${url}/auth/v1/admin/generate_link`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ type: 'magiclink', email }),
      })
      if (!res.ok) return null
      const body = (await res.json()) as {
        hashed_token?: string
        properties?: { hashed_token?: string }
      }
      return body.hashed_token ?? body.properties?.hashed_token ?? null
    },
    perMinute: 10,
  }
}

/** A review code: 8 to 10 digits (the app's code field takes up to 10 digits). */
export const isReviewCode = (code: string) => /^\d{8,10}$/.test(code)

const MAX_BODY = 2048
const MAX_EMAIL = 320
const allow = rateLimiter()

export async function handle(req: Request, deps: ReviewDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return jsonError(405, 'POST only')
  if (!deps.accounts.length || !isReviewCode(deps.code)) return jsonError(404, 'Not found')
  const clHeader = req.headers.get('content-length')
  if (clHeader !== null) {
    const cl = Number(clHeader)
    if (Number.isFinite(cl) && cl > MAX_BODY) return jsonError(413, 'Request too large')
  }
  let email = ''
  let code = ''
  try {
    const raw = await req.text()
    if (raw.length > MAX_BODY) return jsonError(413, 'Request too large')
    const body = JSON.parse(raw) as { email?: unknown; code?: unknown }
    email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    code = typeof body.code === 'string' ? body.code.trim() : ''
  } catch {
    return jsonError(400, 'Bad request')
  }
  if (email.length > MAX_EMAIL) return jsonError(400, 'Bad request')
  const now = (deps.now ?? Date.now)()
  // Check overall limit before allocating per-email keys so random-email floods cannot churn memory.
  if (!allow('all', deps.perMinute * 3, now) || !allow(`email:${email}`, deps.perMinute, now)) {
    return jsonError(429, 'Too many attempts')
  }
  if (!deps.accounts.includes(email) || !timingSafeEqual(code, deps.code)) {
    return jsonError(401, 'Invalid code')
  }
  const tokenHash = await deps.tokenHash(email)
  if (!tokenHash) return jsonError(502, 'Could not sign in')
  return new Response(JSON.stringify({ token_hash: tokenHash }), {
    headers: { ...CORS, 'Content-Type': 'application/json' },
  })
}
