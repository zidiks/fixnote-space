import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  createTelegramAlerter,
  handle,
  type OtpCheckResult,
  type SendEmailHookDeps,
} from './handler.ts'

const db = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false } },
)

const env = (name: string) => Deno.env.get(name)?.trim() || null

const deps: SendEmailHookDeps = {
  hookSecret: env('SEND_EMAIL_HOOK_SECRET') ?? '',
  resendApiKey: env('RESEND_API_KEY') ?? '',
  from: env('AUTH_EMAIL_FROM') ?? 'Fixnote <no-reply@fixnote.space>',
  replyTo: env('EMAIL_REPLY_TO') ?? 'support@fixnote.space',
  alert: createTelegramAlerter(env('METRICS_BOT_TOKEN'), env('METRICS_CHAT_ID')),
  async checkAndRecord(params): Promise<OtpCheckResult> {
    const { data, error } = await db.rpc('auth_check_and_record_otp', {
      p_email_hash: params.emailHash,
      p_canon_hash: params.canonHash,
      p_domain_hash: params.domainHash,
      p_is_existing: params.isExisting,
      p_is_major_provider: params.isMajorProvider,
      p_last_sign_in_at: params.lastSignInAt,
    })
    if (error) throw new Error(`auth_check_and_record_otp: ${error.message}`)
    return (data ?? { allowed: true }) as OtpCheckResult
  },
}

Deno.serve((req) => handle(req, deps))
