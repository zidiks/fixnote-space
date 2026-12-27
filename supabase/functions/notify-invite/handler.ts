import { type AuthVerifier, CORS, jsonError, rateLimiter } from '../_shared/auth.ts'

export type InviteKind = 'note' | 'folder'
export type InviteRole = 'admin' | 'edit' | 'view'
export type EmailLang = 'en' | 'ru' | 'es'

export interface InviteRecord {
  ownerEmail: string
  recipientEmail: string
  role: InviteRole
  recipientLang?: string | null
}

export interface NotifyInviteDeps {
  verifyAuth: AuthVerifier
  resendApiKey: string
  from: string
  replyTo?: string
  appUrl: string
  lookupInvite(opts: {
    callerId: string
    kind: InviteKind
    sharedId: string
    recipientUserId: string
  }): Promise<InviteRecord | null>
  /** Optional bounce/complaint suppression check (email lowercase). */
  isSuppressed?(email: string): Promise<boolean>
  fetch?: typeof fetch
  now?: () => number
  perMinute?: number
  dedupWindowMs?: number
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const RESEND_URL = 'https://api.resend.com/emails'
const DEFAULT_PER_MINUTE = 20
const DEFAULT_DEDUP_MS = 10 * 60_000

const limitBySender = rateLimiter()
const recentInvites = new Map<string, number>()

export function normalizeLang(raw?: string | null): EmailLang {
  const code = (raw ?? '').trim().slice(0, 2).toLowerCase()
  if (code === 'ru' || code === 'es') return code
  return 'en'
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function roleLabel(lang: EmailLang, kind: InviteKind, role: InviteRole): string {
  if (lang === 'ru') {
    if (kind === 'folder') {
      if (role === 'admin') return 'Администратор'
      return role === 'view' ? 'Читатель' : 'Модератор'
    }
    return role === 'view' ? 'Только чтение' : 'Редактирование'
  }
  if (lang === 'es') {
    if (kind === 'folder') {
      if (role === 'admin') return 'Administrador'
      return role === 'view' ? 'Lector' : 'Moderador'
    }
    return role === 'view' ? 'Solo lectura' : 'Edición'
  }
  if (kind === 'folder') {
    if (role === 'admin') return 'Admin'
    return role === 'view' ? 'Reader' : 'Moderator'
  }
  return role === 'view' ? 'Can view' : 'Can edit'
}

export function buildInviteEmail(opts: {
  lang: EmailLang
  kind: InviteKind
  role: InviteRole
  ownerEmail: string
  appUrl: string
}): { subject: string; html: string; text: string } {
  const { lang, kind, role, ownerEmail } = opts
  const baseUrl = opts.appUrl.replace(/\/+$/, '')
  const openUrl = `${baseUrl}/?invites=1`
  const roleText = roleLabel(lang, kind, role)
  const safeFrom = escapeHtml(ownerEmail)
  const safeRole = escapeHtml(roleText)
  const safeUrl = escapeHtml(openUrl)

  const copy =
    lang === 'ru'
      ? {
          subject:
            kind === 'folder'
              ? 'Приглашение в общую папку в Fixnote'
              : 'Приглашение в общую заметку в Fixnote',
          heading: kind === 'folder' ? 'Вас пригласили в папку' : 'Вас пригласили в заметку',
          bodyHtml:
            kind === 'folder'
              ? `<strong>${safeFrom}</strong> поделился с вами общей папкой в Fixnote.`
              : `<strong>${safeFrom}</strong> поделился с вами заметкой в Fixnote.`,
          bodyText:
            kind === 'folder'
              ? `${ownerEmail} поделился с вами общей папкой в Fixnote.`
              : `${ownerEmail} поделился с вами заметкой в Fixnote.`,
          roleLine: `Доступ: ${roleText}`,
          roleLineHtml: `Доступ: <strong>${safeRole}</strong>`,
          cta: 'Открыть приглашение',
          footnote:
            'Названия и содержимое заметок зашифрованы сквозным шифрованием — вы увидите их после открытия в Fixnote.',
        }
      : lang === 'es'
        ? {
            subject:
              kind === 'folder'
                ? 'Invitación a una carpeta compartida en Fixnote'
                : 'Invitación a una nota compartida en Fixnote',
            heading:
              kind === 'folder' ? 'Te han invitado a una carpeta' : 'Te han invitado a una nota',
            bodyHtml:
              kind === 'folder'
                ? `<strong>${safeFrom}</strong> ha compartido una carpeta contigo en Fixnote.`
                : `<strong>${safeFrom}</strong> ha compartido una nota contigo en Fixnote.`,
            bodyText:
              kind === 'folder'
                ? `${ownerEmail} ha compartido una carpeta contigo en Fixnote.`
                : `${ownerEmail} ha compartido una nota contigo en Fixnote.`,
            roleLine: `Acceso: ${roleText}`,
            roleLineHtml: `Acceso: <strong>${safeRole}</strong>`,
            cta: 'Ver invitación',
            footnote:
              'Los títulos y el contenido están cifrados de extremo a extremo; los verás al abrir Fixnote.',
          }
        : {
            subject:
              kind === 'folder'
                ? 'Invitation to a shared folder in Fixnote'
                : 'Invitation to a shared note in Fixnote',
            heading:
              kind === 'folder'
                ? 'You’re invited to a shared folder'
                : 'You’re invited to a shared note',
            bodyHtml:
              kind === 'folder'
                ? `<strong>${safeFrom}</strong> shared a folder with you in Fixnote.`
                : `<strong>${safeFrom}</strong> shared a note with you in Fixnote.`,
            bodyText:
              kind === 'folder'
                ? `${ownerEmail} shared a folder with you in Fixnote.`
                : `${ownerEmail} shared a note with you in Fixnote.`,
            roleLine: `Access: ${roleText}`,
            roleLineHtml: `Access: <strong>${safeRole}</strong>`,
            cta: 'Open invitation',
            footnote:
              'Note titles and contents are end-to-end encrypted — you’ll see them once you open Fixnote.',
          }

  const html = `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${escapeHtml(copy.subject)}</title>
  </head>
  <body style="margin:0;padding:32px 16px;background:#fbfaf8;font-family:-apple-system,'Segoe UI',Inter,Arial,sans-serif;color:#2b2926">
    <div style="max-width:440px;margin:0 auto;background:#ffffff;border:1px solid #ece9e4;border-radius:14px;padding:28px">
      <p style="margin:0 0 20px;font-weight:600;font-size:15px">Fixnote</p>
      <h2 style="margin:0 0 12px;font-size:20px;line-height:1.3">${escapeHtml(copy.heading)}</h2>
      <p style="margin:0 0 8px;font-size:15px;line-height:1.5">${copy.bodyHtml}</p>
      <p style="margin:0 0 22px;font-size:14px;color:#57534e">${copy.roleLineHtml}</p>
      <p style="margin:0 0 22px">
        <a href="${safeUrl}" style="display:inline-block;padding:10px 18px;background:#2b2926;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:500">${escapeHtml(copy.cta)}</a>
      </p>
      <p style="margin:0 0 20px;font-size:12px;line-height:1.5;color:#77726b">${escapeHtml(copy.footnote)}</p>
      <p style="margin:0;padding-top:16px;border-top:1px solid #ece9e4;font-size:12px;color:#9c968e">Fixnote · fixnote.space</p>
    </div>
  </body>
</html>`

  const text = `${copy.heading}\n\n${copy.bodyText}\n${copy.roleLine}\n\n${copy.cta}: ${openUrl}\n\n${copy.footnote}\n\n--\nFixnote · https://fixnote.space`

  return { subject: copy.subject, html, text }
}

const okJson = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  })

export function resetNotifyInviteStateForTests() {
  recentInvites.clear()
}

export async function handle(req: Request, deps: NotifyInviteDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return jsonError(405, 'Method not allowed')

  const now = deps.now ? deps.now() : Date.now()
  const user = await deps.verifyAuth(req, now)
  if (!user) return jsonError(401, 'Unauthorized')

  let body: { kind?: unknown; sharedId?: unknown; recipientUserId?: unknown }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return jsonError(400, 'Invalid JSON body')
  }

  const kind = body.kind === 'note' || body.kind === 'folder' ? body.kind : null
  const sharedId = typeof body.sharedId === 'string' ? body.sharedId.trim() : ''
  const recipientUserId =
    typeof body.recipientUserId === 'string' ? body.recipientUserId.trim() : ''

  if (!kind || !UUID.test(sharedId) || !UUID.test(recipientUserId)) {
    return jsonError(400, 'Invalid invite parameters')
  }
  if (recipientUserId === user.id) {
    return jsonError(400, 'Cannot notify yourself')
  }

  if (!deps.resendApiKey) {
    return okJson({ ok: true, skipped: 'unconfigured' })
  }

  const perMinute = deps.perMinute ?? DEFAULT_PER_MINUTE
  if (!limitBySender(user.id, perMinute, now)) {
    return jsonError(429, 'Too many invite emails')
  }

  const dedupWindowMs = deps.dedupWindowMs ?? DEFAULT_DEDUP_MS
  const dedupKey = `${kind}:${sharedId}:${recipientUserId}`
  const lastSent = recentInvites.get(dedupKey)
  if (lastSent !== undefined && now - lastSent < dedupWindowMs) {
    return okJson({ ok: true, skipped: 'recent' })
  }
  // Claim the in-memory dedup slot before awaiting async work; release on failure.
  recentInvites.set(dedupKey, now)

  try {
    const record = await deps.lookupInvite({
      callerId: user.id,
      kind,
      sharedId,
      recipientUserId,
    })
    if (!record?.recipientEmail) {
      recentInvites.delete(dedupKey)
      return jsonError(403, 'Invitation not found')
    }

    if (deps.isSuppressed && (await deps.isSuppressed(record.recipientEmail).catch(() => false))) {
      return okJson({ ok: true, skipped: 'suppressed' })
    }

    const lang = normalizeLang(record.recipientLang)
    const ownerEmail = record.ownerEmail || user.email || 'Fixnote'
    const email = buildInviteEmail({
      lang,
      kind,
      role: record.role,
      ownerEmail,
      appUrl: deps.appUrl,
    })

    const fetcher = deps.fetch ?? fetch
    const res = await fetcher(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${deps.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: deps.from,
        ...(deps.replyTo ? { reply_to: deps.replyTo } : {}),
        to: [record.recipientEmail],
        subject: email.subject,
        html: email.html,
        text: email.text,
        headers: { 'X-Entity-Ref-ID': crypto.randomUUID() },
      }),
    })

    if (!res.ok) {
      recentInvites.delete(dedupKey)
      return jsonError(502, 'Email delivery failed')
    }

    // Keep in-memory dedup map bounded.
    if (recentInvites.size > 500) {
      for (const [k, ts] of recentInvites) {
        if (now - ts >= dedupWindowMs) recentInvites.delete(k)
      }
    }

    return okJson({ ok: true })
  } catch (err) {
    recentInvites.delete(dedupKey)
    throw err
  }
}
