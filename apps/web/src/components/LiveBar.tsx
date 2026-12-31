import { useTranslation } from '@fixnote/i18n'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@fixnote/ui'
import { Bot, CloudOff, Users } from 'lucide-react'
import { useEffect, useReducer, useRef, useState } from 'react'
import { toast } from 'sonner'
import { onSharedSync, useAccount } from '../lib/account/account'
import { useLlm } from '../lib/assistant/llm'
import { type LiveEditing, openShared } from '../lib/collab/live'
import { aiIn, initials, type LiveUser, onColor, othersIn } from '../lib/collab/people'

/**
 * A shared note's live editing while it is open: the room is joined when the note opens (and the
 * account is unlocked) and left when it closes. `failed` when this device cannot open it (signed
 * out): the note is then edited as plain text and sync brings the edits in later. When the owner
 * changes this account's role, the room is joined again with the new one (which also makes the
 * server check the channel access again); `onLost` when access is taken away.
 */
export function useSharedLive(sharedId: string | null, onLost?: () => void, isSkill = false) {
  const { t } = useTranslation()
  const phase = useAccount((s) => s.phase)
  const localOnly = useLlm((s) => s.localOnly)
  const [live, setLive] = useState<LiveEditing | null>(null)
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  const [generation, reopen] = useReducer((n: number) => n + 1, 0)
  const lost = useRef(onLost)
  lost.current = onLost
  const current = useRef(live)
  current.current = live

  useEffect(() => {
    if (!sharedId || localOnly) return
    return onSharedSync((report) => {
      if (report.removed.some((r) => r.sharedId === sharedId && !r.kept)) {
        lost.current?.()
        return
      }
      const change = report.roles.find((r) => r.sharedId === sharedId)
      if (change) {
        toast(t(change.role === 'view' ? 'people.nowView' : 'people.nowEdit'))
        reopen()
      } else if (report.pulledIds.includes(sharedId)) {
        if (current.current) void current.current.refresh()
        else reopen()
      }
    })
  }, [sharedId, localOnly, t])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `generation` rejoins the room
  useEffect(() => {
    if (!sharedId || localOnly) {
      setFailed(Boolean(sharedId))
      setOpening(false)
      return
    }
    if (phase === 'loading') {
      // Wait for account unlock instead of flashing a solo fallback editor.
      setOpening(true)
      setFailed(false)
      return
    }
    if (phase !== 'ready') {
      setFailed(true)
      setOpening(false)
      return
    }
    let alive = true
    let opened: LiveEditing | null = null
    setOpening(true)
    setFailed(false)
    void openShared(sharedId, isSkill)
      .then((l) => {
        if (!alive) {
          l?.close()
          return
        }
        opened = l
        setLive(l)
        setFailed(!l)
      })
      .catch(() => alive && setFailed(true))
      .finally(() => alive && setOpening(false))
    return () => {
      alive = false
      opened?.close()
      setLive(null)
    }
  }, [sharedId, phase, localOnly, generation, isSkill])

  return { live, opening, failed }
}

/** How many faces the stack shows before "+N". */
const MAX_FACES = 4
/** Grace period before showing "Offline" while joining a room or during a brief reconnect. */
const OFFLINE_GRACE_MS = 2500

/**
 * Immediate placeholder bar shown while a shared note (or a brand-new note in a shared folder)
 * connects to its live room, matching `LiveBar`'s exact geometry so the editor never shifts down
 * mid-typing when live presence arrives.
 */
export function PendingLiveBar({
  isSkill = false,
  readOnly = false,
  embedded = false,
}: {
  isSkill?: boolean
  readOnly?: boolean
  embedded?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div
      className={
        embedded
          ? 'flex min-h-10 items-center gap-2 py-2 pr-3 pl-3.5 text-sm'
          : 'mt-3 flex min-h-11 items-center gap-2 rounded-md border border-sidebar-border bg-card py-2 pr-2.5 pl-3.5 text-sm'
      }
    >
      <Users className="size-4 shrink-0 text-brand" />
      <span className="min-w-0 flex-1 truncate">
        {isSkill ? t('people.sharedSkill') : t('people.shared')}
        {readOnly ? <span className="text-muted-foreground"> · {t('people.readOnly')}</span> : null}
      </span>
    </div>
  )
}

/** Under the note header of a shared note/skill: that it is shared, and who is in it now. */
export function LiveBar({
  live,
  isSkill = false,
  embedded = false,
}: {
  live: LiveEditing
  isSkill?: boolean
  /** Inside a combined Shared + Skill card: omit outer margin/border. */
  embedded?: boolean
}) {
  const { t } = useTranslation()
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    const signature = () => {
      const others = othersIn(live.session.awareness)
        .map((u) => `${u.clientId}:${u.email}:${u.name}:${u.role}:${u.color}`)
        .join('|')
      const ai = aiIn(live.session.awareness)
        .map((a) => `${a.clientId}:${a.askedBy}:${a.self}`)
        .join('|')
      return `${live.session.connected ? 1 : 0};${others};${ai}`
    }
    let prev = signature()
    const maybeRefresh = () => {
      const next = signature()
      if (next === prev) return
      prev = next
      refresh()
    }
    live.session.awareness.on('change', maybeRefresh)
    live.session.onConnection = maybeRefresh
    return () => {
      live.session.awareness.off('change', maybeRefresh)
      live.session.onConnection = undefined
    }
  }, [live])
  const connected = live.session.connected
  const [offlineSession, setOfflineSession] = useState<LiveEditing | null>(null)
  useEffect(() => {
    if (connected) {
      setOfflineSession(null)
      return
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setOfflineSession(live)
      return
    }
    setOfflineSession(null)
    const timer = setTimeout(() => setOfflineSession(live), OFFLINE_GRACE_MS)
    const onBrowserOffline = () => {
      clearTimeout(timer)
      setOfflineSession(live)
    }
    window.addEventListener('offline', onBrowserOffline)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('offline', onBrowserOffline)
    }
  }, [live, connected])
  // Out of the room (no network): edits stay on this device and go out when it is back.
  const offline =
    !connected &&
    (offlineSession === live || (typeof navigator !== 'undefined' && navigator.onLine === false))

  // Everyone in the note now, this person last (as the others see them).
  const people: (LiveUser & { clientId: number; self?: boolean })[] = [
    ...othersIn(live.session.awareness),
    { ...live.user, clientId: live.session.doc.clientID, self: true },
  ]
  // The assistant writing for someone shows as one more face, with who asked it.
  const ai = aiIn(live.session.awareness)
  const shown = people.slice(-MAX_FACES)
  const rest = people.slice(0, -MAX_FACES)
  const offlineHint = t(live.readOnly ? 'people.offlineView' : 'people.offline')
  const who = (u: LiveUser & { self?: boolean }) =>
    `${u.email || u.name}${u.self ? ` · ${t('people.you')}` : ''}`
  const roleLabel = (u: LiveUser) =>
    u.role === 'owner'
      ? t('people.owner')
      : u.role === 'admin'
        ? t('people.roleAdmin')
        : u.role === 'view'
          ? isSkill
            ? t('people.roleReader')
            : t('people.roleView')
          : isSkill
            ? t('people.roleModerator')
            : t('people.roleEdit')

  return (
    <div
      className={
        embedded
          ? 'flex min-h-10 items-center gap-2 py-2 pr-3 pl-3.5 text-sm'
          : 'mt-3 flex min-h-11 items-center gap-2 rounded-md border border-sidebar-border bg-card py-2 pr-2.5 pl-3.5 text-sm'
      }
    >
      {offline ? (
        <CloudOff className="size-4 shrink-0 text-muted-foreground" />
      ) : (
        <Users className="size-4 shrink-0 text-brand" />
      )}
      <span className="min-w-0 flex-1 truncate" title={offline ? offlineHint : undefined}>
        {isSkill ? t('people.sharedSkill') : t('people.shared')}
        {live.readOnly ? (
          <span className="text-muted-foreground"> · {t('people.readOnly')}</span>
        ) : null}
        {offline ? <span className="text-muted-foreground"> · {offlineHint}</span> : null}
      </span>
      <div className="flex shrink-0 items-center -space-x-1.5">
        {rest.length ? (
          <HoverCard>
            <HoverCardTrigger asChild>
              <span className="flex size-6 cursor-default items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-card">
                +{rest.length}
              </span>
            </HoverCardTrigger>
            <HoverCardContent side="bottom" align="end" className="space-y-1.5">
              {rest.map((u) => (
                <div key={u.clientId}>
                  <p className="font-medium">{who(u)}</p>
                  <p className="text-xs text-muted-foreground">{roleLabel(u)}</p>
                </div>
              ))}
            </HoverCardContent>
          </HoverCard>
        ) : null}
        {ai.map((a) => (
          <HoverCard key={`ai-${a.clientId}`}>
            <HoverCardTrigger asChild>
              <span
                role="img"
                aria-label={t('people.ai')}
                className="flex size-6 cursor-default items-center justify-center rounded-full bg-foreground text-background ring-2 ring-card"
              >
                <Bot className="size-4 animate-pulse" />
              </span>
            </HoverCardTrigger>
            <HoverCardContent side="bottom" align="end">
              <p className="font-medium">{t('people.ai')}</p>
              <p className="text-xs text-muted-foreground">
                {a.self ? t('people.aiForYou') : t('people.aiFor', { name: a.askedBy })}
              </p>
            </HoverCardContent>
          </HoverCard>
        ))}
        {shown.map((u) => (
          <HoverCard key={u.clientId}>
            <HoverCardTrigger asChild>
              <span
                className="flex size-6 cursor-default items-center justify-center rounded-full text-[10px] font-medium ring-2 ring-card"
                style={{ backgroundColor: u.color, color: onColor(u.color) }}
              >
                {initials(u.email || u.name)}
              </span>
            </HoverCardTrigger>
            <HoverCardContent side="bottom" align="end">
              <p className="font-medium">{who(u)}</p>
              <p className="text-xs text-muted-foreground">{roleLabel(u)}</p>
            </HoverCardContent>
          </HoverCard>
        ))}
      </div>
    </div>
  )
}
