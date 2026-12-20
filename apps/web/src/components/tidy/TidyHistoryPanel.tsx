import type { AiAction, RejectedTidySuggestion } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, Chip, cn, Spinner } from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Copy, FileText, FolderInput, RotateCcw, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { describeSuggestion, refreshTidyCount } from '../../lib/assistant/tidy'
import { useDb } from '../../lib/db'
import { useInvalidateNotes } from '../../lib/queries'

type FilterKind = 'all' | 'move' | 'title' | 'merge'

type HistoryItem =
  | {
      id: string
      type: 'applied'
      kind: 'move' | 'title' | 'merge'
      actions: AiAction[]
      createdAt: number
      undone: boolean
    }
  | {
      id: string
      type: 'rejected'
      kind: 'move' | 'title' | 'merge'
      suggestion: RejectedTidySuggestion
      createdAt: number
    }

function tidyKindOf(action: AiAction): 'move' | 'title' | 'merge' | null {
  if (action.kind === 'tidy.move') return 'move'
  if (action.kind === 'tidy.title') return 'title'
  if (action.kind === 'tidy.merge') return 'merge'
  return null
}

function dayKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function formatTime(ts: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(
    new Date(ts),
  )
}

function formatDayHeading(
  ts: number,
  locale: string,
  todayLabel: string,
  yesterdayLabel: string,
): string {
  const now = new Date()
  const key = dayKey(ts)
  if (key === dayKey(now.getTime())) return todayLabel
  const y = new Date(now)
  y.setDate(now.getDate() - 1)
  if (key === dayKey(y.getTime())) return yesterdayLabel
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }).format(new Date(ts))
}

/**
 * Right-side 340px Tidy change history panel (Screen 11).
 * Combines applied tidy actions from AuditLog (with Undo and bulk grouping) and rejected
 * suggestions (with Restore), filterable by All / Folders / Titles / Duplicates.
 */
export function TidyHistoryPanel({
  tidyKey,
  onClose,
}: {
  tidyKey: readonly unknown[]
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const { audit, tidy } = useDb()
  const qc = useQueryClient()
  const invalidateNotes = useInvalidateNotes()
  const [filter, setFilter] = useState<FilterKind>('all')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [busyId, setBusyId] = useState<string | null>(null)

  const history = useQuery({
    queryKey: ['tidy', 'history'],
    queryFn: async () => {
      const [actions, rejected] = await Promise.all([audit.list(120), tidy.rejected(60)])
      return { actions, rejected }
    },
  })

  const items = useMemo<HistoryItem[]>(() => {
    const actions = (history.data?.actions ?? []).filter((a) => tidyKindOf(a) !== null)
    const rejected = history.data?.rejected ?? []

    // Group consecutive same-kind non-merge actions applied within 3 seconds ("Accept all").
    const appliedItems: HistoryItem[] = []
    for (const a of actions) {
      const kind = tidyKindOf(a)
      if (!kind) continue
      const undone = a.undoneAt !== null
      const prev = appliedItems.at(-1)
      if (
        prev &&
        prev.type === 'applied' &&
        prev.kind === kind &&
        kind !== 'merge' &&
        prev.undone === undone &&
        Math.abs(prev.createdAt - a.createdAt) <= 3000
      ) {
        prev.actions.push(a)
      } else {
        appliedItems.push({
          id: `a:${a.id}`,
          type: 'applied',
          kind,
          actions: [a],
          createdAt: a.createdAt,
          undone,
        })
      }
    }

    const rejectedItems: HistoryItem[] = rejected.map((s) => ({
      id: `r:${s.id}`,
      type: 'rejected',
      kind: s.kind,
      suggestion: s,
      createdAt: s.createdAt,
    }))

    return [...appliedItems, ...rejectedItems].sort((a, b) => b.createdAt - a.createdAt)
  }, [history.data])

  const filtered = useMemo(
    () => (filter === 'all' ? items : items.filter((item) => item.kind === filter)),
    [items, filter],
  )

  const groups = useMemo(() => {
    const out: { key: string; label: string; entries: HistoryItem[] }[] = []
    for (const item of filtered) {
      const key = dayKey(item.createdAt)
      const last = out.at(-1)
      if (last && last.key === key) {
        last.entries.push(item)
      } else {
        out.push({
          key,
          label: formatDayHeading(
            item.createdAt,
            i18n.language,
            t('tidy.historyToday'),
            t('tidy.historyYesterday'),
          ),
          entries: [item],
        })
      }
    }
    return out
  }, [filtered, i18n.language, t])

  const undoBatch = async (item: Extract<HistoryItem, { type: 'applied' }>) => {
    setBusyId(item.id)
    try {
      let blocked = false
      for (const a of item.actions) {
        const res = await audit.undo(a.id)
        if (!res.ok && res.reason === 'changed') blocked = true
      }
      await Promise.all([
        invalidateNotes(),
        qc.invalidateQueries({ queryKey: tidyKey }),
        qc.invalidateQueries({ queryKey: ['tidy', 'history'] }),
      ])
      if (blocked) toast(t('audit.changed'))
    } finally {
      setBusyId(null)
    }
  }

  const restoreRejected = async (item: Extract<HistoryItem, { type: 'rejected' }>) => {
    setBusyId(item.id)
    try {
      await tidy.unreject([item.suggestion.id])
      await refreshTidyCount(tidy)
      await Promise.all([
        qc.invalidateQueries({ queryKey: tidyKey }),
        qc.invalidateQueries({ queryKey: ['tidy', 'history'] }),
      ])
    } finally {
      setBusyId(null)
    }
  }

  const iconFor = (item: HistoryItem) => {
    if (item.type === 'rejected') return <X className="size-3.5" />
    if (item.kind === 'move') return <FolderInput className="size-3.5" />
    if (item.kind === 'title') return <FileText className="size-3.5" />
    return <Copy className="size-3.5" />
  }

  const filters: { id: FilterKind; label: string }[] = [
    { id: 'all', label: t('tidy.historyAll') },
    { id: 'move', label: t('tidy.groupMove') },
    { id: 'title', label: t('tidy.groupTitle') },
    { id: 'merge', label: t('tidy.groupMerge') },
  ]

  return (
    <aside className="mt-1 mr-3 mb-3 ml-1.5 flex min-h-0 w-[340px] max-w-full shrink-0 flex-col overflow-hidden rounded-lg border bg-card max-lg:shadow-float max-sm:m-0 max-sm:w-full max-sm:rounded-none max-sm:border-0">
      {/* Header */}
      <div className="flex h-[52px] shrink-0 items-center justify-between px-4">
        <h2 className="text-sm font-semibold">{t('tidy.historyTitle')}</h2>
        <Button variant="ghost" size="icon-sm" aria-label={t('window.close')} onClick={onClose}>
          <X className="size-4" />
        </Button>
      </div>

      {/* Filter chips */}
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto px-3 pb-3">
        {filters.map((f) => (
          <Chip
            key={f.id}
            size="sm"
            selected={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={cn(filter === f.id && 'border-border bg-secondary/70 text-foreground')}
          >
            {f.label}
          </Chip>
        ))}
      </div>

      {/* History list */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-6">
        {history.isLoading ? (
          <div className="flex h-40 items-center justify-center text-muted-foreground">
            <Spinner />
          </div>
        ) : groups.length === 0 ? (
          <p className="px-3 py-10 text-center text-xs text-muted-foreground">
            {t('tidy.historyEmpty')}
          </p>
        ) : (
          <div className="space-y-4">
            {groups.map((group) => (
              <div key={group.key}>
                <div className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                  {group.label}
                </div>
                <div className="space-y-0.5">
                  {group.entries.map((item) => {
                    const time = formatTime(item.createdAt, i18n.language)
                    if (item.type === 'rejected') {
                      const s = item.suggestion
                      return (
                        <div
                          key={item.id}
                          className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-accent/50"
                        >
                          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                            {iconFor(item)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-medium text-foreground">
                              {t('tidy.historyRejected')}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {s.noteTitle || t('common.untitled')} · {describeSuggestion(s)}
                            </p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground/80">{time}</p>
                          </div>
                          <Button
                            variant="ghost"
                            size="xs"
                            loading={busyId === item.id}
                            disabled={busyId !== null}
                            onClick={() => void restoreRejected(item)}
                            className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
                          >
                            {t('tidy.historyRestore')}
                          </Button>
                        </div>
                      )
                    }

                    const isBulk = item.actions.length > 1
                    const isOpen = Boolean(expanded[item.id])
                    const first = item.actions[0]
                    const heading = isBulk
                      ? item.kind === 'move'
                        ? t('tidy.historyMovedBulk', { count: item.actions.length })
                        : t('tidy.historyTitledBulk', { count: item.actions.length })
                      : item.kind === 'title'
                        ? t('tidy.historyTitleChanged')
                        : item.kind === 'merge'
                          ? t('tidy.historyMerged')
                          : (first?.summary ?? '')
                    const sub = isBulk
                      ? `${time} · ${item.kind === 'move' ? t('tidy.historyBulkFolders') : t('tidy.historyBulkTitles')}`
                      : item.kind === 'merge'
                        ? `${time} · ${t('tidy.historyMergedMeta')}`
                        : time

                    return (
                      <div
                        key={item.id}
                        className={cn(
                          'flex items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-accent/50',
                          item.undone && 'opacity-55',
                        )}
                      >
                        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                          {iconFor(item)}
                        </span>
                        <div className="min-w-0 flex-1">
                          {isBulk ? (
                            <button
                              type="button"
                              onClick={() =>
                                setExpanded((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                              }
                              className="flex max-w-full items-center gap-1 text-left text-[13px] font-medium text-foreground"
                            >
                              <span className="truncate">{heading}</span>
                              {isOpen ? (
                                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                              ) : (
                                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                              )}
                            </button>
                          ) : (
                            <p className="truncate text-[13px] font-medium text-foreground">
                              {heading}
                            </p>
                          )}

                          {!isBulk && first?.summary && first.summary !== heading ? (
                            <p className="truncate text-xs text-muted-foreground">
                              {first.summary}
                            </p>
                          ) : null}

                          <p className="mt-0.5 truncate text-[11px] text-muted-foreground/80">
                            {sub}
                          </p>

                          {isBulk && isOpen ? (
                            <div className="mt-1.5 space-y-1 border-l-2 border-border pl-2.5 text-xs text-muted-foreground">
                              {item.actions.map((a) => (
                                <p key={a.id} className="truncate">
                                  {a.summary}
                                </p>
                              ))}
                            </div>
                          ) : null}
                        </div>

                        {item.undone ? (
                          <span className="mt-1 inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                            <RotateCcw className="size-3" />
                            {t('audit.undone')}
                          </span>
                        ) : (
                          <Button
                            variant="ghost"
                            size="xs"
                            loading={busyId === item.id}
                            disabled={busyId !== null}
                            onClick={() => void undoBatch(item)}
                            className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
                          >
                            {t('audit.undo')}
                          </Button>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  )
}
