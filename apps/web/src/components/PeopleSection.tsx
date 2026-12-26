import {
  type FolderRole,
  type Note,
  PersonNotFoundError,
  type SharedMember,
  type SharedNotes,
  type SharedRole,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  cn,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FolderOpen, UserPlus, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { useUi } from '../app/store'
import { requestSync, sharedContext } from '../lib/account/account'
import { track } from '../lib/analytics'
import { errorMessage } from '../lib/errors'
import { isFree, showProPrompt } from '../lib/plan'
import { useFolders, useInvalidateNotes } from '../lib/queries'

const MEMBERS = 'shared-members'
const KNOWN_EMAILS = 'shared-known-emails'
const LOCAL_EMAILS_PREFIX = 'fixnote.share-emails:'
const MAX_LOCAL_EMAILS = 50

function readLocalEmails(userId: string): string[] {
  try {
    const raw = localStorage.getItem(`${LOCAL_EMAILS_PREFIX}${userId}`)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function rememberLocalEmail(userId: string, email: string) {
  const trimmed = email.trim()
  if (!trimmed) return
  try {
    const key = trimmed.toLowerCase()
    const next = [
      trimmed,
      ...readLocalEmails(userId).filter((e) => e.trim().toLowerCase() !== key),
    ].slice(0, MAX_LOCAL_EMAILS)
    localStorage.setItem(`${LOCAL_EMAILS_PREFIX}${userId}`, JSON.stringify(next))
  } catch {
    // Storage unavailable (private mode).
  }
}

/**
 * Autocomplete dropdown for known collaborator emails, rendered in a portal so the modal's
 * overflow container never clips it.
 */
function EmailSuggestions({
  anchorRef,
  listId,
  items,
  activeIndex,
  onHover,
  onPick,
}: {
  anchorRef: React.RefObject<HTMLDivElement | null>
  listId: string
  items: string[]
  activeIndex: number
  onHover: (index: number) => void
  onPick: (email: string) => void
}) {
  const [rect, setRect] = useState<{ left: number; top: number; width: number } | null>(null)

  useLayoutEffect(() => {
    const place = () => {
      const el = anchorRef.current
      if (!el) return
      const box = el.getBoundingClientRect()
      setRect({ left: box.left, top: box.bottom + 4, width: box.width })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchorRef])

  if (!rect || !items.length) return null

  return createPortal(
    <div
      id={listId}
      role="listbox"
      style={{ left: rect.left, top: rect.top, width: rect.width }}
      // Keep focus on the email input while clicking an option.
      onMouseDown={(e) => e.preventDefault()}
      className="pointer-events-auto fixed z-[60] max-h-48 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-float"
    >
      {items.map((addr, i) => (
        <button
          key={addr}
          type="button"
          role="option"
          aria-selected={i === activeIndex}
          onMouseEnter={() => onHover(i)}
          onClick={() => onPick(addr)}
          className={cn(
            'flex w-full items-center truncate rounded-md px-2.5 py-1.5 text-left text-sm transition-colors',
            i === activeIndex ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
          )}
        >
          <span className="truncate">{addr}</span>
        </button>
      ))}
    </div>,
    document.body,
  )
}

/** What is shared: a note, or a folder (with all its notes). */
export type PeopleTarget = { kind: 'note'; note: Note } | { kind: 'folder'; folderId: string }

/** The calls for a note or a folder, so the section below is the same for both. */
function actions(shared: SharedNotes, target: PeopleTarget) {
  if (target.kind === 'note')
    return {
      share: () => shared.share(target.note.id),
      members: (id: string) => shared.members(id),
      invite: (id: string, email: string, role: FolderRole) =>
        shared.invite(id, email, role === 'view' ? 'view' : 'edit'),
      setRole: (id: string, user: string, role: FolderRole) =>
        shared.setRole(id, user, role === 'view' ? 'view' : 'edit'),
      remove: (id: string, user: string) => shared.removeMember(id, user),
      leave: (id: string) => shared.leave(id),
      unshare: (id: string) => shared.unshare(id),
    }
  return {
    share: () => shared.shareFolder(target.folderId),
    members: (id: string) => shared.folderMembers(id),
    invite: (id: string, email: string, role: FolderRole) => shared.inviteToFolder(id, email, role),
    setRole: (id: string, user: string, role: FolderRole) => shared.setFolderRole(id, user, role),
    remove: (id: string, user: string) => shared.removeFolderMember(id, user),
    leave: (id: string) => shared.leaveFolder(id),
    unshare: (id: string) => shared.unshareFolder(id),
  }
}

/**
 * People a note or folder is shared with: invite by email (they must have a Fixnote account and
 * accept), change what they may do, remove them; a member can leave. The key goes to each person
 * sealed to their own key, so the server never reads the notes.
 */
export function PeopleSection({ target, onDone }: { target: PeopleTarget; onDone: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const invalidate = useInvalidateNotes()
  const folders = useFolders().data ?? []
  const ctx = sharedContext()
  // The shared note or folder behind it, and (for a note) the shared folder it came through.
  const info = useQuery({
    queryKey: [
      MEMBERS,
      'info',
      target.kind,
      target.kind === 'note' ? target.note.id : target.folderId,
      // Shared for the first time from here: ask again once the note knows its shared id.
      target.kind === 'note' ? target.note.sharedId : null,
    ],
    queryFn: async () => {
      if (!ctx) return null
      if (target.kind === 'folder') {
        const folder = await ctx.shared.folder(target.folderId)
        return { sharedId: folder?.sharedId ?? null, viaFolder: null }
      }
      const doc = target.note.sharedId ? await ctx.shared.doc(target.note.sharedId) : null
      const via = doc?.folderSharedId ? await ctx.shared.folderOf(target.note.folderId) : null
      return { sharedId: target.note.sharedId, viaFolder: via?.folderId ?? null }
    },
    enabled: Boolean(ctx),
  })
  const sharedId = info.data?.sharedId ?? null
  const members = useQuery({
    queryKey: [MEMBERS, target.kind, sharedId],
    queryFn: () => (ctx && sharedId ? actions(ctx.shared, target).members(sharedId) : []),
    enabled: Boolean(ctx && sharedId),
    // Someone may have left or been added on another device since: always ask when opened.
    refetchOnMount: 'always',
  })
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<FolderRole>('edit')
  // The action running now (its button shows a spinner; the others wait).
  const [busy, setBusy] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [localEmails, setLocalEmails] = useState<string[]>(() =>
    ctx ? readLocalEmails(ctx.userId) : [],
  )
  const inputWrapRef = useRef<HTMLDivElement>(null)
  const listId = useId()

  const knownEmailsQuery = useQuery({
    queryKey: [KNOWN_EMAILS, ctx?.userId ?? ''],
    queryFn: () => (ctx ? ctx.shared.knownEmails() : []),
    enabled: Boolean(ctx),
    staleTime: 30_000,
  })

  useEffect(() => {
    setLocalEmails(ctx ? readLocalEmails(ctx.userId) : [])
  }, [ctx])

  const suggestions = useMemo(() => {
    if (!ctx) return []
    const excluded = new Set<string>([ctx.email.toLowerCase()])
    for (const m of members.data ?? []) excluded.add(m.email.toLowerCase())
    const seen = new Set<string>()
    const merged: string[] = []
    for (const raw of [...(knownEmailsQuery.data ?? []), ...localEmails]) {
      const clean = raw.trim()
      if (!clean) continue
      const lower = clean.toLowerCase()
      if (excluded.has(lower) || seen.has(lower)) continue
      seen.add(lower)
      merged.push(clean)
    }
    const q = email.trim().toLowerCase()
    const filtered = q ? merged.filter((addr) => addr.toLowerCase().includes(q)) : merged
    // Hide exact match once the user already finished typing or picked it.
    if (q && filtered.length === 1 && filtered[0]?.toLowerCase() === q) return []
    return filtered.slice(0, 8)
  }, [ctx, members.data, knownEmailsQuery.data, localEmails, email])

  const showSuggestions = focused && !dismissed && suggestions.length > 0
  const safeActiveIndex = Math.min(activeIndex, Math.max(0, suggestions.length - 1))

  if (!ctx || !info.data) return null
  const isFolder = target.kind === 'folder'
  const roleLabel = (r: SharedRole) => {
    if (r === 'owner') return t('people.owner')
    if (r === 'admin') return t('people.roleAdmin')
    if (r === 'view') return isFolder ? t('people.roleReader') : t('people.roleView')
    return isFolder ? t('people.roleModerator') : t('people.roleEdit')
  }
  const calls = actions(ctx.shared, target)
  const viaFolder = folders.find((f) => f.id === info.data?.viaFolder)

  const myRole: SharedRole = sharedId
    ? (members.data?.find((m) => m.userId === ctx.userId)?.role ?? 'view')
    : 'owner'
  const owner = myRole === 'owner'

  const act = async (key: string, task: () => Promise<unknown>, done?: string) => {
    setBusy(key)
    try {
      await task()
      await qc.invalidateQueries({ queryKey: [MEMBERS] })
      await invalidate()
      requestSync()
      if (done) toast(done)
      return true
    } catch (err) {
      toast.error(
        err instanceof PersonNotFoundError
          ? t('people.notFound', { email: err.email })
          : t('people.failed', { error: errorMessage(err) }),
      )
      return false
    } finally {
      setBusy(null)
    }
  }

  const invite = (address: string, as: FolderRole, key = 'invite') => {
    // Inviting someone new is part of Pro; asking again someone already invited is not.
    if (key === 'invite' && isFree()) {
      showProPrompt('share')
      return Promise.resolve()
    }
    return act(
      key,
      async () => {
        if (address.toLowerCase() === ctx.email.toLowerCase()) throw new Error(t('people.self'))
        const id = sharedId ?? (await calls.share())
        await calls.invite(id, address, as)
        rememberLocalEmail(ctx.userId, address)
        setLocalEmails(readLocalEmails(ctx.userId))
        void qc.invalidateQueries({ queryKey: [KNOWN_EMAILS] })
        setEmail('')
      },
      target.kind === 'folder'
        ? t('people.invitedFolder', { email: address })
        : t('people.invited', { email: address }),
    ).then((invited) => {
      track(invited ? 'share_invited' : 'share_invite_failed')
      return invited
    })
  }

  const status = (m: SharedMember) =>
    m.accepted ? null : ctx.shared.isExpired(m) ? t('people.expired') : t('people.pending')

  return (
    <section className="space-y-3">
      {viaFolder ? (
        <p className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          <FolderOpen className="mt-0.5 size-4 shrink-0 text-brand" />
          <span>{t('people.inFolder', { name: viaFolder.name })}</span>
        </p>
      ) : null}

      {owner ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (email.includes('@') && !busy) void invite(email.trim(), role)
          }}
        >
          <div ref={inputWrapRef} className="relative min-w-0 flex-1 basis-48">
            <Input
              type="email"
              role="combobox"
              aria-expanded={showSuggestions}
              aria-controls={showSuggestions ? listId : undefined}
              aria-autocomplete="list"
              autoComplete="off"
              value={email}
              onFocus={() => {
                setFocused(true)
                setDismissed(false)
                setActiveIndex(0)
              }}
              onBlur={() => setFocused(false)}
              onChange={(e) => {
                setEmail(e.currentTarget.value)
                setDismissed(false)
                setActiveIndex(0)
              }}
              onKeyDown={(e) => {
                if (!showSuggestions) return
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setActiveIndex((safeActiveIndex + 1) % suggestions.length)
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setActiveIndex((safeActiveIndex - 1 + suggestions.length) % suggestions.length)
                } else if (e.key === 'Enter' && suggestions[safeActiveIndex]) {
                  e.preventDefault()
                  setEmail(suggestions[safeActiveIndex])
                  setDismissed(true)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  setDismissed(true)
                }
              }}
              placeholder={t('people.emailPlaceholder')}
              aria-label={t('people.emailPlaceholder')}
              className="h-9 w-full"
            />
            {showSuggestions ? (
              <EmailSuggestions
                anchorRef={inputWrapRef}
                listId={listId}
                items={suggestions}
                activeIndex={safeActiveIndex}
                onHover={setActiveIndex}
                onPick={(picked) => {
                  setEmail(picked)
                  setDismissed(true)
                }}
              />
            ) : null}
          </div>
          <Select value={role} onValueChange={(v) => setRole(v as FolderRole)}>
            <SelectTrigger className="h-9 w-auto" aria-label={t('people.role')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {isFolder ? (
                <>
                  <SelectItem value="admin">{t('people.roleAdmin')}</SelectItem>
                  <SelectItem value="edit">{t('people.roleModerator')}</SelectItem>
                  <SelectItem value="view">{t('people.roleReader')}</SelectItem>
                </>
              ) : (
                <>
                  <SelectItem value="edit">{t('people.roleEdit')}</SelectItem>
                  <SelectItem value="view">{t('people.roleView')}</SelectItem>
                </>
              )}
            </SelectContent>
          </Select>
          <Button
            type="submit"
            className="h-9"
            loading={busy === 'invite'}
            disabled={busy !== null || !email.includes('@')}
          >
            <UserPlus />
            {t('people.invite')}
          </Button>
        </form>
      ) : null}

      {members.data?.length ? (
        <ul className="divide-y rounded-lg border">
          {members.data.map((m) => (
            <li key={m.userId} className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate">
                  {m.email}
                  {m.userId === ctx.userId ? (
                    <span className="text-muted-foreground"> · {t('people.you')}</span>
                  ) : null}
                </span>
                {status(m) ? (
                  <span className="block text-xs text-muted-foreground">{status(m)}</span>
                ) : null}
              </span>
              {owner && sharedId && m.role !== 'owner' && ctx.shared.isExpired(m) ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8"
                  disabled={busy !== null}
                  loading={busy === `again:${m.userId}`}
                  onClick={() =>
                    void invite(m.email, m.role === 'owner' ? 'edit' : m.role, `again:${m.userId}`)
                  }
                >
                  {t('people.inviteAgain')}
                </Button>
              ) : null}
              {m.role === 'owner' ? (
                <span className="text-muted-foreground">{t('people.owner')}</span>
              ) : owner && sharedId ? (
                <>
                  <Select
                    value={m.role}
                    disabled={busy !== null}
                    onValueChange={(v) =>
                      void act(`role:${m.userId}`, () =>
                        calls.setRole(sharedId, m.userId, v as FolderRole),
                      )
                    }
                  >
                    <SelectTrigger className="h-8 w-auto" aria-label={t('people.role')}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {isFolder ? (
                        <>
                          <SelectItem value="admin">{t('people.roleAdmin')}</SelectItem>
                          <SelectItem value="edit">{t('people.roleModerator')}</SelectItem>
                          <SelectItem value="view">{t('people.roleReader')}</SelectItem>
                        </>
                      ) : (
                        <>
                          <SelectItem value="edit">{t('people.roleEdit')}</SelectItem>
                          <SelectItem value="view">{t('people.roleView')}</SelectItem>
                        </>
                      )}
                    </SelectContent>
                  </Select>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t('people.remove', { email: m.email })}
                    disabled={busy !== null}
                    loading={busy === `remove:${m.userId}` || busy === `role:${m.userId}`}
                    onClick={() =>
                      void act(`remove:${m.userId}`, () => calls.remove(sharedId, m.userId))
                    }
                  >
                    <X />
                  </Button>
                </>
              ) : (
                <span className="text-muted-foreground">{roleLabel(m.role)}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {sharedId && members.data?.length ? (
        <div className="flex justify-end">
          {owner ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              loading={busy === 'unshare'}
              onClick={() =>
                void act(
                  'unshare',
                  () => calls.unshare(sharedId),
                  target.kind === 'folder' ? t('people.unsharedFolder') : t('people.unshared'),
                )
              }
            >
              {t('people.unshare')}
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              loading={busy === 'leave'}
              onClick={async () => {
                const done = target.kind === 'folder' ? t('people.leftFolder') : t('people.left')
                if (await act('leave', () => calls.leave(sharedId), done)) {
                  onDone()
                  useUi.getState().navigate({ kind: 'home' })
                }
              }}
            >
              {target.kind === 'folder' ? t('people.leaveFolder') : t('people.leave')}
            </Button>
          )}
        </div>
      ) : null}
    </section>
  )
}
