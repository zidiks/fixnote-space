import { createClient } from 'npm:@supabase/supabase-js@2'
import { denoJwtVerifier } from '../_shared/auth.ts'
import { normalizeEmail, sha256Hex } from '../_shared/auth-guard.ts'
import { handle, type InviteRecord, type InviteRole, type NotifyInviteDeps } from './handler.ts'

const db = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false } },
)

const isInviteRole = (v: unknown): v is InviteRole => v === 'admin' || v === 'edit' || v === 'view'

const deps: NotifyInviteDeps = {
  verifyAuth: denoJwtVerifier(),
  resendApiKey: Deno.env.get('RESEND_API_KEY') ?? '',
  from: Deno.env.get('INVITE_EMAIL_FROM') ?? 'Fixnote <no-reply@fixnote.space>',
  replyTo: Deno.env.get('EMAIL_REPLY_TO') ?? 'support@fixnote.space',
  appUrl: Deno.env.get('APP_URL') ?? 'https://app.fixnote.space',
  async isSuppressed(email) {
    const norm = normalizeEmail(email)
    const [lowerHash, canonHash] = await Promise.all([
      sha256Hex(norm.lower),
      sha256Hex(norm.canonical),
    ])
    const { data, error } = await db.rpc('is_email_suppressed', {
      p_email_hash: lowerHash,
      p_canon_hash: canonHash,
    })
    return !error && data === true
  },
  async lookupInvite({ callerId, kind, sharedId, recipientUserId }): Promise<InviteRecord | null> {
    const { data, error } = await db.rpc('claim_invite_notification', {
      p_kind: kind,
      p_shared: sharedId,
      p_recipient: recipientUserId,
      p_actor: callerId,
    })
    if (error || !data) return null
    const claimed = data as { role?: unknown; email?: unknown }
    if (!isInviteRole(claimed.role) || typeof claimed.email !== 'string' || !claimed.email) {
      return null
    }

    let recipientLang: string | null = null
    try {
      const { data: userData } = await db.auth.admin.getUserById(recipientUserId)
      const lang = userData?.user?.user_metadata?.lang
      if (typeof lang === 'string') recipientLang = lang
    } catch {
      // Fallback to default language when metadata lookup fails.
    }

    return {
      ownerEmail: '',
      recipientEmail: claimed.email,
      role: claimed.role,
      recipientLang,
    }
  },
}

Deno.serve((req) => handle(req, deps))
