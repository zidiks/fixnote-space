import { currentLanguage, useTranslation } from '@fixnote/i18n'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Logo } from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Check, ChevronRight, Download, Sparkles, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useUi } from '../app/store'
import { useAccount } from '../lib/account/account'
import { useDb } from '../lib/db'
import { kvStore } from '../lib/kv'
import { useBackLayer } from '../lib/nav-history'
import { usePlatform } from '../lib/platform'
import {
  latestReceipt,
  releaseAutoOfferState,
  releaseBatch,
  releaseNotice,
  STARTUP_OFFER_WINDOW_MS,
} from '../lib/release-notes'
import { installUpdate, useUpdates } from '../lib/updates'

const readKey = (version: string) => `updates.read.${version}`
const LAST_MODAL_KEY = 'updates.lastModalAt'
const LAST_MODAL_QUERY = ['updates', 'lastModalAt'] as const

export function useReleaseNotice() {
  const { t } = useTranslation()
  const { driver } = useDb()
  const qc = useQueryClient()
  const { updater } = usePlatform()
  const pending = useUpdates((s) => s.pending)
  const info = useQuery({
    queryKey: ['updates', 'info'],
    queryFn: () => updater?.info() ?? null,
    enabled: Boolean(updater),
    staleTime: Infinity,
  })
  const lang = currentLanguage()
  const latest = useMemo(
    () =>
      updater && !info.data && !pending
        ? null
        : releaseNotice(lang, info.data ?? null, pending, t('updates.newVersion')),
    [lang, updater, info.data, pending, t],
  )
  const readKeyQuery = ['updates', 'readThrough']
  const receipt = useQuery({
    queryKey: readKeyQuery,
    queryFn: async () => {
      const rows = await driver.query<{ key: string }>(
        "SELECT key FROM kv WHERE key GLOB 'updates.read.*' AND value = '1'",
      )
      return latestReceipt(rows.map((row) => row.key.slice(readKey('').length)))
    },
  }).data
  const lastModalAt = useQuery({
    queryKey: LAST_MODAL_QUERY,
    queryFn: async () => {
      const raw = await kvStore(driver).get(LAST_MODAL_KEY)
      const parsed = raw ? Number(raw) : 0
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
    },
  }).data
  const notice = useMemo(
    () => (latest && receipt !== undefined ? releaseBatch(latest, lang, receipt) : null),
    [latest, lang, receipt],
  )
  const unread = notice?.unread ?? false
  const markRead = (id = notice?.version) => {
    if (!id) return
    const previous = qc.getQueryData<string>(readKeyQuery) ?? ''
    if (latestReceipt([previous, id]) === previous) return
    qc.setQueryData(readKeyQuery, id)
    void kvStore(driver)
      .set(readKey(id), '1')
      .catch((err) => console.warn('release read state', err))
  }
  const recordModalShown = useCallback(() => {
    const now = Date.now()
    qc.setQueryData(LAST_MODAL_QUERY, now)
    void kvStore(driver)
      .set(LAST_MODAL_KEY, String(now))
      .catch((err) => console.warn('release modal timestamp', err))
  }, [driver, qc])

  // Snapshot the announcement so a new background check cannot swap a dialog under the user.
  const [shown, setShown] = useState<ReturnType<typeof releaseBatch> | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [firstRun] = useState(() => useUi.getState().layout === null)
  const offeredVersion = useRef<string | null>(null)
  const open = useCallback(() => {
    if (!notice) return
    offeredVersion.current = notice.version
    recordModalShown()
    setExpanded(false)
    setShown(notice)
  }, [notice, recordModalShown])
  const close = () => {
    if (shown) markRead(shown.version)
    setShown(null)
  }
  useBackLayer(Boolean(shown), close)

  // On first launch the layout picker has priority. The bell remains available immediately.
  // Post-install notes only auto-open during startup; available desktop updates can also open
  // after background checks, throttled to once per 24h so rapid patch releases batch cleanly.
  const [started] = useState(Date.now)
  const [checkedAt, setCheckedAt] = useState(0)
  useEffect(() => {
    if (!notice || lastModalAt === undefined) return
    const hasUpdate = Boolean(notice.update)
    const decision = releaseAutoOfferState({
      firstRun,
      unread,
      hasUpdate,
      version: notice.version,
      offeredVersion: offeredVersion.current,
      startedAt: started,
      lastModalAt,
      now: Math.max(Date.now(), checkedAt),
    })
    if (decision.kind === 'skip') return
    if (decision.kind === 'wait-cooldown') {
      const wait = setTimeout(() => setCheckedAt(Date.now()), decision.ms)
      return () => clearTimeout(wait)
    }
    const timer = setInterval(() => {
      if (offeredVersion.current === notice.version) {
        clearInterval(timer)
        return
      }
      if (!hasUpdate && Date.now() - started > STARTUP_OFFER_WINDOW_MS) {
        clearInterval(timer)
        return
      }
      if (document.hidden || useAccount.getState().phase === 'loading') return
      const ui = useUi.getState()
      if (ui.settings || ui.spotlightOpen || ui.drawerOpen) return
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
        )
      )
        return
      if (document.activeElement?.matches('input, textarea, [contenteditable="true"]')) return
      clearInterval(timer)
      open()
    }, 850)
    return () => clearInterval(timer)
  }, [firstRun, notice, unread, started, lastModalAt, checkedAt, open])

  return {
    notice,
    unread,
    markRead,
    open,
    shown,
    close,
    expanded,
    expand: () => {
      if (shown) markRead(shown.version)
      setExpanded(true)
    },
  }
}

type ReleaseState = ReturnType<typeof useReleaseNotice>

export function ReleaseRow({ release, onOpen }: { release: ReleaseState; onOpen: () => void }) {
  const { t } = useTranslation()
  const { notice, unread } = release
  if (!notice) return null
  return (
    <button
      type="button"
      className="flex w-full items-start gap-2.5 rounded-md px-2 py-2.5 text-left transition-colors hover:bg-accent focus-visible:bg-accent"
      onClick={onOpen}
    >
      <span className="relative flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
        <Sparkles className="size-4" />
        {unread ? (
          <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-brand ring-2 ring-popover">
            <span className="sr-only">{t('updates.unread')}</span>
          </span>
        ) : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium leading-snug">
          {notice.update
            ? t('updates.available', { version: notice.version })
            : t('updates.whatsNew')}
        </span>
        {notice.history.length > 0 && unread ? (
          <span className="text-xs text-muted-foreground">
            {notice.history.at(-1)?.version} – {notice.version}
          </span>
        ) : !notice.update ? (
          <span className="text-xs text-muted-foreground">
            {t('updates.version', { version: notice.version })}
          </span>
        ) : null}
        <span className="mt-1 line-clamp-3 text-xs leading-relaxed text-muted-foreground break-words">
          {notice.summary}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 self-center text-muted-foreground" />
    </button>
  )
}

export function ReleaseDialog({ release }: { release: ReleaseState }) {
  const { t } = useTranslation()
  const platform = usePlatform()
  const { shown, expanded, expand, close } = release
  const installing = useUpdates((s) => s.phase.kind === 'installing')
  if (!shown) return null
  const { version, summary, notes, update, history } = shown
  const releasePage = () => {
    const lang = currentLanguage()
    void platform.openExternal(
      `https://fixnote.space${lang === 'en' ? '' : `/${lang}`}/release-notes/#v${encodeURIComponent(version)}`,
    )
    close()
  }
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent
        data-back-layer
        className="top-1/2 max-h-[90dvh] max-w-[460px] -translate-y-1/2 overflow-hidden rounded-2xl p-0 flex flex-col"
      >
        <div
          className="relative flex h-[clamp(74px,18dvh,148px)] shrink-0 items-end bg-[color-mix(in_oklch,var(--color-brand)_14%,var(--color-card))] p-6"
          aria-hidden
        >
          <svg
            className="absolute inset-0 size-full text-brand"
            viewBox="0 0 480 148"
            preserveAspectRatio="none"
            aria-hidden
          >
            <path
              d="M66 0C178 14 178 148 401 148H480V0Z"
              fill="color-mix(in oklch, currentColor 45%, white)"
            />
            <path
              d="M156 0C250 20 264 130 480 130V0Z"
              fill="color-mix(in oklch, currentColor 75%, white)"
            />
            <path d="M254 0C314 21 348 90 480 90V0Z" fill="currentColor" />
            <path
              d="M350 0C391 18 424 49 480 49V0Z"
              fill="color-mix(in oklch, currentColor 80%, black)"
            />
          </svg>
          <Logo className="relative" height={24} />
        </div>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={t('window.close')}
          onClick={close}
          className="absolute top-3 right-3 size-8 rounded-full bg-background/85 hover:bg-background"
        >
          <X />
        </Button>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-6 pt-5 pb-2">
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">
            {history.length ? (
              <>
                {t('updates.title')} · {history.at(-1)?.version} – {version}
              </>
            ) : update ? (
              t('updates.title')
            ) : (
              t('updates.version', { version })
            )}
          </p>
          <DialogTitle className="text-[22px] font-semibold leading-tight tracking-tight">
            {update ? t('updates.available', { version }) : t('updates.whatsNew')}
          </DialogTitle>
          <DialogDescription
            className={
              expanded && notes.length
                ? 'sr-only'
                : 'mt-2 text-sm leading-relaxed text-muted-foreground break-words'
            }
          >
            {summary}
          </DialogDescription>
          {expanded && notes.length > 0 ? (
            <div className="mt-4 border-t pt-4">
              {history.length > 0 && (
                <h3 className="mb-2 text-sm font-medium tabular-nums">{version}</h3>
              )}
              <ul className="space-y-3 text-sm leading-relaxed">
                {notes.map((line) => (
                  <li className="flex gap-2.5 break-words" key={line}>
                    <Check className="mt-1 size-4 shrink-0 text-brand" />
                    <span className="min-w-0">{line}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {expanded && history.length > 0 ? (
            <div className="mt-4 divide-y border-y">
              {history.map((item) => (
                <details key={item.version} className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-2 py-3 text-sm [&::-webkit-details-marker]:hidden">
                    <span className="font-medium tabular-nums">{item.version}</span>
                    <span className="flex-1 truncate text-muted-foreground group-open:hidden">
                      {item.summary}
                    </span>
                    <ChevronRight className="ml-auto size-4 shrink-0 text-muted-foreground group-open:rotate-90" />
                  </summary>
                  <ul className="list-disc space-y-2 pb-4 pl-5 text-sm leading-relaxed break-words marker:text-brand">
                    {item.notes.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </details>
              ))}
            </div>
          ) : null}
          {expanded && (!notes.length || history.length > 0) ? (
            <Button variant="link" className="mt-2 px-0" onClick={releasePage}>
              {t('updates.releasePage')}
              <ArrowUpRight />
            </Button>
          ) : null}
          {expanded && update ? (
            <p className="mt-3 text-xs text-muted-foreground">{t('updates.availableBody')}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 px-6 pt-3 pb-6">
          <Button
            variant={expanded && !update ? 'default' : 'ghost'}
            className="rounded-full"
            onClick={close}
          >
            {t('window.close')}
          </Button>
          {!expanded ? (
            <Button className="rounded-full" onClick={expand}>
              {t('updates.details')}
              <ChevronRight />
            </Button>
          ) : null}
          {expanded && update ? (
            <Button
              className="rounded-full"
              disabled={installing}
              onClick={() => {
                close()
                void installUpdate(update)
              }}
            >
              <Download />
              {t('updates.install')}
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
