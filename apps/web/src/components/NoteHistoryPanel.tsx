import {
  type AiAction,
  diffLines,
  diffWords,
  emailDisplayName,
  type Note,
  NoteHistory,
  type NoteRevision,
  type NoteRevisionSource,
  redactProtectedReferences,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  Chip,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Spinner,
} from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ChevronRight,
  Cloud,
  Pencil,
  RotateCcw,
  Sparkles,
  UnfoldVertical,
  Users,
  X,
} from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { docking, useUi } from '../app/store'
import { fetchCloudNoteHistory, useAccount } from '../lib/account/account'
import { useDb } from '../lib/db'
import { useBackLayer } from '../lib/nav-history'

type FilterKind = 'all' | 'edits' | 'ai'
type CompareMode = 'edit' | 'vsCurrent'

interface HistoryEntry {
  id: string
  category: 'edits' | 'ai'
  source: NoteRevisionSource
  heading: string
  detail: string
  content: string
  /** Previous content right before this change. */
  previousContent: string | null
  /** Precomputed line delta so list rows never recompute O(N) diffs during render. */
  delta: { added: number; removed: number } | null
  createdAt: number
}

interface FlatDiffLine {
  kind: 'same' | 'add' | 'del'
  text: string
  /** Optional paired text for inline word-level highlight on modified lines. */
  paired?: string
}

type DiffChunk =
  | { kind: 'lines'; id: string; lines: FlatDiffLine[] }
  | { kind: 'collapsed'; id: string; lines: FlatDiffLine[] }

const CONTEXT_LINES = 3
const MIN_COLLAPSE_LINES = 6

function dayKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function formatTime(ts: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(
    new Date(ts),
  )
}

function formatFullTimestamp(ts: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ts))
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

/** Replaces raw attachment URIs and protected fragment markers with readable labels for diff display. */
function formatDiffText(raw: string, imageLabel: string): string {
  return redactProtectedReferences(raw)
    .replace(/!\[([^\]]*)\]\(attachment:[^)\s]+(?:\s+"[^"]*")?\)/g, (_m, alt: string) =>
      alt.trim() ? `[${alt.trim()}]` : `[${imageLabel}]`,
    )
    .replace(
      /\[([^\]]+)\]\(attachment:[^)\s]+(?:\s+"[^"]*")?\)/g,
      (_m, name: string) => `[${name}]`,
    )
}

function splitPartLines(text: string): string[] {
  const lines = text.split('\n')
  if (lines.length > 1 && lines.at(-1) === '') lines.pop()
  return lines
}

function countLineDelta(before: string, after: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const part of diffLines(before, after)) {
    if (part.kind === 'same') continue
    const lines = splitPartLines(part.text).length
    if (part.kind === 'add') added += lines
    else removed += lines
  }
  return { added, removed }
}

/** Builds line-by-line diff rows with word-level pairing and collapsible long unchanged spans. */
function buildDiffChunks(before: string, after: string, imageLabel: string): DiffChunk[] {
  const parts = diffLines(formatDiffText(before, imageLabel), formatDiffText(after, imageLabel))
  const flat: FlatDiffLine[] = []
  for (const part of parts) {
    for (const line of splitPartLines(part.text)) {
      flat.push({ kind: part.kind, text: line })
    }
  }

  // Pair equal-length adjacent del/add blocks so inline word edits stand out cleanly.
  let i = 0
  while (i < flat.length) {
    if (flat[i]?.kind !== 'del') {
      i++
      continue
    }
    const delStart = i
    while (flat[i]?.kind === 'del') i++
    const delEnd = i
    const addStart = i
    while (flat[i]?.kind === 'add') i++
    const addEnd = i
    const delCount = delEnd - delStart
    const addCount = addEnd - addStart
    if (delCount > 0 && delCount === addCount) {
      for (let k = 0; k < delCount; k++) {
        const delRow = flat[delStart + k]
        const addRow = flat[addStart + k]
        if (delRow && addRow) {
          delRow.paired = addRow.text
          addRow.paired = delRow.text
        }
      }
    }
  }

  // Collapse long unchanged runs while keeping CONTEXT_LINES around every edit.
  const chunks: DiffChunk[] = []
  let idx = 0
  let chunkNum = 0
  while (idx < flat.length) {
    if (flat[idx]?.kind !== 'same') {
      const start = idx
      while (idx < flat.length && flat[idx]?.kind !== 'same') idx++
      chunks.push({ kind: 'lines', id: `c:${chunkNum++}`, lines: flat.slice(start, idx) })
      continue
    }
    const start = idx
    while (idx < flat.length && flat[idx]?.kind === 'same') idx++
    const run = flat.slice(start, idx)
    const hasBefore = start > 0
    const hasAfter = idx < flat.length
    const lead = hasBefore ? CONTEXT_LINES : 0
    const trail = hasAfter ? CONTEXT_LINES : 0
    const hidden = run.length - lead - trail
    if (hidden >= MIN_COLLAPSE_LINES) {
      if (lead > 0) {
        chunks.push({ kind: 'lines', id: `c:${chunkNum++}`, lines: run.slice(0, lead) })
      }
      chunks.push({
        kind: 'collapsed',
        id: `c:${chunkNum++}`,
        lines: run.slice(lead, run.length - trail),
      })
      if (trail > 0) {
        chunks.push({
          kind: 'lines',
          id: `c:${chunkNum++}`,
          lines: run.slice(run.length - trail),
        })
      }
    } else {
      chunks.push({ kind: 'lines', id: `c:${chunkNum++}`, lines: run })
    }
  }
  return chunks
}

function renderDiffRow(line: FlatDiffLine, key: string) {
  const isAdd = line.kind === 'add'
  const isDel = line.kind === 'del'

  let content: ReactNode = line.text || '\u00a0'
  if (line.paired !== undefined && (isAdd || isDel)) {
    const words = isDel ? diffWords(line.text, line.paired) : diffWords(line.paired, line.text)
    content = words.map((w, wi) => {
      if (isDel && w.kind === 'add') return null
      if (isAdd && w.kind === 'del') return null
      if (w.kind === 'same') {
        // biome-ignore lint/suspicious/noArrayIndexKey: word diff tokens have no stable id
        return <span key={wi}>{w.text}</span>
      }
      return (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: word diff tokens have no stable id
          key={wi}
          className={cn('rounded-[3px] px-0.5', isDel ? 'bg-destructive/20' : 'bg-success/25')}
        >
          {w.text}
        </span>
      )
    })
  }

  return (
    <div
      key={key}
      className={cn(
        'flex items-start gap-2.5 px-4 py-0.5 text-[13px] leading-relaxed',
        isAdd && 'bg-success/[0.10] text-foreground',
        isDel && 'bg-destructive/[0.08] text-foreground/85',
        !isAdd && !isDel && 'text-muted-foreground',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'w-3 shrink-0 select-none text-center font-mono text-xs leading-relaxed',
          isAdd && 'font-semibold text-success',
          isDel && 'font-semibold text-destructive',
          !isAdd && !isDel && 'opacity-30',
        )}
      >
        {isAdd ? '+' : isDel ? '−' : ' '}
      </span>
      <span
        className={cn(
          'min-w-0 flex-1 whitespace-pre-wrap break-words',
          isDel && 'line-through decoration-destructive/45',
        )}
      >
        {content}
      </span>
    </div>
  )
}

/**
 * Full-width revision diff modal styled to match Tidy's MergeCompareDialog.
 * Shows word-highlighted line diffs, collapsible unchanged context, optional comparison against
 * the current note, and a one-click restore action.
 */
function NoteRevisionDiffDialog({
  entry,
  currentContent,
  readOnly,
  busy,
  icon,
  onClose,
  onRestore,
}: {
  entry: HistoryEntry | null
  currentContent: string
  readOnly: boolean
  busy: boolean
  icon: ReactNode
  onClose: () => void
  onRestore: (entry: HistoryEntry) => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const [mode, setMode] = useState<CompareMode>('edit')
  const [expandedChunks, setExpandedChunks] = useState<Record<string, boolean>>({})

  const isCurrent = Boolean(entry && entry.content === currentContent)
  const canCompareEdit = Boolean(entry && entry.previousContent !== null)
  const canCompareCurrent = Boolean(entry && !isCurrent)
  const activeMode: CompareMode =
    mode === 'edit' && canCompareEdit ? 'edit' : canCompareCurrent ? 'vsCurrent' : 'edit'

  const beforeText = !entry ? null : activeMode === 'edit' ? entry.previousContent : currentContent

  const imageLabel = t('note.historyImagePlaceholder')
  const delta = useMemo(
    () => (entry && beforeText !== null ? countLineDelta(beforeText, entry.content) : null),
    [entry, beforeText],
  )
  const chunks = useMemo(
    () =>
      entry && beforeText !== null ? buildDiffChunks(beforeText, entry.content, imageLabel) : [],
    [entry, beforeText, imageLabel],
  )
  const hasChanges = Boolean(delta && (delta.added > 0 || delta.removed > 0))
  const snapshotLines = useMemo(
    () =>
      entry && beforeText === null ? splitPartLines(formatDiffText(entry.content, imageLabel)) : [],
    [entry, beforeText, imageLabel],
  )

  if (!entry) return null

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        data-back-layer
        className="flex max-h-[88dvh] w-[min(860px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground">
              {icon}
            </span>
            <div className="min-w-0 space-y-0.5">
              <DialogTitle className="truncate text-base font-semibold tracking-tight">
                {entry.heading}
              </DialogTitle>
              <DialogDescription className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                {entry.detail && entry.detail !== entry.heading ? (
                  <span>{entry.detail}</span>
                ) : null}
                <span>{formatFullTimestamp(entry.createdAt, i18n.language)}</span>
                {delta && (delta.added > 0 || delta.removed > 0) ? (
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                    {delta.added > 0 ? <span className="text-success">+{delta.added}</span> : null}
                    {delta.removed > 0 ? (
                      <span className="text-destructive">−{delta.removed}</span>
                    ) : null}
                  </span>
                ) : null}
              </DialogDescription>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            disabled={busy}
            onClick={onClose}
            aria-label={t('window.close')}
          >
            <X />
          </Button>
        </div>

        {/* Comparison mode pills */}
        {canCompareEdit && canCompareCurrent ? (
          <div className="flex flex-wrap items-center gap-1 px-6 pb-3.5">
            <button
              type="button"
              onClick={() => {
                setMode('edit')
                setExpandedChunks({})
              }}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                activeMode === 'edit'
                  ? 'border-border bg-card text-foreground shadow-xs'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {t('note.historyDiffThisEdit')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('vsCurrent')
                setExpandedChunks({})
              }}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                activeMode === 'vsCurrent'
                  ? 'border-border bg-card text-foreground shadow-xs'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {t('note.historyDiffVsCurrent')}
            </button>
          </div>
        ) : null}

        {/* Diff body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5">
          <div className="overflow-hidden rounded-xl border bg-card">
            {beforeText !== null ? (
              !hasChanges ? (
                <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                  {t('note.historyNoDiff')}
                </p>
              ) : (
                <div className="divide-y divide-border/40 py-2">
                  {chunks.map((chunk) => {
                    if (chunk.kind === 'collapsed' && !expandedChunks[chunk.id]) {
                      return (
                        <button
                          key={chunk.id}
                          type="button"
                          onClick={() =>
                            setExpandedChunks((prev) => ({ ...prev, [chunk.id]: true }))
                          }
                          className="my-1 flex w-full items-center justify-center gap-1.5 bg-muted/40 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
                        >
                          <UnfoldVertical className="size-3.5" />
                          <span>
                            {t('note.historyShowUnchanged', { count: chunk.lines.length })}
                          </span>
                        </button>
                      )
                    }
                    return (
                      <div key={chunk.id} className="border-none">
                        {chunk.lines.map((line, li) => renderDiffRow(line, `${chunk.id}:${li}`))}
                      </div>
                    )
                  })}
                </div>
              )
            ) : (
              <div className="py-2">
                <div className="border-b px-4 pb-2 text-xs font-medium text-muted-foreground">
                  {t('note.historyFirstVersion')}
                </div>
                <div className="space-y-0.5 px-4 pt-2.5 pb-1 text-[13px] leading-relaxed text-foreground">
                  {snapshotLines.map((line, li) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: snapshot preview lines have no stable id
                    <p key={li} className="whitespace-pre-wrap break-words">
                      {line || '\u00a0'}
                    </p>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t px-6 py-3.5">
          <div>
            {isCurrent ? (
              <span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-muted-foreground">
                {t('note.historyCurrent')}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>
              {t('window.close')}
            </Button>
            {!isCurrent && !readOnly ? (
              <Button
                size="sm"
                loading={busy}
                onClick={() => {
                  void onRestore(entry).then(onClose)
                }}
              >
                <RotateCcw className="size-3.5" />
                {t('note.historyRestore')}
              </Button>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Right-side 340px note change history panel, styled like TidyHistoryPanel with ChatPanel-style
 * rounded card framing. Shows local edits, shared/synced updates, AI actions, a diff modal on
 * click, and one-click version restore.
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
  const [selected, setSelected] = useState<HistoryEntry | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [syncingCloud, setSyncingCloud] = useState(false)
  const accountPhase = useAccount((s) => s.phase)

  const narrow = useUi((s) => s.narrow)
  const width = useUi((s) => s.width)
  const layout = useUi((s) => s.layout)
  const listWidth = useUi((s) => s.listWidth)
  const overlay = docking({ narrow, width, layout, listWidth, chatOpen: true }).chatOverlay

  useBackLayer(overlay && !selected, onClose)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !selected) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, selected])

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
      const delta =
        rev.addedLines != null && rev.removedLines != null
          ? { added: rev.addedLines, removed: rev.removedLines }
          : older
            ? countLineDelta(older.content, rev.content)
            : null
      return {
        id: `rev:${rev.id}`,
        category: rev.source === 'ai' ? 'ai' : 'edits',
        source: rev.source,
        heading: authorLabel || sourceLabel(rev.source),
        detail: authorLabel ? sourceLabel(rev.source) : rev.title,
        content: rev.content,
        previousContent: older?.content ?? null,
        delta,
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
      const previousContent = change?.before?.content ?? null
      aiEntries.push({
        id: `ai:${action.id}`,
        category: 'ai',
        source: 'ai',
        heading: action.summary || t('note.historySourceAi'),
        detail: action.provider,
        content,
        previousContent,
        delta: previousContent !== null ? countLineDelta(previousContent, content) : null,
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
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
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
                    const delta = entry.delta

                    return (
                      <div
                        key={entry.id}
                        className="group/row flex items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-accent/50"
                      >
                        <button
                          type="button"
                          onClick={() => setSelected(entry)}
                          className="flex min-w-0 flex-1 items-start gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                            {iconFor(entry.source)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex max-w-full items-center gap-1 text-[13px] font-medium text-foreground">
                              <span className="truncate">{entry.heading}</span>
                              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/70 transition-transform group-hover/row:translate-x-0.5" />
                            </span>

                            {entry.detail && entry.detail !== entry.heading ? (
                              <span className="block truncate text-xs text-muted-foreground">
                                {entry.detail}
                              </span>
                            ) : null}

                            <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground/80 tabular-nums">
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
                            </span>
                          </span>
                        </button>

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

  return (
    <>
      {createPortal(
        overlay ? (
          <>
            <button
              type="button"
              aria-label={t('window.close')}
              className="fixed inset-0 z-30 bg-scrim"
              onClick={onClose}
            />
            <div className="fixed inset-y-0 right-0 z-40 flex max-w-full max-sm:left-0">
              {panel}
            </div>
          </>
        ) : (
          panel
        ),
        slot,
      )}
      <NoteRevisionDiffDialog
        key={selected?.id ?? 'none'}
        entry={selected}
        currentContent={note.content}
        readOnly={Boolean(note.readOnly)}
        busy={Boolean(selected && busyId === selected.id)}
        icon={selected ? iconFor(selected.source) : null}
        onClose={() => setSelected(null)}
        onRestore={restore}
      />
    </>
  )
}
