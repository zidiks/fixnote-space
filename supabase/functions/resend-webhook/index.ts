import { createClient } from 'npm:@supabase/supabase-js@2'
import type { HourlyAuthStats } from '../_shared/auth-guard.ts'
import { createTelegramAlerter, handle, type ResendWebhookDeps } from './handler.ts'

const db = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false } },
)

const env = (name: string) => Deno.env.get(name)?.trim() || null

const deps: ResendWebhookDeps = {
  webhookSecret: env('RESEND_WEBHOOK_SECRET') ?? '',
  alert: createTelegramAlerter(env('METRICS_BOT_TOKEN'), env('METRICS_CHAT_ID')),
  async claimEvent(svixId) {
    const { data, error } = await db.rpc('claim_resend_event', { p_svix_id: svixId })
    if (error) throw new Error(`claim_resend_event: ${error.message}`)
    return data === true
  },
  async recordSuppression(emailHash, reason) {
    const { data, error } = await db.rpc('record_email_suppression', {
      p_email_hash: emailHash,
      p_reason: reason,
    })
    if (error) throw new Error(`record_email_suppression: ${error.message}`)
    return (data ?? {}) as { stats?: HourlyAuthStats }
  },
}

Deno.serve((req) => handle(req, deps))
