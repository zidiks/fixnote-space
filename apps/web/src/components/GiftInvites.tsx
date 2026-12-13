import { useTranslation } from '@fixnote/i18n'
import { Button } from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Gift, Share2, X } from 'lucide-react'
import { useState } from 'react'
import { useUi } from '../app/store'
import { sharedContext, useAccount } from '../lib/account/account'
import { useLlm } from '../lib/assistant/llm'
import { forgetGift, useGift } from '../lib/gifts'
import { usePlan } from '../lib/plan'
import { supabase } from '../lib/supabase'
import { GiftArt } from './GiftArt'

type Invite = { link: string; remaining: number; months: 1 | 3; show: boolean }

async function invite(action: string): Promise<Invite | null> {
  if (!supabase || useLlm.getState().localOnly) return null
  const { data, error } = await supabase.rpc('my_pro_invite', { p_action: action })
  if (error) throw error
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
  return { data: allowed ? query.data : null, mark }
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
        className="absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-card/90 hover:bg-card"
        aria-label={t('window.close')}
        onClick={() => void mark('dismiss')}
      >
        <X className="size-4" />
      </button>
      <div className="space-y-2 p-3">
        <p className="text-sm font-semibold">{t('gift.invite')}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t(data.months === 1 ? 'gift.one' : 'gift.three')}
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

export function GiftInvites() {
  const { t } = useTranslation()
  const { data, mark } = useInvitation()
  const pending = useGift((s) => s.pending)
  const [result, setResult] = useState<'copy' | 'share' | 'error' | null>(null)
  async function send(native: boolean) {
    if (!data) return
    try {
      if (native) await navigator.share({ title: 'Fixnote Pro', url: data.link })
      else await navigator.clipboard.writeText(data.link)
      setResult(native ? 'share' : 'copy')
      void mark('share')
    } catch (e) {
      if (!(e instanceof Error && e.name === 'AbortError')) setResult('error')
    }
  }
  return (
    <>
      {pending.map((id, i) => (
        <div key={id} className="flex items-center gap-2 rounded-xl border p-3">
          <Gift className="size-5 text-brand" />
          <button
            type="button"
            className="flex-1 text-left text-sm font-medium hover:underline"
            onClick={() => {
              useUi.getState().openSettings(null)
              useGift.setState({ active: id })
            }}
          >
            {t('gift.open')} {pending.length > 1 ? i + 1 : ''}
          </button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('gift.remove')}
            onClick={() => forgetGift(id)}
          >
            <X />
          </Button>
        </div>
      ))}
      {data ? (
        <section className="flex flex-col overflow-hidden rounded-xl border bg-card sm:flex-row">
          <GiftArt variant="account" />
          <div className="min-w-0 flex-1 space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">{t('gift.invite')}</h3>
              <span className="rounded-full bg-muted px-2 py-1 text-xs tabular-nums">
                {t('gift.left', { n: data.remaining })}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              {data.remaining ? t(data.months === 1 ? 'gift.one' : 'gift.three') : t('gift.full')}
            </p>
            {data.remaining > 0 ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void send(false)}>
                  {result === 'copy' ? <Check /> : <Copy />}
                  {t(result === 'copy' ? 'gift.copied' : 'gift.copy')}
                </Button>
                {typeof navigator.share === 'function' ? (
                  <Button size="sm" variant="outline" onClick={() => void send(true)}>
                    <Share2 />
                    {t('gift.send')}
                  </Button>
                ) : null}
                {result === 'error' ? (
                  <input
                    aria-label={t('gift.copy')}
                    readOnly
                    value={data.link}
                    onFocus={(e) => e.target.select()}
                    className="w-full rounded-md border p-2 text-sm"
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  )
}
