import type { Note, TidySuggestion } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, cn, Spinner } from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  Check,
  CheckCheck,
  CloudOff,
  Copy,
  FileText,
  Folder as FolderIcon,
  History,
  Inbox,
  RefreshCw,
  RotateCcw,
  WandSparkles,
  X,
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useUi } from '../app/store'
import { useLlm } from '../lib/assistant/llm'
import {
  acceptWithUndo,
  refreshTidyCount,
  runTidy,
  TIDY_LAST_RUN,
  useTidy,
} from '../lib/assistant/tidy'
import { useDb } from '../lib/db'
import { kvStore } from '../lib/kv'
import { useFolders, useInvalidateNotes } from '../lib/queries'
import { useScrollFadeTop } from '../lib/scroll'
import { type FolderChoice, FolderPickerPopover } from './tidy/FolderPickerPopover'
import { MergeCompareDialog } from './tidy/MergeCompareDialog'
import { TidyHistoryPanel } from './tidy/TidyHistoryPanel'
import { TidyPreviewPanel } from './tidy/TidyPreviewPanel'
import { TitleEditorPopover } from './tidy/TitleEditorPopover'

export const TIDY_KEY = ['tidy', 'pending'] as const

interface InlineApplied {
  id: string
  kind: TidySuggestion['kind']
  actionId: string
  prefix: string
  highlight: string
}

/** Accepting suggestions with an Undo toast; shared by the Tidy screen and note toasts. */
export function useAcceptSuggestions() {
  const { tidy, audit } = useDb()
  const qc = useQueryClient()
  const invalidate = useInvalidateNotes()
  const refresh = async () => {
    await Promise.all([
      invalidate(),
      qc.invalidateQueries({ queryKey: TIDY_KEY }),
      qc.invalidateQueries({ queryKey: ['tidy', 'history'] }),
    ])
  }
  return (list: TidySuggestion[], opts?: { toastText?: string; silentToast?: boolean }) =>
    acceptWithUndo(list, { tidy, audit, refresh }, { ...opts, userInitiated: true })
}

function formatShortDate(ts: number | undefined, locale: string): string {
  if (!ts) return ''
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(ts))
}

/**
 * Tidy Up v3: grouped AI suggestions (Folders, Titles, Duplicates) with searchable folder picker,
 * inline title editing, 3-column duplicate merge comparison, right-side note preview, inline undo,
 * change history panel, and dedicated first-run / scanning / all-clear / error states.
 */
export function TidyView() {
  const { t, i18n } = useTranslation()
  const { tidy, audit, driver, repo } = useDb()
  const qc = useQueryClient()
  const invalidateNotes = useInvalidateNotes()
  const navigate = useUi((s) => s.navigate)
  const running = useTidy((s) => s.running)
  const scanningCount = useTidy((s) => s.scanningCount)
  const error = useTidy((s) => s.error)
  const pending = useTidy((s) => s.pending)
  const accept = useAcceptSuggestions()
  const folders = useFolders().data ?? []
  const folderNames = useMemo(() => new Map(folders.map((f) => [f.id, f.name])), [folders])

  const [busy, setBusy] = useState<string | null>(null)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [compareSuggestion, setCompareSuggestion] = useState<Extract<
    TidySuggestion,
    { kind: 'merge' }
  > | null>(null)
  const [inlineApplied, setInlineApplied] = useState<InlineApplied[]>([])

  // Keyed by the count so a background run shows up without a manual refresh.
  const list =
    useQuery({ queryKey: [...TIDY_KEY, pending], queryFn: () => tidy.pending() }).data ?? []

  const lastRunQuery = useQuery({
    queryKey: ['kv', TIDY_LAST_RUN],
    queryFn: () => kvStore(driver).get(TIDY_LAST_RUN),
  })
  const hasEverRun = Boolean(lastRunQuery.data)

  const totalNotes = useQuery({
    queryKey: ['tidy', 'note-count'],
    queryFn: async () => (await repo.counts()).all,
  }).data

  const moveItems = useMemo(
    () => list.filter((s): s is Extract<TidySuggestion, { kind: 'move' }> => s.kind === 'move'),
    [list],
  )
  const titleItems = useMemo(
    () => list.filter((s): s is Extract<TidySuggestion, { kind: 'title' }> => s.kind === 'title'),
    [list],
  )
  const mergeItems = useMemo(
    () => list.filter((s): s is Extract<TidySuggestion, { kind: 'merge' }> => s.kind === 'merge'),
    [list],
  )

  // Metadata (folder + edited date) for notes appearing in duplicate rows.
  const mergeNoteIds = useMemo(
    () => [...new Set(mergeItems.flatMap((m) => [m.noteId, m.otherId]))],
    [mergeItems],
  )
  const mergeNotes = useQuery({
    queryKey: ['tidy', 'merge-meta', mergeNoteIds],
    enabled: mergeNoteIds.length > 0,
    queryFn: async () => {
      const entries = await Promise.all(
        mergeNoteIds.map(async (id) => [id, await repo.getNote(id)] as const),
      )
      return new Map<string, Note | null>(entries)
    },
  }).data

  const activePreview = useMemo(
    () => (previewId ? (list.find((s) => s.id === previewId) ?? null) : null),
    [list, previewId],
  )

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key)
    try {
      await fn()
    } finally {
      setBusy(null)
    }
  }

  const refreshAll = async () => {
    await Promise.all([
      invalidateNotes(),
      qc.invalidateQueries({ queryKey: TIDY_KEY }),
      qc.invalidateQueries({ queryKey: ['tidy', 'history'] }),
      qc.invalidateQueries({ queryKey: ['kv', TIDY_LAST_RUN] }),
    ])
  }

  const triggerCheck = async () => {
    setInlineApplied([])
    await runTidy(tidy, kvStore(driver), totalNotes)
    await refreshAll()
    // Auto mode: what was found is applied at once (Undo in the toast).
    if (useLlm.getState().mode === 'auto') {
      const found = await tidy.pending()
      if (found.length) await accept(found)
    }
  }

  const acceptOne = (s: TidySuggestion, opts?: { swapped?: boolean }) =>
    act(`accept:${s.id}`, async () => {
      const effective: TidySuggestion =
        s.kind === 'merge' && opts?.swapped
          ? {
              ...s,
              noteId: s.otherId,
              noteTitle: s.otherTitle,
              otherId: s.noteId,
              otherTitle: s.noteTitle,
            }
          : s
      const actionIds = await accept([effective], { silentToast: true })
      const actionId = actionIds[0]
      if (actionId) {
        const entry: InlineApplied =
          effective.kind === 'title'
            ? {
                id: `${s.id}:${actionId}`,
                kind: 'title',
                actionId,
                prefix: t('tidy.inlineTitleChanged'),
                highlight: `«${effective.title}»`,
              }
            : effective.kind === 'move'
              ? {
                  id: `${s.id}:${actionId}`,
                  kind: 'move',
                  actionId,
                  prefix: t('tidy.inlineMovedTo'),
                  highlight: `«${effective.folderName || t('tidy.noFolder')}»`,
                }
              : {
                  id: `${s.id}:${actionId}`,
                  kind: 'merge',
                  actionId,
                  prefix: t('tidy.inlineMerged'),
                  highlight: `«${effective.noteTitle || t('common.untitled')}»`,
                }
        setInlineApplied((prev) => [entry, ...prev])
      }
      if (previewId === s.id) setPreviewId(null)
      if (compareSuggestion?.id === s.id) setCompareSuggestion(null)
    })

  const acceptGroup = (kind: 'move' | 'title', items: TidySuggestion[]) =>
    act(`accept-group:${kind}`, async () => {
      const toastText =
        kind === 'move'
          ? t('tidy.toastMoved', { count: items.length })
          : t('tidy.toastTitled', { count: items.length })
      await accept(items, { toastText })
      if (previewId && items.some((i) => i.id === previewId)) setPreviewId(null)
    })

  const rejectOne = (s: TidySuggestion) =>
    act(`reject:${s.id}`, async () => {
      await tidy.reject(s.id)
      await Promise.all([
        qc.invalidateQueries({ queryKey: TIDY_KEY }),
        qc.invalidateQueries({ queryKey: ['tidy', 'history'] }),
      ])
      await refreshTidyCount(tidy)
      if (previewId === s.id) setPreviewId(null)
    })

  const rejectGroup = (kind: 'move' | 'title', items: TidySuggestion[]) =>
    act(`reject-group:${kind}`, async () => {
      const ids = items.map((s) => s.id)
      await tidy.rejectAll(ids)
      await Promise.all([
        qc.invalidateQueries({ queryKey: TIDY_KEY }),
        qc.invalidateQueries({ queryKey: ['tidy', 'history'] }),
      ])
      await refreshTidyCount(tidy)
      if (previewId && ids.includes(previewId)) setPreviewId(null)
      toast(t('tidy.rejectedAll', { count: ids.length }), {
        action: {
          label: t('common.undo'),
          onClick: () =>
            void tidy
              .unreject(ids)
              .then(() =>
                Promise.all([
                  qc.invalidateQueries({ queryKey: TIDY_KEY }),
                  qc.invalidateQueries({ queryKey: ['tidy', 'history'] }),
                ]),
              )
              .then(() => refreshTidyCount(tidy)),
        },
      })
    })

  const undoInline = (item: InlineApplied) =>
    act(`undo:${item.id}`, async () => {
      const res = await audit.undo(item.actionId)
      setInlineApplied((prev) => prev.filter((x) => x.id !== item.id))
      await refreshAll()
      if (!res.ok && res.reason === 'changed') toast(t('audit.changed'))
    })

  const changeMoveFolder = async (id: string, next: FolderChoice) => {
    await tidy.updateMove(id, next)
    await qc.invalidateQueries({ queryKey: TIDY_KEY })
  }

  const changeTitleText = async (id: string, nextTitle: string) => {
    await tidy.updateTitle(id, nextTitle)
    await qc.invalidateQueries({ queryKey: TIDY_KEY })
  }

  const openPreview = (id: string) => {
    setHistoryOpen(false)
    setPreviewId((prev) => (prev === id ? null : id))
  }

  const toggleHistory = () => {
    setPreviewId(null)
    setHistoryOpen((prev) => !prev)
  }

  const showFirstRun =
    !running &&
    !error &&
    list.length === 0 &&
    inlineApplied.length === 0 &&
    !hasEverRun &&
    !lastRunQuery.isLoading
  const showAllClear =
    !running && !error && list.length === 0 && inlineApplied.length === 0 && hasEverRun
  const showErrorCard =
    Boolean(error) && !running && list.length === 0 && inlineApplied.length === 0

  const subtitle = running
    ? t('tidy.subtitleScanning')
    : showErrorCard
      ? t('tidy.subtitleError')
      : showFirstRun
        ? t('tidy.subtitleFirstRun')
        : list.length === 0
          ? t('tidy.subtitleAllClear')
          : t('tidy.suggestionsCount', { count: list.length })

  const showCheckButtonInHeader = !showFirstRun && !showAllClear && !showErrorCard
  const showHistoryButtonInHeader = !showFirstRun

  const moveInline = inlineApplied.filter((i) => i.kind === 'move')
  const titleInline = inlineApplied.filter((i) => i.kind === 'title')
  const mergeInline = inlineApplied.filter((i) => i.kind === 'merge')

  const rightPanelOpen = Boolean(activePreview) || historyOpen
  const scrollRef = useRef<HTMLDivElement>(null)
  useScrollFadeTop(scrollRef)

  return (
    <div className="relative flex h-full min-h-full w-full">
      {/* Main column */}
      <div ref={scrollRef} className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col px-6 pt-7 pb-20 sm:px-10">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight">
                <WandSparkles className="size-5 shrink-0 text-foreground/80" />
                {t('tidy.title')}
              </h1>
              <p className="text-[13px] text-muted-foreground">{subtitle}</p>
            </div>
            <div className="flex items-center gap-2">
              {showHistoryButtonInHeader ? (
                <Button
                  variant={historyOpen ? 'secondary' : 'ghost'}
                  size="sm"
                  onClick={toggleHistory}
                  className={cn(
                    'gap-1.5 text-muted-foreground hover:text-foreground',
                    historyOpen && 'text-foreground',
                  )}
                >
                  <History className="size-4" />
                  {t('tidy.history')}
                </Button>
              ) : null}
              {showCheckButtonInHeader ? (
                <Button
                  variant="outline"
                  size="sm"
                  loading={running}
                  disabled={running}
                  onClick={() => void triggerCheck()}
                >
                  {running ? null : <WandSparkles className="size-4" />}
                  {t('tidy.check')}
                </Button>
              ) : null}
            </div>
          </div>

          {/* Inline error banner when suggestions already exist */}
          {error && !showErrorCard ? (
            <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-2.5 text-sm text-destructive">
              <CloudOff className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">{error}</span>
              <Button variant="ghost" size="xs" onClick={() => void triggerCheck()}>
                {t('tidy.retry')}
              </Button>
            </div>
          ) : null}

          {/* Screen 07: Scanning state */}
          {running ? (
            <div className="mt-6 space-y-3">
              <div className="flex items-start gap-3 rounded-xl border bg-card px-4 py-3.5">
                <Spinner className="mt-0.5 shrink-0 text-muted-foreground" />
                <div className="space-y-0.5">
                  <p className="text-sm font-medium text-foreground">
                    {scanningCount
                      ? t('tidy.scanningTitle', { count: scanningCount })
                      : t('tidy.scanningTitleGeneric')}
                  </p>
                  <p className="text-xs text-muted-foreground">{t('tidy.scanningBody')}</p>
                </div>
              </div>
              {list.length === 0 ? (
                <div className="divide-y rounded-xl border bg-card">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex items-center gap-3 px-4 py-4">
                      <div className="size-4 shrink-0 animate-pulse rounded bg-secondary" />
                      <div className="flex-1 space-y-2">
                        <div
                          className="h-3 animate-pulse rounded-full bg-secondary"
                          style={{ width: `${55 + (i % 2) * 12}%` }}
                        />
                        <div
                          className="h-2.5 animate-pulse rounded-full bg-secondary/70"
                          style={{ width: `${28 + i * 5}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Screen 06: First run */}
          {showFirstRun ? (
            <div className="mt-6 flex flex-1 flex-col items-center justify-center rounded-2xl border bg-card/40 px-6 py-16 text-center">
              <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-secondary">
                <WandSparkles className="size-5 text-foreground/80" />
              </div>
              <h2 className="text-base font-semibold text-foreground">{t('tidy.firstRunTitle')}</h2>
              <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-muted-foreground">
                {t('tidy.firstRunBody')}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-4 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <FolderIcon className="size-3.5" />
                  {t('tidy.groupMove')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <FileText className="size-3.5" />
                  {t('tidy.groupTitle')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Copy className="size-3.5" />
                  {t('tidy.groupMerge')}
                </span>
              </div>
              <Button className="mt-6" onClick={() => void triggerCheck()}>
                <WandSparkles className="size-4" />
                {t('tidy.checkNotes')}
              </Button>
            </div>
          ) : null}

          {/* Screen 09: All clear */}
          {showAllClear ? (
            <div className="mt-6 flex flex-1 flex-col items-center justify-center rounded-2xl border bg-card/40 px-6 py-16 text-center">
              <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <CheckCheck className="size-5" />
              </div>
              <h2 className="text-base font-semibold text-foreground">{t('tidy.allClearTitle')}</h2>
              <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-muted-foreground">
                {t('tidy.allClearBody')}
              </p>
              <Button variant="outline" className="mt-5" onClick={() => void triggerCheck()}>
                <WandSparkles className="size-4" />
                {t('tidy.checkAgain')}
              </Button>
            </div>
          ) : null}

          {/* Screen 10: Error */}
          {showErrorCard ? (
            <div className="mt-6 flex flex-1 flex-col items-center justify-center rounded-2xl border bg-card/40 px-6 py-16 text-center">
              <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                <CloudOff className="size-5" />
              </div>
              <h2 className="text-base font-semibold text-foreground">{t('tidy.errorTitle')}</h2>
              <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-muted-foreground">
                {error || t('tidy.errorBody')}
              </p>
              <Button variant="outline" className="mt-5" onClick={() => void triggerCheck()}>
                <RefreshCw className="size-4" />
                {t('tidy.retry')}
              </Button>
            </div>
          ) : null}

          {/* Screen 01 & 08: Suggestion groups */}
          {(moveItems.length > 0 || moveInline.length > 0) && (
            <section className="mt-7">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                  <span>{t('tidy.groupMove')}</span>
                  {moveItems.length > 0 ? (
                    <span className="tabular-nums">{moveItems.length}</span>
                  ) : null}
                </h2>
                {moveItems.length > 0 ? (
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      disabled={busy !== null}
                      loading={busy === 'reject-group:move'}
                      aria-label={t('tidy.rejectAll')}
                      title={t('tidy.rejectAll')}
                      onClick={() => void rejectGroup('move', moveItems)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={busy !== null}
                      loading={busy === 'accept-group:move'}
                      onClick={() => void acceptGroup('move', moveItems)}
                      className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <CheckCheck className="size-3.5" />
                      {t('tidy.acceptAll')}
                    </Button>
                  </div>
                ) : null}
              </div>
              <ul className="divide-y overflow-hidden rounded-xl border bg-card">
                {moveInline.map((item) => (
                  <InlineAppliedRow
                    key={item.id}
                    item={item}
                    busy={busy === `undo:${item.id}`}
                    disabled={busy !== null}
                    onUndo={() => void undoInline(item)}
                  />
                ))}
                {moveItems.map((s) => {
                  const currentFolderName = s.currentFolderId
                    ? (folderNames.get(s.currentFolderId) ?? t('tidy.noFolder'))
                    : t('tidy.noFolder')
                  const selected = previewId === s.id
                  return (
                    <li
                      key={s.id}
                      className={cn(
                        'flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/40',
                        selected && 'bg-accent/60',
                      )}
                    >
                      <FileText className="size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <button
                          type="button"
                          onClick={() => openPreview(s.id)}
                          className="block max-w-full truncate text-left text-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:underline"
                        >
                          {s.noteTitle || t('common.untitled')}
                        </button>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          {s.currentFolderId ? (
                            <FolderIcon className="size-3.5 shrink-0" />
                          ) : (
                            <Inbox className="size-3.5 shrink-0" />
                          )}
                          <span className="truncate">{currentFolderName}</span>
                          <ArrowRight className="size-3 shrink-0" />
                          <FolderPickerPopover
                            folders={folders}
                            currentFolderId={s.currentFolderId ?? null}
                            selected={{
                              folderId: s.folderId,
                              folderName: s.folderName,
                              newFolder: s.newFolder,
                            }}
                            suggestedFolderId={s.suggestedFolderId}
                            suggestedFolderName={s.suggestedFolderName}
                            onSelect={(next) => void changeMoveFolder(s.id, next)}
                            disabled={busy !== null}
                          />
                        </div>
                      </div>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={busy !== null}
                        loading={busy === `reject:${s.id}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void rejectOne(s)
                        }}
                        aria-label={t('tidy.reject')}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-4" />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy !== null}
                        loading={busy === `accept:${s.id}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void acceptOne(s)
                        }}
                      >
                        <Check className="size-3.5" />
                        {t('tidy.accept')}
                      </Button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          {(titleItems.length > 0 || titleInline.length > 0) && (
            <section className="mt-7">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                  <span>{t('tidy.groupTitle')}</span>
                  {titleItems.length > 0 ? (
                    <span className="tabular-nums">{titleItems.length}</span>
                  ) : null}
                </h2>
                {titleItems.length > 0 ? (
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      disabled={busy !== null}
                      loading={busy === 'reject-group:title'}
                      aria-label={t('tidy.rejectAll')}
                      title={t('tidy.rejectAll')}
                      onClick={() => void rejectGroup('title', titleItems)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={busy !== null}
                      loading={busy === 'accept-group:title'}
                      onClick={() => void acceptGroup('title', titleItems)}
                      className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <CheckCheck className="size-3.5" />
                      {t('tidy.acceptAll')}
                    </Button>
                  </div>
                ) : null}
              </div>
              <ul className="divide-y overflow-hidden rounded-xl border bg-card">
                {titleInline.map((item) => (
                  <InlineAppliedRow
                    key={item.id}
                    item={item}
                    busy={busy === `undo:${item.id}`}
                    disabled={busy !== null}
                    onUndo={() => void undoInline(item)}
                  />
                ))}
                {titleItems.map((s) => {
                  const selected = previewId === s.id
                  return (
                    <li
                      key={s.id}
                      className={cn(
                        'flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/40',
                        selected && 'bg-accent/60',
                      )}
                    >
                      <FileText className="size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <button
                          type="button"
                          onClick={() => openPreview(s.id)}
                          className="block max-w-full truncate text-left text-[13px] text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-none focus-visible:underline"
                        >
                          {s.noteTitle || t('common.untitled')}
                        </button>
                        <div className="flex items-center gap-1.5">
                          <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="min-w-0 truncate text-sm font-medium text-foreground">
                            {s.title}
                          </span>
                          <TitleEditorPopover
                            title={s.title}
                            suggestedTitle={s.suggestedTitle}
                            onSave={(next) => void changeTitleText(s.id, next)}
                            disabled={busy !== null}
                          />
                        </div>
                      </div>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={busy !== null}
                        loading={busy === `reject:${s.id}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void rejectOne(s)
                        }}
                        aria-label={t('tidy.reject')}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-4" />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy !== null}
                        loading={busy === `accept:${s.id}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void acceptOne(s)
                        }}
                      >
                        <Check className="size-3.5" />
                        {t('tidy.accept')}
                      </Button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          {(mergeItems.length > 0 || mergeInline.length > 0) && (
            <section className="mt-7">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                  <span>{t('tidy.groupMerge')}</span>
                  {mergeItems.length > 0 ? (
                    <span className="tabular-nums">{mergeItems.length}</span>
                  ) : null}
                </h2>
                <span className="text-xs text-muted-foreground">{t('tidy.mergeHint')}</span>
              </div>
              <ul className="divide-y overflow-hidden rounded-xl border bg-card">
                {mergeInline.map((item) => (
                  <InlineAppliedRow
                    key={item.id}
                    item={item}
                    busy={busy === `undo:${item.id}`}
                    disabled={busy !== null}
                    onUndo={() => void undoInline(item)}
                  />
                ))}
                {mergeItems.map((s) => {
                  const first = mergeNotes?.get(s.noteId) ?? null
                  const second = mergeNotes?.get(s.otherId) ?? null
                  const firstMeta = [
                    first?.folderId
                      ? (folderNames.get(first.folderId) ?? t('tidy.noFolder'))
                      : t('tidy.noFolder'),
                    formatShortDate(first?.updatedAt, i18n.language),
                    t('tidy.mergeWillKeep'),
                  ]
                    .filter(Boolean)
                    .join(' · ')
                  const secondMeta = [
                    second?.folderId
                      ? (folderNames.get(second.folderId) ?? t('tidy.noFolder'))
                      : t('tidy.noFolder'),
                    formatShortDate(second?.updatedAt, i18n.language),
                    t('tidy.mergeWillTrash'),
                  ]
                    .filter(Boolean)
                    .join(' · ')
                  const selected = previewId === s.id
                  return (
                    <li
                      key={s.id}
                      className={cn(
                        'flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/40',
                        selected && 'bg-accent/60',
                      )}
                    >
                      <Copy className="size-4 shrink-0 text-muted-foreground" />
                      <button
                        type="button"
                        onClick={() => openPreview(s.id)}
                        className="min-w-0 flex-1 space-y-1 text-left focus-visible:outline-none"
                      >
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="truncate text-sm font-medium text-foreground">
                            {s.noteTitle || t('common.untitled')}
                          </span>
                          <span className="truncate text-xs text-muted-foreground">
                            {firstMeta}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="truncate text-sm font-medium text-foreground">
                            {s.otherTitle || t('common.untitled')}
                          </span>
                          <span className="truncate text-xs text-muted-foreground">
                            {secondMeta}
                          </span>
                        </div>
                      </button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={busy !== null}
                        loading={busy === `reject:${s.id}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void rejectOne(s)
                        }}
                        aria-label={t('tidy.reject')}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-4" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy !== null}
                        onClick={(e) => {
                          e.stopPropagation()
                          setCompareSuggestion(s)
                        }}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        {t('tidy.compare')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy !== null}
                        loading={busy === `accept:${s.id}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void acceptOne(s)
                        }}
                      >
                        <Check className="size-3.5" />
                        {t('tidy.mergeAction')}
                      </Button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
        </div>
      </div>

      {/* Right-side Preview or History panel (340px docked on desktop, overlay on narrow viewports) */}
      {rightPanelOpen ? (
        <div className="flex h-full shrink-0 max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-30">
          {activePreview ? (
            <TidyPreviewPanel
              suggestion={activePreview}
              folders={folders}
              busy={busy}
              onClose={() => setPreviewId(null)}
              onOpenNote={(id) => navigate({ kind: 'note', id })}
              onChangeMove={(id, next) => void changeMoveFolder(id, next)}
              onChangeTitle={(id, nextTitle) => void changeTitleText(id, nextTitle)}
              onCompare={() => {
                if (activePreview.kind === 'merge') setCompareSuggestion(activePreview)
              }}
              onReject={() => void rejectOne(activePreview)}
              onAccept={() => void acceptOne(activePreview)}
            />
          ) : historyOpen ? (
            <TidyHistoryPanel tidyKey={TIDY_KEY} onClose={() => setHistoryOpen(false)} />
          ) : null}
        </div>
      ) : null}

      {/* Screen 05: Duplicate comparison dialog */}
      <MergeCompareDialog
        suggestion={compareSuggestion}
        folders={folders}
        busy={compareSuggestion ? busy === `accept:${compareSuggestion.id}` : false}
        onClose={() => setCompareSuggestion(null)}
        onConfirm={(swapped) => {
          if (compareSuggestion) void acceptOne(compareSuggestion, { swapped })
        }}
      />
    </div>
  )
}

/** Inline confirmation row after accepting a single suggestion (Screen 08), with quick Undo. */
function InlineAppliedRow({
  item,
  busy,
  disabled,
  onUndo,
}: {
  item: InlineApplied
  busy: boolean
  disabled: boolean
  onUndo: () => void
}) {
  const { t } = useTranslation()
  return (
    <li className="flex items-center gap-3 bg-secondary/45 px-4 py-3 text-sm">
      <Check className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
      <p className="min-w-0 flex-1 truncate text-muted-foreground">
        {item.prefix} <span className="font-medium text-foreground">{item.highlight}</span>
      </p>
      <Button
        variant="ghost"
        size="xs"
        loading={busy}
        disabled={disabled}
        onClick={onUndo}
        className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
      >
        <RotateCcw className="size-3.5" />
        {t('tidy.undo')}
      </Button>
    </li>
  )
}
