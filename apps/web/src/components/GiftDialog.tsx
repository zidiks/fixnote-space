import { useTranslation } from '@fixnote/i18n'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@fixnote/ui'
import { ArrowUpRight, X } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useUi } from '../app/store'
import { refreshPlan, sharedContext, signOut, useAccount } from '../lib/account/account'
import { makeDesktopHandoff, setGiftContext, track, useAnalyticsEnabled } from '../lib/analytics'
import { useLlm } from '../lib/assistant/llm'
import {
  dismissGift,
  exposePublicGift,
  forgetGift,
  giftCreative,
  giftVisit,
  useGift,
  watchGifts,
} from '../lib/gifts'
import { useBackLayer } from '../lib/nav-history'
import { usePlatform } from '../lib/platform'
import { supabase } from '../lib/supabase'
import { AnalyticsChoice } from './AnalyticsChoice'
import { GiftHero, GiftSpinner, GiftTeamSignature } from './GiftHero'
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
  public_campaign?: boolean
  until?: string
  expires_at?: string | null
}

async function request(id: string, user?: string): Promise<Gift> {
  if (useLlm.getState().localOnly) return { state: 'local' }
  if (!supabase) return { state: 'offline' }
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const args = { p_id: id, p_claim: !!user, p_account: user ?? null }
    const visit = giftVisit(id)
    const tagged = visit
      ? await supabase
          .rpc('pro_gift_x', { ...args, p_visit: visit, p_creative: giftCreative(id) })
          .abortSignal(controller.signal)
      : null
    // An older schema may not have the tagged RPC yet. Never retry an ambiguous claim.
    const { data, error } =
      !tagged || tagged.error?.code === 'PGRST202'
        ? await supabase.rpc('pro_gift', args).abortSignal(controller.signal)
        : tagged
    if (!error && data) return data
  } catch {
    // A retry starts with a preview, including after an ambiguous claim timeout.
  } finally {
    clearTimeout(timeout)
  }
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

type GiftStep =
  | 'loading'
  | 'email'
  | 'code'
  | 'setup'
  | 'confirm'
  | 'unlock'
  | 'claim'
  | 'done'
  | 'blocked'

function Presentation({ id }: { id: string }) {
  const { t } = useTranslation()
  const [intro] = useState(() => useGift.getState().animate)
  // Keep the key stable after success clears the pending gift and its visit.
  const [tagged] = useState(() => !!giftVisit(id))
  const loaded = useLlm((s) => s.loaded)
  const local = useLlm((s) => s.localOnly)
  const phase = useAccount((s) => s.phase)
  const user = phase === 'ready' ? sharedContext()?.userId : undefined
  const [busy, setBusy] = useState(false)
  // The letter remounts on login. Count the visible offer once for this opening,
  // even when consent is granted on the offer itself or React replays effects.
  const enabled = useAnalyticsEnabled()
  const seen = useRef({ viewed: false, ready: false, blocked: false, step: 'loading' as GiftStep })
  const observe = useCallback(
    (step?: GiftStep) => {
      if (!enabled || useGift.getState().active !== id) return
      const current = seen.current
      if (!current.viewed) {
        current.viewed = true
        setGiftContext(giftVisit(id) ? 'x_paid' : 'other', giftCreative(id))
        track('gift_viewed', { flow: 'gift' })
      }
      if (!step) return
      current.step = step
      if (step === 'loading' || step === 'done') return
      if (step === 'blocked') {
        if (!current.blocked) track('gift_unavailable', { flow: 'gift', step })
        current.blocked = true
      } else if (!current.ready) {
        current.ready = true
        track('gift_ready', { flow: 'gift', step })
      }
    },
    [enabled, id],
  )
  useEffect(() => {
    if (enabled) observe()
    else seen.current = { viewed: false, ready: false, blocked: false, step: 'loading' }
  }, [enabled, observe])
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
    if (busy || useGift.getState().active !== id) return
    track('gift_closed', { flow: 'gift', step: seen.current.step })
    dismissGift()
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
        {/* Desktop top-right close bar (supports Tauri window drag region). */}
        <div className="gift-toolbar" data-tauri-drag-region>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('window.close')}
            onClick={close}
            disabled={busy}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="size-[18px]" />
          </Button>
        </div>
        <div className="gift-center">
          <div className="gift-card" data-reveal={intro}>
            {/* Mobile top-right circular close button over the full-bleed banner. */}
            <button
              type="button"
              aria-label={t('window.close')}
              onClick={close}
              disabled={busy}
              className="gift-mobile-close"
            >
              <span className="gift-mobile-close-circle">
                <X className="size-[18px]" />
              </span>
            </button>
            <GiftHero />
            {/* Only the account-specific letter remounts after verification. */}
            {loaded && phase !== 'loading' ? (
              <Letter
                key={local ? 'local' : user && tagged ? user : verified ? email : 'guest'}
                id={id}
                user={user}
                busy={busy}
                setBusy={setBusy}
                observe={observe}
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
    <div className="gift-body gift-body--loading" role="status">
      <DialogTitle className="sr-only">{t('gift.title')}</DialogTitle>
      <DialogDescription className="sr-only">{t('common.loading')}</DialogDescription>
      <div className="gift-wait flex flex-col items-center gap-2.5">
        <GiftSpinner />
        <p className="text-[15px] font-medium leading-[22px] tracking-[-0.01em] text-[#211f1c]">
          {t('common.loading')}
        </p>
      </div>
    </div>
  )
}

function GiftSignatures({ gift }: { gift: Gift }) {
  const { t } = useTranslation()
  if (gift.signature) {
    return (
      <div className="gift-signatures">
        <p className="whitespace-pre-line text-[13px] leading-[19px] text-[#76695f]">
          {gift.signature}
        </p>
      </div>
    )
  }
  if (gift.friend) {
    return (
      <div className="gift-signatures">
        <p className="text-[13px] leading-[19px] text-[#76695f]">{t('gift.friend')}</p>
      </div>
    )
  }
  return (
    <div className="gift-signatures">
      <p className="text-[13px] leading-[19px] text-[#76695f]">{t('gift.team')}</p>
      <GiftTeamSignature />
    </div>
  )
}

function Letter({
  id,
  user,
  busy,
  setBusy,
  observe,
  close,
}: {
  id: string
  user?: string
  busy: boolean
  setBusy: (busy: boolean) => void
  observe: (step: GiftStep) => void
  close: () => void
}) {
  const { t, i18n } = useTranslation()
  const web = usePlatform().kind === 'web'
  const email = useAccount((s) => s.email)
  const phase = useAccount((s) => s.phase)
  const ownerEmail = useAccount((s) => s.ownerEmail)
  const [gift, setGift] = useState<Gift>()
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
    if (web && gift?.state === 'ready' && gift.public_campaign) return exposePublicGift(id)
  }, [web, gift?.state, gift?.public_campaign, id])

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
    track('email_changed', { flow: 'gift' })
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
    track('gift_claim_clicked', { flow: 'gift' })
    setBusy(true)
    const result = await request(id, user)
    setBusy(false)
    track(result.state === 'success' ? 'gift_claimed' : 'gift_claim_failed', { flow: 'gift' })
    if (result.state === 'success' || result.state === 'claimed') {
      void refreshPlan(true)
    }
    setGift(result)
  }

  const state = !gift
    ? 'loading'
    : phase === 'ready' && !user && gift.state !== 'local'
      ? 'offline'
      : user && gift.state === 'login'
        ? 'wrong'
        : gift.state === 'unavailable' && gift.reason === 'exhausted'
          ? 'exhausted'
          : gift.state
  const valid = state === 'ready' || state === 'login'
  useEffect(() => {
    if (state === 'loading') return observe('loading')
    if (!valid) return observe(state === 'success' ? 'done' : 'blocked')
    if (user) return observe('claim')
    if (phase === 'signed-out' && !ownerEmail) return observe('email')
    if (phase === 'code-sent') return observe('code')
    if (phase === 'new-account') return observe('setup')
    if (phase === 'confirm-phrase') return observe('confirm')
    observe('unlock')
  }, [observe, state, valid, user, phase, ownerEmail])
  if (!gift || state === 'loading') return <Loading />

  const canCorrect =
    state === 'wrong' &&
    !ownerEmail &&
    (phase === 'new-account' || phase === 'needs-phrase' || phase === 'confirm-phrase')
  const signing = valid && !user
  const setup = signing && (phase !== 'signed-out' || !!ownerEmail)
  // The server identifies public campaigns, including links without ad tags.
  const offer =
    signing && !setup && state === 'ready' && gift.public_campaign === true && !gift.friend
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
  const message = offer
    ? t('gift.projectNotes')
    : valid
      ? gift.message || t(gift.friend ? 'gift.letter' : 'gift.teamLetter')
      : t(`gift.${state}`, { date: gift.until ? date(gift.until) : '' })

  const showOpenInApp =
    web && !setup && (valid || state === 'local' || state === 'offline' || state === 'wrong')
  const desktopLink = `fixnote://gift#gift=${id}`

  return (
    <div className="gift-body" data-offer={offer}>
      <div className="gift-header">
        <DialogTitle className="gift-title">
          {heading.replace('Fixnote Pro', 'Fixnote\u00a0Pro')}
        </DialogTitle>
        <DialogDescription
          className={setup ? 'sr-only' : 'gift-message whitespace-pre-line text-pretty'}
        >
          {message}
        </DialogDescription>
      </div>

      {valid ? (
        setup ? (
          <div className="gift-account mt-2.5 w-full">
            <Suspense
              fallback={
                <div role="status" className="gift-wait flex justify-center py-6">
                  <GiftSpinner />
                </div>
              }
            >
              <AccountFlow gift />
            </Suspense>
          </div>
        ) : (
          <>
            <div className="gift-recipient">
              <p className="gift-recipient-primary">
                {offer
                  ? t('gift.emailCode')
                  : signing
                    ? t(state === 'login' ? 'gift.personal' : 'gift.emailHint')
                    : email}
              </p>
              <p className="gift-recipient-meta">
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
            </div>
            <div className="gift-actions">
              {signing ? (
                <div className="gift-account w-full">
                  <Suspense
                    fallback={
                      <div role="status" className="gift-wait flex justify-center py-3">
                        <GiftSpinner />
                      </div>
                    }
                  >
                    <AccountFlow gift />
                  </Suspense>
                </div>
              ) : (
                <Button className="gift-cta w-full" loading={busy} onClick={() => void claim()}>
                  {t('gift.accept')}
                </Button>
              )}
            </div>
            <AnalyticsChoice gift />
            <GiftSignatures gift={gift} />
          </>
        )
      ) : (
        <>
          {state === 'success' ? <GiftSignatures gift={gift} /> : null}
          <div
            className={
              state === 'success'
                ? 'gift-actions gift-actions--success'
                : 'gift-actions gift-actions--notice'
            }
          >
            {canCorrect ? (
              <Button className="gift-cta w-full" loading={busy} onClick={() => void changeEmail()}>
                {t('account.changeEmail')}
              </Button>
            ) : state === 'offline' ? (
              <Button
                className="gift-cta w-full"
                onClick={() => {
                  track('gift_retry', { flow: 'gift' })
                  setGift(undefined)
                }}
              >
                {t('gift.retry')}
              </Button>
            ) : (
              <Button className="gift-cta w-full" onClick={close}>
                {t(state === 'success' ? 'gift.continue' : 'window.close')}
              </Button>
            )}
          </div>
        </>
      )}

      {user && (state === 'paid' || state === 'used' || state === 'wrong') ? (
        <button
          type="button"
          className="gift-app-link mt-5"
          onClick={() => {
            track('gift_removed', { flow: 'gift' })
            forgetGift(id)
            close()
          }}
        >
          {t('gift.remove')}
        </button>
      ) : null}
      {showOpenInApp ? (
        <a
          className={valid ? 'gift-app-link mt-11' : 'gift-app-link mt-5'}
          href={desktopLink}
          onClick={(event) => {
            const handoff = makeDesktopHandoff()
            if (!handoff) return
            // Older clients ignore the query but reject extra fragment fields.
            // Keep the copied link clean outside this one browser navigation.
            const link = event.currentTarget
            link.href = `fixnote://gift?fn_visit=${handoff}#gift=${id}`
            setTimeout(() => {
              link.href = desktopLink
            }, 0)
          }}
        >
          <span>{t('gift.app')}</span>
          <ArrowUpRight className="size-3.5" />
        </a>
      ) : null}
    </div>
  )
}
