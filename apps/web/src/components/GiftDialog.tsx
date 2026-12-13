import { useTranslation } from '@fixnote/i18n'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Spinner } from '@fixnote/ui'
import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useUi } from '../app/store'
import { refreshPlan, sharedContext, useAccount } from '../lib/account/account'
import { useLlm } from '../lib/assistant/llm'
import { dismissGift, forgetGift, takeGift, useGift } from '../lib/gifts'
import { usePlatform } from '../lib/platform'
import { supabase } from '../lib/supabase'
import { GiftArt } from './GiftArt'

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
  months?: 1 | 3 | 6 | 12
  message?: string
  signature?: string
  friend?: boolean
  until?: string
}

async function request(id: string, user?: string): Promise<Gift> {
  try {
    if (!supabase || useLlm.getState().localOnly) return { state: 'local' }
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
  const { active, signingIn } = useGift()
  const phase = useAccount((s) => s.phase)
  const email = useAccount((s) => s.email)
  const loaded = useLlm((s) => s.loaded)
  const local = useLlm((s) => s.localOnly)
  const settings = useUi((s) => s.settings)
  useEffect(() => {
    takeGift()
    window.addEventListener('hashchange', takeGift)
    return () => window.removeEventListener('hashchange', takeGift)
  }, [])
  useEffect(() => {
    if (!signingIn) return
    if (phase === 'ready' || settings === null) {
      if (phase === 'ready') useUi.getState().openSettings(null)
      useGift.setState({ signingIn: false })
    }
  }, [settings, phase, signingIn])
  if (!active || signingIn || settings || !loaded || phase === 'loading') return null
  const user = phase === 'ready' ? sharedContext()?.userId : undefined
  return (
    <Letter key={[active, user, local].join(':')} id={active} user={user} email={email ?? ''} />
  )
}

const titles = { 1: 'gift.month1', 3: 'gift.month3', 6: 'gift.month6', 12: 'gift.month12' } as const

function Letter({ id, user, email }: { id: string; user?: string; email: string }) {
  const { t, i18n } = useTranslation()
  const web = usePlatform().kind === 'web'
  const [gift, setGift] = useState<Gift>()
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    void request(id).then((value) => {
      if (alive) setGift(value)
    })
    return () => {
      alive = false
    }
  }, [id])
  const state = gift?.state
  const valid = state === 'ready' || state === 'login'
  const done =
    state === 'success' || state === 'claimed' || state === 'used' || state === 'unavailable'
  function close() {
    if (busy) return
    if (done) forgetGift(id)
    dismissGift()
  }
  async function claim() {
    if (!user || state === 'login') {
      useGift.setState({ signingIn: true })
      useUi.getState().openSettings('account')
      return
    }
    setBusy(true)
    const result = await request(id, user)
    setGift(result)
    setBusy(false)
    if (result.state === 'success' || result.state === 'claimed') void refreshPlan(true)
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent className="top-[50%] max-h-[90dvh] max-w-[420px] -translate-y-1/2 gap-0 overflow-y-auto p-0">
        <GiftArt variant="dialog" />
        <button
          type="button"
          className="absolute top-3 right-3 grid size-7 place-items-center rounded-full bg-card/90 hover:bg-card"
          aria-label={t('window.close')}
          onClick={close}
          disabled={busy}
        >
          <X className="size-4" />
        </button>
        <div className="space-y-5 p-6 text-center">
          <div className="space-y-2">
            <DialogTitle className="text-xl font-semibold tracking-tight text-balance">
              {state === 'success'
                ? t('gift.activated')
                : gift?.months
                  ? t(titles[gift.months])
                  : t('gift.title')}
            </DialogTitle>
            <DialogDescription className="whitespace-pre-line text-sm leading-relaxed [overflow-wrap:anywhere]">
              {valid
                ? gift?.message || t('gift.letter')
                : state
                  ? t(`gift.${state}` as 'gift.offline', {
                      date: gift?.until
                        ? new Date(gift.until).toLocaleDateString(i18n.resolvedLanguage, {
                            dateStyle: 'long',
                          })
                        : '',
                    })
                  : null}
            </DialogDescription>
            {valid ? (
              <p className="text-sm font-medium italic [overflow-wrap:anywhere]">
                {gift?.signature || t(gift?.friend ? 'gift.friend' : 'gift.team')}
              </p>
            ) : null}
          </div>
          {!state ? (
            <Spinner />
          ) : valid ? (
            <div className="space-y-2">
              {user ? <p className="truncate text-xs text-muted-foreground">{email}</p> : null}
              <Button className="w-full" disabled={busy} onClick={() => void claim()}>
                {busy ? <Spinner /> : t(user ? 'gift.accept' : 'gift.signIn')}
              </Button>
              {web ? (
                <a
                  className="block py-1 text-sm text-muted-foreground hover:underline"
                  href={`fixnote://gift#gift=${id}`}
                >
                  {t('gift.app')}
                </a>
              ) : null}
            </div>
          ) : state === 'offline' ? (
            <Button
              onClick={() => {
                setGift(undefined)
                void request(id).then(setGift)
              }}
            >
              {t('gift.retry')}
            </Button>
          ) : (
            <Button className="w-full" onClick={close}>
              {t('window.close')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
