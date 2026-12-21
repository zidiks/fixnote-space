import { createClient } from 'npm:@supabase/supabase-js@2'
import { type Allowance, envFromDeno, handle, type Meter } from './handler.ts'

// Service role: the allowance and the usage table are not the user's to write.
const db = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false } },
)

const REASON_MAP: Record<string, Allowance['reason']> = {
  plan: 'pro_required',
  month: 'month_limit',
  day: 'day_limit',
  busy: 'paused',
  pro_required: 'pro_required',
  month_limit: 'month_limit',
  day_limit: 'day_limit',
  paused: 'paused',
  unavailable: 'unavailable',
}

const meter: Meter = {
  async allowance(user) {
    const { data, error } = await db.rpc('ai_allowance', { p_user: user })
    // Fail closed if the allowance database is unreachable so quotas cannot be bypassed.
    if (error) {
      console.error('ai_allowance failed', error.message)
      return { ok: false, reason: 'unavailable' }
    }
    return data as Allowance
  },
  async record(user, tokens, requests, hard) {
    const { error } = await db.rpc('ai_record', {
      p_user: user,
      p_tokens: tokens,
      p_requests: requests,
      p_hard: hard,
    })
    if (error) console.error('ai_record failed', error.message)
  },
  async reserve(user, estTokens, requests, hard) {
    const { data, error } = await db.rpc('ai_reserve', {
      p_user: user,
      p_est_tokens: estTokens,
      p_requests: requests,
      p_hard: hard,
    })
    if (error || !data) {
      console.error('ai_reserve failed', error?.message ?? 'empty response')
      return { ok: false, reason: 'unavailable' }
    }
    const row = data as {
      ok?: boolean
      reason?: string | null
      used?: number
      limit?: number
      resets_at?: string
      reserved?: number
    }
    return {
      ok: row.ok === true,
      reason: row.reason ? (REASON_MAP[row.reason] ?? 'paused') : undefined,
      used: row.used,
      limit: row.limit,
      resets_at: row.resets_at,
      reserved: row.reserved,
    }
  },
  async reconcile(user, delta) {
    const { error } = await db.rpc('ai_reconcile', {
      p_user: user,
      p_token_delta: delta,
    })
    if (error) console.error('ai_reconcile failed', error.message)
  },
}

Deno.serve((req) => handle(req, envFromDeno(), Date.now(), meter))
