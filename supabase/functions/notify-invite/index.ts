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
  appUrl: Deno.env.get('APP_URL') ?? 'https://app.fixnote.space',
  async isSuppressed(email) {
    const hash = await sha256Hex(normalizeEmail(email).lower)
    const { data, error } = await db.rpc('is_email_suppressed', { p_email_hash: hash })
    return !error && data === true
  },
  async lookupInvite({ callerId, kind, sharedId, recipientUserId }): Promise<InviteRecord | null> {
    const table = kind === 'folder' ? 'shared_folder_members' : 'shared_note_members'
    const keyCol = kind === 'folder' ? 'folder_id' : 'note_id'
    const { data, error } = await db
      .from(table)
      .select('user_id, email, role, accepted')
      .eq(keyCol, sharedId)
      .in('user_id', [callerId, recipientUserId])
    if (error || !data) return null
    type Row = { user_id: string; email: string; role: string; accepted: boolean }
    const rows = data as Row[]
    const owner = rows.find((r) => r.user_id === callerId && r.role === 'owner')
    const recipient = rows.find(
      (r) => r.user_id === recipientUserId && !r.accepted && isInviteRole(r.role),
    )
    if (!owner || !recipient || !isInviteRole(recipient.role)) return null

    let recipientLang: string | null = null
    try {
      const { data: userData } = await db.auth.admin.getUserById(recipientUserId)
      const lang = userData?.user?.user_metadata?.lang
      if (typeof lang === 'string') recipientLang = lang
    } catch {
      // Fallback to default language when metadata lookup fails.
    }

    return {
      ownerEmail: owner.email,
      recipientEmail: recipient.email,
      role: recipient.role,
      recipientLang,
    }
  },
}

Deno.serve((req) => handle(req, deps))
