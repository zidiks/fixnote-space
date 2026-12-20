import {
  type AiAction,
  diffLines,
  emailDisplayName,
  type Note,
  NoteHistory,
  type NoteRevision,
  type NoteRevisionSource,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, Chip, cn, Spinner } from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ChevronDown,
  ChevronRight,
  Cloud,
  Pencil,
  RotateCcw,
  Sparkles,
  Users,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { docking, useUi } from '../app/store'
import { fetchCloudNoteHistory, useAccount } from '../lib/account/account'
import { useDb } from '../lib/db'
import { useBackLayer } from '../lib/nav-history'
import { DiffView } from './editor/AiEdit'

type FilterKind = 'all' | 'edits' | 'ai'

interface HistoryEntry {
  id: string
  category: 'edits' | 'ai'
  source: NoteRevisionSource
  heading: string
  detail: string
  content: string
  /** Previous content right before this change (for inline diff preview). */
  previousContent: string | null
  createdAt: number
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

function countLineDelta(before: string, after: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const part of diffLines(before, after)) {
    if (part.kind === 'same') continue
    const lines = part.text.split('\n').filter((l, i, arr) => i < arr.length - 1 || l !== '').length
    if (part.kind === 'add') added += lines
    else removed += lines
  }
  return { added, removed }
}

/**
 * Right-side 340px note change history panel, styled like TidyHistoryPanel with ChatPanel-style
 * rounded card framing. Shows local edits, shared/synced updates, AI actions, inline diffs,
 * and one-click version restore.
 */
export function NoteHistoryPanel({
  note,
  onRestore,
  onClose,
}: {
  note: Note
  onRestore: (content: string) => Promise<void>
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const { driver, audit } = useDb()
  const qc = useQueryClient()
  const [filter, setFilter] = useState<FilterKind>('all')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [busyId, setBusyId] = useState<string | null>(null)
  const [syncingCloud, setSyncingCloud] = useState(false)
  const accountPhase = useAccount((s) => s.phase)

  const narrow = useUi((s) => s.narrow)
  const width = useUi((s) => s.width)
  const layout = useUi((s) => s.layout)
  const listWidth = useUi((s) => s.listWidth)
  const overlay = docking({ narrow, width, layout, listWidth, chatOpen: true }).chatOverlay

  useBackLayer(overlay, onClose)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  // Pull cloud E2EE revisions on demand when the panel opens or switches notes.
  useEffect(() => {
    if (accountPhase !== 'ready') return
    let alive = true
    setSyncingCloud(true)
    void fetchCloudNoteHistory(note.id, note.sharedId)
      .then((count) => {
        if (alive && count > 0) void qc.invalidateQueries({ queryKey: ['note-history', note.id] })
      })
      .finally(() => {
        if (alive) setSyncingCloud(false)
      })
    return () => {
      alive = false
    }
  }, [accountPhase, note.id, note.sharedId, qc])

  const history = useQuery({
    queryKey: ['note-history', note.id, note.updatedAt],
    queryFn: async () => {
      const [revisions, actions] = await Promise.all([
        new NoteHistory(driver).list(note.id, 50),
        audit.list(120),
      ])
      const noteActions = actions.filter((a) => a.changes.some((c) => c.noteId === note.id))
      return { revisions, noteActions }
    },
  })

  const entries = useMemo<HistoryEntry[]>(() => {
    const revisions: NoteRevision[] = history.data?.revisions ?? []
    const actions: AiAction[] = history.data?.noteActions ?? []

    const sourceLabel = (src: NoteRevisionSource) => {
      switch (src) {
        case 'collab':
          return t('note.historySourceCollab')
        case 'sync':
          return t('note.historySourceSync')
        case 'ai':
          return t('note.historySourceAi')
        case 'restore':
          return t('note.historySourceRestore')
        default:
          return t('note.historySourceEdit')
      }
    }

    const allEmails = revisions.map((r) => r.author).filter((a) => a.includes('@'))
    const revEntries: HistoryEntry[] = revisions.map((rev, idx) => {
      const older = revisions[idx + 1]
      const authorLabel = rev.author
        ? rev.author.includes('@')
          ? emailDisplayName(rev.author, allEmails)
          : rev.author
        : ''
      return {
        id: `rev:${rev.id}`,
        category: rev.source === 'ai' ? 'ai' : 'edits',
        source: rev.source,
        heading: authorLabel || sourceLabel(rev.source),
        detail: authorLabel ? sourceLabel(rev.source) : rev.title,
        content: rev.content,
        previousContent: older?.content ?? null,
        createdAt: rev.createdAt,
      }
    })

    // Include AI/MCP/Tidy audit entries for this note that aren't already mirrored as a revision
    // at nearly the same timestamp with the exact same content.
    const aiEntries: HistoryEntry[] = []
    for (const action of actions) {
      const change = action.changes.find((c) => c.noteId === note.id)
      const content = change?.after?.content
      if (typeof content !== 'string') continue
      const duplicated = revisions.some(
        (r) => r.content === content && Math.abs(r.createdAt - action.createdAt) <= 5000,
      )
      if (duplicated) continue
      aiEntries.push({
        id: `ai:${action.id}`,
        category: 'ai',
        source: 'ai',
        heading: action.summary || t('note.historySourceAi'),
        detail: action.provider,
        content,
        previousContent: change?.before?.content ?? null,
        createdAt: action.createdAt,
      })
    }

    return [...revEntries, ...aiEntries].sort((a, b) => b.createdAt - a.createdAt)
  }, [history.data, note.id, t])

  const hasAi = useMemo(() => entries.some((e) => e.category === 'ai'), [entries])

  const filtered = useMemo(
    () => (filter === 'all' ? entries : entries.filter((e) => e.category === filter)),
    [entries, filter],
  )

  const groups = useMemo(() => {
    const out: { key: string; label: string; entries: HistoryEntry[] }[] = []
    for (const entry of filtered) {
      const key = dayKey(entry.createdAt)
      const last = out.at(-1)
      if (last && last.key === key) {
        last.entries.push(entry)
      } else {
        out.push({
          key,
          label: formatDayHeading(
            entry.createdAt,
            i18n.language,
            t('tidy.historyToday'),
            t('tidy.historyYesterday'),
          ),
          entries: [entry],
        })
      }
    }
    return out
  }, [filtered, i18n.language, t])

  const iconFor = (source: NoteRevisionSource) => {
    switch (source) {
      case 'collab':
        return <Users className="size-3.5" />
      case 'sync':
        return <Cloud className="size-3.5" />
      case 'ai':
        return <Sparkles className="size-3.5" />
      case 'restore':
        return <RotateCcw className="size-3.5" />
      default:
        return <Pencil className="size-3.5" />
    }
  }

  const restore = async (entry: HistoryEntry) => {
    if (note.readOnly) return
    setBusyId(entry.id)
    try {
      await onRestore(entry.content)
      await qc.invalidateQueries({ queryKey: ['note-history', note.id] })
      toast(t('note.historyRestored'))
    } finally {
      setBusyId(null)
    }
  }

  const filters: { id: FilterKind; label: string }[] = [
    { id: 'all', label: t('note.historyAll') },
    { id: 'edits', label: t('note.historyEdits') },
    ...(hasAi ? [{ id: 'ai' as const, label: t('note.historyAi') }] : []),
  ]

  const slot = document.getElementById('comments-panel-slot') ?? document.body
  const panel = (
    <aside
      aria-label={t('note.historyTitle')}
      className={cn(
        'mt-1 mr-3 mb-3 ml-1.5 flex min-h-0 w-[340px] max-w-full shrink-0 flex-col overflow-hidden rounded-lg border bg-card text-card-foreground',
        overlay && 'shadow-float',
        'max-sm:m-0 max-sm:w-full max-sm:rounded-none max-sm:border-0',
      )}
    >
      {/* Header */}
      <div className="flex h-[52px] shrink-0 items-center justify-between px-4">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">{t('note.historyTitle')}</h2>
          {syncingCloud ? <Spinner className="size-3 text-muted-foreground" /> : null}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label={t('window.close')} onClick={onClose}>
          <X className="size-4" />
        </Button>
      </div>

      {/* Filter chips (shown when multiple categories exist, matching TidyHistoryPanel) */}
      {filters.length > 2 ? (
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
      ) : null}

      {/* History list */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-6">
        {history.isLoading ? (
          <div className="flex h-40 items-center justify-center text-muted-foreground">
            <Spinner />
          </div>
        ) : groups.length === 0 ? (
          <p className="px-3 py-10 text-center text-xs text-muted-foreground">
            {t('note.historyEmpty')}
          </p>
        ) : (
          <div className="space-y-4">
            {groups.map((group) => (
              <div key={group.key}>
                <div className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                  {group.label}
                </div>
                <div className="space-y-0.5">
                  {group.entries.map((entry) => {
                    const time = formatTime(entry.createdAt, i18n.language)
                    const isCurrent = entry.content === note.content
                    const isOpen = Boolean(expanded[entry.id])
                    const delta =
                      entry.previousContent !== null
                        ? countLineDelta(entry.previousContent, entry.content)
                        : null
                    const diffParts = isOpen
                      ? entry.previousContent !== null
                        ? diffLines(entry.previousContent, entry.content)
                        : null
                      : null

                    return (
                      <div
                        key={entry.id}
                        className="rounded-lg px-2.5 py-2 transition-colors hover:bg-accent/50"
                      >
                        <div className="flex items-start gap-2.5">
                          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                            {iconFor(entry.source)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() =>
                                setExpanded((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))
                              }
                              className="flex max-w-full items-center gap-1 text-left text-[13px] font-medium text-foreground"
                            >
                              <span className="truncate">{entry.heading}</span>
                              {isOpen ? (
                                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                              ) : (
                                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                              )}
                            </button>

                            {entry.detail && entry.detail !== entry.heading ? (
                              <p className="truncate text-xs text-muted-foreground">
                                {entry.detail}
                              </p>
                            ) : null}

                            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground/80 tabular-nums">
                              <span>{time}</span>
                              {delta && (delta.added > 0 || delta.removed > 0) ? (
                                <span className="inline-flex items-center gap-1 font-mono text-[10px]">
                                  {delta.added > 0 ? (
                                    <span className="text-success">+{delta.added}</span>
                                  ) : null}
                                  {delta.removed > 0 ? (
                                    <span className="text-destructive">-{delta.removed}</span>
                                  ) : null}
                                </span>
                              ) : null}
                            </div>
                          </div>

                          {isCurrent ? (
                            <span className="mt-1 shrink-0 text-[11px] text-muted-foreground">
                              {t('note.historyCurrent')}
                            </span>
                          ) : !note.readOnly ? (
                            <Button
                              variant="ghost"
                              size="xs"
                              loading={busyId === entry.id}
                              disabled={busyId !== null}
                              onClick={() => void restore(entry)}
                              className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
                            >
                              {t('note.historyRestore')}
                            </Button>
                          ) : null}
                        </div>

                        {isOpen ? (
                          <div className="mt-2 max-h-56 overflow-y-auto rounded-md border bg-background/70 p-2.5 text-xs">
                            {diffParts ? (
                              diffParts.every((p) => p.kind === 'same') ? (
                                <p className="text-muted-foreground">{t('note.historyNoDiff')}</p>
                              ) : (
                                <DiffView
                                  parts={diffParts}
                                  className="text-xs leading-relaxed break-words"
                                />
                              )
                            ) : (
                              <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground/85">
                                {entry.content}
                              </p>
                            )}
                          </div>
                        ) : null}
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

  return createPortal(
    overlay ? (
      <>
        <button
          type="button"
          aria-label={t('window.close')}
          className="fixed inset-0 z-30 bg-scrim"
          onClick={onClose}
        />
        <div className="fixed inset-y-0 right-0 z-40 flex max-w-full max-sm:left-0">{panel}</div>
      </>
    ) : (
      panel
    ),
    slot,
  )
}
