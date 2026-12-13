import { useTranslation } from '@fixnote/i18n'
import { Button } from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Gift, Share2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useUi } from '../app/store'
import { sharedContext, useAccount } from '../lib/account/account'
import { useLlm } from '../lib/assistant/llm'
import { forgetGift, useGift } from '../lib/gifts'
import { usePlan } from '../lib/plan'
import { supabase } from '../lib/supabase'
import { GiftArt } from './GiftArt'

type Invite = { single_use_link: string | null; remaining: number; months: 1 | 3; show: boolean }

async function invite(action: 'read' | 'dismiss' | 'issue' | 'share'): Promise<Invite | null> {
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
  const { data, mark, issue } = useInvitation()
  const pending = useGift((s) => s.pending)
  const [result, setResult] = useState<'copy' | 'error' | 'busy' | null>(null)
  const [fallback, setFallback] = useState<string | null>(null)
  useEffect(() => {
    if (result !== 'copy') return
    const timer = setTimeout(() => setResult(null), 1800)
    return () => clearTimeout(timer)
  }, [result])
  async function send(native: boolean) {
    if (!data || result === 'busy') return
    setResult('busy')
    setFallback(null)
    const issued = issue().catch(() => null)
    try {
      // WebKit requires the clipboard operation to start inside the click.
      if (!native && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const text = issued.then((link) => {
          if (!link) throw new Error('invite_unavailable')
          return new Blob([link], { type: 'text/plain' })
        })
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })])
      } else {
        const link = await issued
        if (!link) throw new Error('invite_unavailable')
        if (native) await navigator.share({ title: 'Fixnote Pro', url: link })
        else await navigator.clipboard.writeText(link)
      }
      setResult(native ? null : 'copy')
      void mark('share')
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        setResult(null)
        return
      }
      setFallback(await issued)
      setResult('error')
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
                <Button size="sm" disabled={result === 'busy'} onClick={() => void send(false)}>
                  {result === 'copy' ? <Check /> : <Copy />}
                  {t(result === 'copy' ? 'gift.copied' : 'gift.copy')}
                </Button>
                {typeof navigator.share === 'function' ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={result === 'busy'}
                    onClick={() => void send(true)}
                  >
                    <Share2 />
                    {t('gift.send')}
                  </Button>
                ) : null}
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
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  )
}
