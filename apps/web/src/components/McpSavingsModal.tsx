import { markMcpRecapShown, readMcpSavings, setMcpRecapMuted } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Info, Sparkles, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useUi } from '../app/store'
import { useDb } from '../lib/db'
import { useBackLayer } from '../lib/nav-history'

export const MCP_SAVINGS_QUERY_KEY = ['mcp', 'savings'] as const

export function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 10_000) return `${Math.round(tokens / 1_000)}K`
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`
  return tokens.toLocaleString()
}

// Largest share first. The same colours key the bar and its labels.
const colors = ['bg-brand', 'bg-[#ffaf70]', 'bg-[#9177cd]', 'bg-[#78b9ad]', 'bg-[#729ae0]'] as const

/** Weekly recap, also available from Settings → Fixnote MCP. */
export function McpSavingsModal() {
  const { t, i18n } = useTranslation()
  const { driver } = useDb()
  const qc = useQueryClient()
  const open = useUi((s) => s.savingsModalOpen)
  const setOpen = useUi((s) => s.setSavingsModalOpen)
  const [selected, setSelected] = useState<'week' | 'allTime' | null>(null)
  const title = useRef<HTMLHeadingElement>(null)
  useBackLayer(open, () => setOpen(false))
  const autoCheckedRef = useRef(false)

  const { data: savings } = useQuery({
    queryKey: MCP_SAVINGS_QUERY_KEY,
    queryFn: () => readMcpSavings(driver),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  })

  // Quiet once-per-week auto-show after app settles, strictly when weekly results are strong.
  useEffect(() => {
    if (autoCheckedRef.current || !savings?.shouldAutoShowRecap) return
    const timer = window.setTimeout(() => {
      const ui = useUi.getState()
      if (
        autoCheckedRef.current ||
        ui.settings !== null ||
        ui.invitesDialogOpen ||
        ui.spotlightOpen ||
        ui.savingsModalOpen
      )
        return
      if (
        document.hidden ||
        document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')
      )
        return
      autoCheckedRef.current = true
      setSelected('week')
      ui.setSavingsModalOpen(true)
      void markMcpRecapShown(driver).then(() =>
        qc.invalidateQueries({ queryKey: MCP_SAVINGS_QUERY_KEY }),
      )
    }, 4500)
    return () => window.clearTimeout(timer)
  }, [savings?.shouldAutoShowRecap, driver, qc])

  // Keep the selected period across refetches (including a change to the weekly switch).
  useEffect(() => {
    if (open) autoCheckedRef.current = true
    else setSelected(null)
  }, [open])

  if (!savings || !open) return null

  const period = selected ?? (savings.week.totalTokens ? 'week' : 'allTime')
  const active = savings[period]
  const number = new Intl.NumberFormat(i18n.resolvedLanguage)
  const rows = [
    {
      key: 'selective',
      label: t('mcp.savingsCatSelective'),
      tokens: active.breakdown.selectiveTokens,
    },
    { key: 'edit', label: t('mcp.savingsCatEdit'), tokens: active.breakdown.editTokens },
    { key: 'ocr', label: t('mcp.savingsCatOcr'), tokens: active.breakdown.ocrTokens },
    { key: 'daily', label: t('mcp.savingsCatDaily'), tokens: active.breakdown.dailyTokens },
    { key: 'skills', label: t('mcp.savingsCatSkills'), tokens: active.breakdown.skillTokens },
  ]
    .filter((r) => r.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens)

  const toggleMute = async () => {
    const next = !savings.recapMuted
    await setMcpRecapMuted(driver, next)
    await qc.invalidateQueries({ queryKey: MCP_SAVINGS_QUERY_KEY })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        data-back-layer
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          title.current?.focus()
        }}
        className="top-1/2 max-h-[90dvh] max-w-[420px] -translate-y-1/2 overflow-y-auto rounded-2xl p-5 sm:p-6"
      >
        <div className="flex items-center gap-2">
          <Sparkles aria-hidden className="size-[18px] shrink-0 text-brand" />
          <DialogTitle
            ref={title}
            tabIndex={-1}
            className="text-base font-semibold tracking-tight outline-none"
          >
            {t('mcp.savingsModalTitle')}
          </DialogTitle>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                className="-ml-1 rounded-full"
                aria-label={t('mcp.savingsHow')}
              >
                <Info className="size-3.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="center"
              className="w-64 max-w-[calc(100vw-2rem)] p-3 text-xs leading-relaxed"
            >
              {t('mcp.savingsFootnote')}
            </PopoverContent>
          </Popover>
          <Button
            variant="ghost"
            size="icon-xs"
            className="ml-auto -mr-1 rounded-full"
            onClick={() => setOpen(false)}
            aria-label={t('window.close')}
          >
            <X />
          </Button>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 max-[440px]:flex-col max-[440px]:items-start">
          <div className="min-w-0" aria-live="polite">
            <div className="text-[32px] leading-tight font-semibold tracking-tight tabular-nums">
              {active.totalTokens > 0 ? (
                <span className="mr-1.5 text-2xl font-medium text-muted-foreground">≈</span>
              ) : null}
              {number.format(active.totalTokens)}
            </div>
            <DialogDescription className="mt-1 text-[13px] text-muted-foreground">
              {!active.totalTokens
                ? t('mcp.savingsEmpty')
                : active.pagesEquivalent === 1
                  ? t('mcp.savingsOnePage')
                  : t('mcp.savingsPages', { pages: number.format(active.pagesEquivalent) })}
            </DialogDescription>
          </div>
          <fieldset className="inline-flex shrink-0 rounded-full bg-muted p-0.5">
            <legend className="sr-only">{t('mcp.savingsPeriod')}</legend>
            {(['week', 'allTime'] as const).map((tab) => (
              <label key={tab} className="cursor-pointer">
                <input
                  className="peer sr-only"
                  type="radio"
                  name="savingsPeriod"
                  checked={period === tab}
                  onChange={() => setSelected(tab)}
                />
                <span className="block rounded-full px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors peer-checked:bg-background peer-checked:text-foreground peer-checked:shadow-xs peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
                  {tab === 'week' ? t('mcp.savingsWeekTab') : t('mcp.savingsAllTimeTab')}
                </span>
              </label>
            ))}
          </fieldset>
        </div>

        {rows.length ? (
          <div className="mt-5">
            <div aria-hidden className="flex h-2 gap-0.5 overflow-hidden rounded-full">
              {rows.map((row, i) => (
                <span key={row.key} className={colors[i]} style={{ flex: row.tokens }} />
              ))}
            </div>
            <dl className="mt-4 space-y-2.5 text-[13px]">
              {rows.map((row, i) => (
                <div key={row.key} className="flex items-baseline justify-between gap-3">
                  <dt className="flex items-center gap-2.5">
                    <span aria-hidden className={`size-2 shrink-0 rounded-full ${colors[i]}`} />
                    {row.label}
                  </dt>
                  <dd className="shrink-0 font-medium tabular-nums">{number.format(row.tokens)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}

        <div className="mt-5 flex items-center justify-between gap-3 border-t pt-4">
          <label className="flex cursor-pointer items-center gap-2.5 text-xs text-muted-foreground select-none">
            <input
              type="checkbox"
              className="peer sr-only"
              role="switch"
              aria-checked={!savings.recapMuted}
              checked={!savings.recapMuted}
              onChange={() => void toggleMute()}
            />
            <span
              aria-hidden
              className="relative block h-5 w-9 shrink-0 rounded-full border bg-muted transition-colors after:absolute after:inset-y-0 after:left-0.5 after:m-auto after:size-3.5 after:rounded-full after:bg-muted-foreground after:transition-transform peer-checked:border-brand peer-checked:bg-brand/25 peer-checked:after:translate-x-4 peer-checked:after:bg-brand peer-focus-visible:ring-2 peer-focus-visible:ring-ring"
            />
            {t('mcp.savingsWeekly')}
          </label>
          <Button size="sm" shape="pill" onClick={() => setOpen(false)}>
            {t('mcp.savingsClose')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
