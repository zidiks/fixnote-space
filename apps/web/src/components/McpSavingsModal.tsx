import { markMcpRecapShown, readMcpSavings, setMcpRecapMuted } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle } from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Sparkles, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useUi } from '../app/store'
import { useDb } from '../lib/db'

export const MCP_SAVINGS_QUERY_KEY = ['mcp', 'savings'] as const

export function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 10_000) return `${Math.round(tokens / 1_000)}K`
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`
  return tokens.toLocaleString()
}

/**
 * Polished weekly / all-time AI token-savings recap modal.
 * - Auto-shows at most once every 7 days ONLY when weekly savings cross a strong threshold (>= 15K
 *   tokens) and no other overlay/settings modal is open.
 * - Can also be opened anytime on demand by clicking the quiet summary row in Settings → AI →
 *   Connected apps.
 */
export function McpSavingsModal() {
  const { t } = useTranslation()
  const { driver } = useDb()
  const qc = useQueryClient()
  const open = useUi((s) => s.savingsModalOpen)
  const setOpen = useUi((s) => s.setSavingsModalOpen)
  const [period, setPeriod] = useState<'week' | 'allTime'>('week')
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
      if (ui.settings !== null || ui.invitesDialogOpen || ui.spotlightOpen) return
      autoCheckedRef.current = true
      setPeriod('week')
      ui.setSavingsModalOpen(true)
      void markMcpRecapShown(driver).then(() =>
        qc.invalidateQueries({ queryKey: MCP_SAVINGS_QUERY_KEY }),
      )
    }, 4500)
    return () => window.clearTimeout(timer)
  }, [savings?.shouldAutoShowRecap, driver, qc])

  // When opened manually from Settings and this week is quiet, default to All time automatically.
  useEffect(() => {
    if (!open || !savings) return
    if (savings.week.totalTokens > 0) setPeriod('week')
    else setPeriod('allTime')
  }, [open, savings])

  if (!savings) return null

  const active = period === 'week' ? savings.week : savings.allTime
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

  const maxRow = rows[0]?.tokens || 1

  const toggleMute = async () => {
    const next = !savings.recapMuted
    await setMcpRecapMuted(driver, next)
    await qc.invalidateQueries({ queryKey: MCP_SAVINGS_QUERY_KEY })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90vh] max-w-md space-y-5 overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-brand">
              <Sparkles className="size-3.5" />
              <span>Fixnote MCP</span>
            </div>
            <DialogTitle className="text-lg font-semibold tracking-tight">
              {t('mcp.savingsModalTitle')}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {t('mcp.savingsModalSubtitle')}
            </DialogDescription>
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            className="-mt-1 -mr-1 shrink-0"
            onClick={() => setOpen(false)}
            aria-label={t('window.close')}
          >
            <X />
          </Button>
        </div>

        {/* Period switcher */}
        <div role="tablist" className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs">
          {(['week', 'allTime'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={period === tab}
              onClick={() => setPeriod(tab)}
              className={cn(
                'rounded-md px-3 py-1 font-medium text-muted-foreground transition-colors',
                period === tab && 'bg-background text-foreground shadow-xs',
              )}
            >
              {tab === 'week' ? t('mcp.savingsWeekTab') : t('mcp.savingsAllTimeTab')}
            </button>
          ))}
        </div>

        {/* Hero metric */}
        <div className="rounded-xl border bg-gradient-to-br from-brand/10 via-brand/5 to-transparent p-5">
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-bold tracking-tight tabular-nums">
              ≈ {active.totalTokens.toLocaleString()}
            </span>
            <span className="text-sm font-medium text-muted-foreground">
              {t('mcp.savingsHeroUnit')}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {t('mcp.savingsPages', { pages: active.pagesEquivalent.toLocaleString() })}
          </p>
        </div>

        {/* Breakdown bars */}
        {rows.length > 0 ? (
          <div className="space-y-3">
            <h4 className="text-xs font-medium text-muted-foreground">
              {t('mcp.savingsBreakdownTitle')}
            </h4>
            <div className="space-y-2.5">
              {rows.map((r) => {
                const widthPct = Math.max(6, Math.round((r.tokens / maxRow) * 100))
                return (
                  <div key={r.key} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="text-foreground">{r.label}</span>
                      <span className="shrink-0 font-mono text-[11.5px] font-medium text-muted-foreground tabular-nums">
                        ≈ {formatCompactTokens(r.tokens)}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-brand/80 transition-all"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ) : null}

        <p className="text-[11.5px] leading-relaxed text-muted-foreground">
          {t('mcp.savingsFootnote')}
        </p>

        <div className="flex items-center justify-between gap-3 border-t pt-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground select-none">
            <input
              type="checkbox"
              checked={savings.recapMuted}
              onChange={() => void toggleMute()}
              className="size-3.5 rounded accent-brand"
            />
            <span>{t('mcp.savingsMuteWeekly')}</span>
          </label>
          <Button size="sm" onClick={() => setOpen(false)}>
            {t('mcp.savingsClose')}
          </Button>
        </div>
        {savings.recapMuted ? (
          <p className="-mt-2 text-[11px] text-muted-foreground">{t('mcp.savingsMutedHint')}</p>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
