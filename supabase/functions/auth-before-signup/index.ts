import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  type BeforeSignupDeps,
  createTelegramAlerter,
  handle,
  type SignupCheckResult,
} from './handler.ts'

const db = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false } },
)

const env = (name: string) => Deno.env.get(name)?.trim() || null

const deps: BeforeSignupDeps = {
  hookSecret: env('BEFORE_USER_CREATED_HOOK_SECRET') ?? '',
  alert: createTelegramAlerter(env('METRICS_BOT_TOKEN'), env('METRICS_CHAT_ID')),
  async isDisposableDomain(domain) {
    const { data, error } = await db.rpc('is_disposable_domain', { p_domain: domain })
    if (error) return false
    return data === true
  },
  async checkSignup(params): Promise<SignupCheckResult> {
    const { data, error } = await db.rpc('auth_check_signup', {
      p_email_hash: params.emailHash,
      p_canon_hash: params.canonHash,
      p_domain_hash: params.domainHash,
      p_is_major_provider: params.isMajorProvider,
      p_is_disposable: params.isDisposable,
    })
    if (error) throw new Error(`auth_check_signup: ${error.message}`)
    return (data ?? { allowed: true }) as SignupCheckResult
  },
}

Deno.serve((req) => handle(req, deps))
