import { useTranslation } from '@fixnote/i18n'
import { cn, Tooltip, TooltipContent, TooltipTrigger } from '@fixnote/ui'
import { ArrowRight, Loader2 } from 'lucide-react'
import { useUi } from '../app/store'
import { installUpdate, useUpdates } from '../lib/updates'

/**
 * Compact pill in the title bar whenever a desktop update is ready to install (or downloading).
 * Stays quietly visible even if the release dialog was dismissed, and installs in one click.
 */
export function UpdatePill() {
  const { t } = useTranslation()
  const phase = useUpdates((s) => s.phase)
  const pending = useUpdates((s) => s.pending)
  const narrow = useUi((s) => s.narrow)

  if (phase.kind === 'installing') {
    const label =
      phase.progress === null
        ? t('updates.pillInstalling')
        : t('updates.pillInstallingPct', { pct: Math.round(phase.progress * 100) })
    return (
      <span
        aria-live="polite"
        className="flex h-6 shrink-0 items-center gap-1.5 rounded-full bg-brand/90 px-2.5 text-xs font-medium text-brand-foreground tabular-nums"
      >
        <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden />
        <span>{label}</span>
      </span>
    )
  }

  if (!pending) return null

  const tooltip = t('updates.pillTooltip', { version: pending.version })
  const label = narrow ? t('updates.install') : t('updates.pill')

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void installUpdate(pending)}
          aria-label={tooltip}
          className={cn(
            'flex h-6 shrink-0 items-center gap-1 rounded-full bg-brand px-2.5 text-xs font-medium text-brand-foreground',
            'transition-colors hover:bg-brand/90 active:bg-brand/85',
          )}
        >
          <span className="truncate">{label}</span>
          <ArrowRight className="size-3 shrink-0" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  )
}
