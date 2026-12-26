import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Gift, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useUi } from '../app/store'
import { billingApi, sharedContext, useAccount } from '../lib/account/account'
import { setGiftContext, track, useAnalyticsEnabled } from '../lib/analytics'
import { useLlm } from '../lib/assistant/llm'
import { forgetGift, giftCreative, giftVisit, reopenGift, useGift } from '../lib/gifts'
import { usePlan } from '../lib/plan'
import { supabase } from '../lib/supabase'
import { GiftArt } from './GiftArt'

type Invite = {
  single_use_link: string | null
  remaining: number
  months: 1 | 3 | null
  days: 14 | null
  earned: number
  show: boolean
}

function giftTerm(data: Invite) {
  return data.days === 14 ? 'gift.fortnight' : data.months === 1 ? 'gift.one' : 'gift.three'
}

async function invite(action: 'read' | 'dismiss' | 'issue' | 'share'): Promise<Invite | null> {
  if (!supabase || useLlm.getState().localOnly) return null
  const { data, error } = await supabase.rpc('my_pro_invite', { p_action: action })
  if (error) throw error
  if (data?.needs_plan) {
    if (action !== 'read') return null
    const api = billingApi()
    if (!api) return null
    await api.overview()
    const refreshed = await supabase.rpc('my_pro_invite', { p_action: action })
    if (refreshed.error) throw refreshed.error
    return refreshed.data?.needs_plan ? null : refreshed.data
  }
  return data
}

function useInvitation() {
  const info = usePlan((s) => s.info)
  const ready = useAccount((s) => s.phase === 'ready')
  const enabled = useLlm((s) => s.loaded && !s.localOnly)
  const id = ready && enabled ? sharedContext()?.userId : null
  const key = ['pro-invite', id, info?.status, info?.trialEndsAt]
  const client = useQueryClient()
  const allowed = !!id && info?.plan === 'pro'
  const query = useQuery({
    queryKey: key,
    queryFn: () => invite('read'),
    enabled: allowed,
    staleTime: 60000,
    retry: false,
    refetchInterval: allowed ? 3600000 : false,
  })
  async function mark(action: 'dismiss' | 'share') {
    if (!query.data) return
    client.setQueryData(key, { ...query.data, show: false })
    try {
      client.setQueryData(key, await invite(action))
    } catch {
      await client.invalidateQueries({ queryKey: key })
    }
  }
  async function issue() {
    if (!allowed || sharedContext()?.userId !== id) return null
    const fresh = await invite('issue')
    if (sharedContext()?.userId !== id) return null
    client.setQueryData(key, fresh ? { ...fresh, single_use_link: null } : null)
    return fresh?.single_use_link ?? null
  }
  return { data: allowed ? query.data : null, mark, issue }
}

export function GiftPromo() {
  const { t } = useTranslation()
  const { data, mark } = useInvitation()
  if (!data?.show) return null
  return (
    <div className="relative mx-2 mb-2 overflow-hidden rounded-xl border bg-card shadow-xs">
      <GiftArt variant="sidebar" />
      <button
        type="button"
        className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-[6px] bg-card/80 hover:bg-card"
        aria-label={t('window.close')}
        onClick={() => void mark('dismiss')}
      >
        <X className="size-4" />
      </button>
      <div className="space-y-2 p-3">
        <p className="text-sm font-semibold">{t('gift.invite')}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t(data.earned >= 3 ? 'gift.shareOnly' : 'gift.together')}
        </p>
        <Button
          variant="outline"
          size="sm"
          className="w-full"
          onClick={() => useUi.getState().openSettings('account')}
        >
          {t('gift.send')}
        </Button>
      </div>
    </div>
  )
}

export function PendingGifts() {
  const { t } = useTranslation()
  const pending = useGift((s) => s.pending)
  const enabled = useAnalyticsEnabled()
  const ready = useAccount((s) => s.phase === 'ready')
  // This is a hint only. The gift preview always checks the current account on the server.
  const subscribed = usePlan(
    ({ info }) =>
      info?.plan === 'pro' && ['active', 'past_due', 'canceled', 'prepaid'].includes(info.status),
  )
  if (!pending.length) return null
  return (
    <div className="mb-4 space-y-2">
      {ready && subscribed ? (
        <p className="text-sm text-muted-foreground">{t('gift.subscriptionHint')}</p>
      ) : null}
      {pending.map((id, i) => (
        <div key={id} className="flex items-center gap-2 rounded-xl border p-3">
          <Gift className="size-5 text-brand" />
          <button
            type="button"
            className="flex-1 text-left text-sm font-medium hover:underline"
            onClick={() => {
              if (!reopenGift(id)) return
              useUi.getState().openSettings(null)
              if (enabled) {
                setGiftContext(giftVisit(id) ? 'x_paid' : 'other', giftCreative(id))
                track('gift_reopened', { flow: 'gift' })
              }
            }}
          >
            {t('gift.open')} {pending.length > 1 ? i + 1 : ''}
          </button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('gift.remove')}
            onClick={() => {
              track('gift_removed', { flow: 'gift' })
              forgetGift(id)
            }}
          >
            <X />
          </Button>
        </div>
      ))}
    </div>
  )
}

export function GiftInvites() {
  const { t } = useTranslation()
  const { data, mark, issue } = useInvitation()
  const [result, setResult] = useState<'copy' | 'error' | 'busy' | null>(null)
  const [fallback, setFallback] = useState<string | null>(null)
  useEffect(() => {
    if (result !== 'copy') return
    const timer = setTimeout(() => setResult(null), 1800)
    return () => clearTimeout(timer)
  }, [result])
  async function copyInvite() {
    if (!data || result === 'busy') return
    setResult('busy')
    setFallback(null)
    const issued = issue().catch(() => null)
    try {
      // WebKit requires the clipboard operation to start inside the click.
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const text = issued.then((link) => {
          if (!link) throw new Error('invite_unavailable')
          return new Blob([link], { type: 'text/plain' })
        })
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })])
      } else {
        const link = await issued
        if (!link) throw new Error('invite_unavailable')
        await navigator.clipboard.writeText(link)
      }
      setResult('copy')
      void mark('share')
    } catch {
      setFallback(await issued)
      setResult('error')
    }
  }
  return (
    <>
      {data ? (
        <section className="flex flex-col overflow-hidden rounded-xl border bg-card sm:flex-row">
          <GiftArt variant="account" />
          <div className="min-w-0 flex-1 space-y-3 p-4">
            <div className="space-y-1">
              <h3 className="font-medium">{t('gift.invite')}</h3>
              <p className="text-sm text-muted-foreground">
                {t(
                  !data.remaining
                    ? 'gift.full'
                    : data.earned >= 3
                      ? 'gift.shareOnly'
                      : 'gift.together',
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {data.remaining > 0 ? (
                <Button size="sm" disabled={result === 'busy'} onClick={() => void copyInvite()}>
                  {result === 'copy' ? <Check /> : <Copy />}
                  {t(result === 'copy' ? 'gift.copied' : 'gift.copy')}
                </Button>
              ) : null}
              <Dialog>
                <DialogTrigger className="h-8 cursor-pointer rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                  {t('gift.how')}
                </DialogTrigger>
                <DialogContent className="max-w-md space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <DialogTitle className="text-lg font-semibold">{t('gift.how')}</DialogTitle>
                    <DialogClose asChild>
                      <Button variant="ghost" size="icon" aria-label={t('window.close')}>
                        <X />
                      </Button>
                    </DialogClose>
                  </div>
                  <DialogDescription asChild>
                    <div className="space-y-3 text-sm leading-relaxed">
                      <p>{data.remaining > 0 ? t(giftTerm(data)) : t('gift.full')}</p>
                      {data.remaining > 0 ? <p>{t('gift.newLink')}</p> : null}
                      <p>{t(data.earned >= 3 ? 'gift.cap' : 'gift.thanks')}</p>
                    </div>
                  </DialogDescription>
                  <p className="border-t pt-4 text-xs text-muted-foreground tabular-nums">
                    {t('gift.left', { n: data.remaining })} · {t('gift.earned', { n: data.earned })}
                  </p>
                </DialogContent>
              </Dialog>
              {result === 'error' && !fallback ? (
                <p role="alert" className="w-full text-sm text-destructive">
                  {t('gift.issueError')}
                </p>
              ) : null}
              {fallback ? (
                <input
                  aria-label={t('gift.copy')}
                  readOnly
                  value={fallback}
                  onCopy={() => void mark('share')}
                  onFocus={(e) => e.target.select()}
                  className="w-full rounded-md border p-2 text-sm"
                />
              ) : null}
            </div>
          </div>
        </section>
      ) : null}
    </>
  )
}
