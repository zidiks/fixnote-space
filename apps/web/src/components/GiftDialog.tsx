import { useTranslation } from '@fixnote/i18n'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Logo } from '@fixnote/ui'
import { ArrowUpRight, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useUi } from '../app/store'
import { refreshPlan, sharedContext, signOut, useAccount } from '../lib/account/account'
import { useLlm } from '../lib/assistant/llm'
import { dismissGift, forgetGift, useGift, watchGifts } from '../lib/gifts'
import { useBackLayer } from '../lib/nav-history'
import { usePlatform } from '../lib/platform'
import { supabase } from '../lib/supabase'
import { GiftWinter } from './GiftWinter'
import './gift-reveal.css'

const AccountFlow = lazy(() =>
  import('./settings/AccountSection').then((m) => ({ default: m.AccountFlow })),
)

type Gift = {
  state:
    | 'ready'
    | 'login'
    | 'unavailable'
    | 'claimed'
    | 'used'
    | 'wrong'
    | 'paid'
    | 'success'
    | 'offline'
    | 'local'
  reason?: 'exhausted'
  days?: 14 | null
  months?: 1 | 3 | 6 | 12 | null
  message?: string
  signature?: string
  friend?: boolean
  until?: string
  expires_at?: string | null
}

async function request(id: string, user?: string): Promise<Gift> {
  if (useLlm.getState().localOnly) return { state: 'local' }
  if (!supabase) return { state: 'offline' }
  try {
    const { data, error } = await supabase.rpc('pro_gift', {
      p_id: id,
      p_claim: !!user,
      p_account: user ?? null,
    })
    if (!error && data) return data
  } catch {}
  return { state: 'offline' }
}

export function GiftDialog() {
  const active = useGift((s) => s.active)
  const settings = useUi((s) => s.settings)
  useEffect(watchGifts, [])
  if (!active || settings) return null
  return <Presentation key={active} id={active} />
}

const titles = { 1: 'gift.month1', 3: 'gift.month3', 6: 'gift.month6', 12: 'gift.month12' } as const

function Presentation({ id }: { id: string }) {
  const { t } = useTranslation()
  const [intro] = useState(() => useGift.getState().animate)
  const loaded = useLlm((s) => s.loaded)
  const local = useLlm((s) => s.localOnly)
  const phase = useAccount((s) => s.phase)
  const user = phase === 'ready' ? sharedContext()?.userId : undefined
  const [busy, setBusy] = useState(false)
  // Validate a personal invitation as soon as the OTP is verified, before
  // creating a key or binding this device to a possibly different account.
  const email = useAccount((s) => s.email)
  const verified =
    phase === 'new-account' ||
    phase === 'confirm-phrase' ||
    phase === 'needs-phrase' ||
    phase === 'ready' ||
    phase === 'wrong-account'
  function close() {
    if (!busy) dismissGift()
  }
  useBackLayer(true, close)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        fullScreen
        data-back-layer
        data-intro={intro}
        className="gift-scene"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          event.currentTarget instanceof HTMLElement &&
            event.currentTarget.focus({ preventScroll: true })
        }}
      >
        <div aria-hidden className="gift-backdrop" />
        <div className="gift-toolbar" data-tauri-drag-region>
          <div className="fx-mac-inset flex">
            <Logo variant="mark" height={21} />
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('window.close')}
            onClick={close}
            disabled={busy}
          >
            <X className="size-[18px]" />
          </Button>
        </div>
        <div className="gift-center">
          <div className="gift-paper" data-reveal={intro}>
            {/* Only the account-specific letter remounts after verification. */}
            <GiftWinter />
            {loaded && phase !== 'loading' ? (
              <Letter
                key={local ? 'local' : verified ? email : 'guest'}
                id={id}
                user={user}
                busy={busy}
                setBusy={setBusy}
                close={close}
              />
            ) : (
              <Loading />
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Loading() {
  const { t } = useTranslation()
  return (
    <>
      <DialogTitle className="sr-only">{t('gift.title')}</DialogTitle>
      <DialogDescription
        className="gift-body gift-wait text-sm text-muted-foreground"
        role="status"
      >
        {t('common.loading')}
      </DialogDescription>
    </>
  )
}

function Letter({
  id,
  user,
  busy,
  setBusy,
  close,
}: {
  id: string
  user?: string
  busy: boolean
  setBusy: (busy: boolean) => void
  close: () => void
}) {
  const { t, i18n } = useTranslation()
  const web = usePlatform().kind === 'web'
  const email = useAccount((s) => s.email)
  const phase = useAccount((s) => s.phase)
  const ownerEmail = useAccount((s) => s.ownerEmail)
  const [gift, setGift] = useState<Gift>()
  const [intro] = useState(() => useGift.getState().animate)
  useEffect(() => {
    if (gift) return
    let live = true
    void request(id).then((value) => {
      if (!live) return
      setGift(value)
      // Skip the intro when the user's identity changes after login.
      if (useGift.getState().active === id) useGift.setState({ animate: false })
    })
    return () => {
      live = false
    }
  }, [id, gift])

  useEffect(() => {
    if (gift?.state === 'claimed' || gift?.state === 'unavailable' || gift?.state === 'success')
      forgetGift(id)
    if (gift?.state !== 'offline') return
    const online = () => {
      setGift(undefined)
    }
    window.addEventListener('online', online)
    return () => window.removeEventListener('online', online)
  }, [gift?.state, id])

  async function changeEmail() {
    setBusy(true)
    try {
      await signOut()
    } catch {
      setGift({ state: 'offline' })
    } finally {
      setBusy(false)
    }
  }

  async function claim() {
    if (!user || busy || sharedContext()?.userId !== user) return
    setBusy(true)
    const result = await request(id, user)
    setBusy(false)
    if (result.state === 'success' || result.state === 'claimed') {
      void refreshPlan(true)
    }
    setGift(result)
  }
  if (!gift) return <Loading />
  const state =
    phase === 'ready' && !user && gift.state !== 'local'
      ? 'offline'
      : user && gift.state === 'login'
        ? 'wrong'
        : gift.state === 'unavailable' && gift.reason === 'exhausted'
          ? 'exhausted'
          : gift.state
  const canCorrect =
    state === 'wrong' &&
    !ownerEmail &&
    (phase === 'new-account' || phase === 'needs-phrase' || phase === 'confirm-phrase')
  const valid = state === 'ready' || state === 'login'
  const signing = valid && !user
  const setup = signing && (phase !== 'signed-out' || !!ownerEmail)
  const illustrated =
    (valid && (!setup || phase === 'code-sent')) ||
    state === 'success' ||
    state === 'claimed' ||
    state === 'exhausted'
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(i18n.resolvedLanguage, { dateStyle: 'long' })
  const heading =
    state === 'success'
      ? t('gift.activated')
      : state === 'exhausted'
        ? t('gift.exhaustedTitle')
        : gift.days === 14
          ? t('gift.days14')
          : gift.months
            ? t(titles[gift.months])
            : t('gift.title')
  const message = valid
    ? gift.message || t(gift.friend ? 'gift.letter' : 'gift.teamLetter')
    : t(`gift.${state}`, { date: gift.until ? date(gift.until) : '' })
  return (
    <div className="gift-body" data-illustrated={illustrated}>
      <div className="space-y-2">
        <DialogTitle className="gift-title">
          {heading.replace('Fixnote Pro', 'Fixnote\u00a0Pro')}
        </DialogTitle>
        <DialogDescription
          className={setup ? 'sr-only' : 'gift-message whitespace-pre-line text-pretty'}
        >
          {message}
        </DialogDescription>
        {valid && !setup ? (
          <p className="gift-signature whitespace-pre-line">
            {gift.signature ||
              (gift.friend ? (
                t('gift.friend')
              ) : (
                <>
                  {t('gift.team')} <span className="sr-only">Fixnote</span>
                  <Logo
                    height={17}
                    intro={intro && !window.matchMedia('(prefers-reduced-motion: reduce)').matches}
                  />
                </>
              ))}
          </p>
        ) : null}
      </div>
      {valid ? (
        <div
          className={setup ? 'mt-4' : 'gift-actions mt-6 space-y-2.5 border-t border-dashed pt-5'}
        >
          {signing ? (
            <div className="gift-account">
              {!setup ? (
                <p className="mb-2 text-sm">
                  {t(state === 'login' ? 'gift.personal' : 'gift.emailHint')}
                </p>
              ) : null}
              <Suspense
                fallback={
                  <p role="status" className="gift-wait min-h-9 text-sm text-muted-foreground">
                    {t('common.loading')}
                  </p>
                }
              >
                <AccountFlow gift />
              </Suspense>
            </div>
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm">{email}</p>
              <Button loading={busy} onClick={() => void claim()}>
                {t('gift.accept')}
              </Button>
            </div>
          )}
          {!setup ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t('gift.noCard')}{' '}
              {gift.expires_at ? (
                <span className="inline-block max-w-full">
                  {t('gift.expires', {
                    date: new Date(gift.expires_at).toLocaleString(i18n.resolvedLanguage, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }),
                  })}
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="mt-6">
          {canCorrect ? (
            <Button className="w-full" loading={busy} onClick={() => void changeEmail()}>
              {t('account.changeEmail')}
            </Button>
          ) : state === 'offline' ? (
            <Button className="w-full" onClick={() => setGift(undefined)}>
              {t('gift.retry')}
            </Button>
          ) : (
            <Button className="w-full" onClick={close}>
              {t(state === 'success' ? 'gift.continue' : 'window.close')}
            </Button>
          )}
        </div>
      )}
      {web && !setup && (valid || state === 'local' || state === 'offline' || state === 'wrong') ? (
        <a
          className="mt-4 inline-flex items-center gap-1 text-[13px] font-medium text-muted-foreground hover:text-foreground hover:underline"
          href={`fixnote://gift#gift=${id}`}
        >
          {t('gift.app')}
          <ArrowUpRight className="size-3.5" />
        </a>
      ) : null}
    </div>
  )
}
