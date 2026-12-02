import { diffMergeLines, type Folder, type Note, type TidySuggestion } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Spinner,
} from '@fixnote/ui'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Plus, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useDb } from '../../lib/db'

type MergeSuggestion = Extract<TidySuggestion, { kind: 'merge' }>

/** Drops the leading markdown H1 when it duplicates the card header title. */
function bodyLines(note: Note): string[] {
  const lines = note.content.split('\n')
  const first = lines[0]?.trim() ?? ''
  const stripped =
    first.startsWith('# ') && first.slice(2).trim() === note.title.trim()
      ? lines.slice(1).join('\n').trimStart()
      : note.content
  return stripped.split('\n').filter((l) => l.trim().length > 0)
}

function keyedLines(lines: readonly string[]): { key: string; text: string }[] {
  const counts = new Map<string, number>()
  return lines.map((text) => {
    const n = (counts.get(text) ?? 0) + 1
    counts.set(text, n)
    return { key: `${n}:${text}`, text }
  })
}

/**
 * Three-column duplicate comparison dialog (Screen 05):
 * Left = base note carried in full, Center = resulting merged note, Right = duplicate note moving
 * to Trash with already-present lines muted and unique lines highlighted in green.
 */
export function MergeCompareDialog({
  suggestion,
  folders,
  busy,
  onClose,
  onConfirm,
}: {
  suggestion: MergeSuggestion | null
  folders: readonly Folder[]
  busy: boolean
  onClose: () => void
  onConfirm: (swapped: boolean) => void
}) {
  const { t } = useTranslation()
  const { repo } = useDb()
  const [swapped, setSwapped] = useState(false)

  const folderNames = useMemo(() => new Map(folders.map((f) => [f.id, f.name])), [folders])

  const notes = useQuery({
    queryKey: ['tidy', 'merge-compare', suggestion?.noteId, suggestion?.otherId],
    enabled: Boolean(suggestion),
    queryFn: async () => {
      if (!suggestion) return null
      const [first, second] = await Promise.all([
        repo.getNote(suggestion.noteId),
        repo.getNote(suggestion.otherId),
      ])
      return { first, second }
    },
  })

  if (!suggestion) return null

  const first = notes.data?.first ?? null
  const second = notes.data?.second ?? null
  const base = swapped ? second : first
  const other = swapped ? first : second

  const firstTitle = first?.title || suggestion.noteTitle || t('common.untitled')
  const secondTitle = second?.title || suggestion.otherTitle || t('common.untitled')
  const baseTitle = swapped ? secondTitle : firstTitle
  const otherTitle = swapped ? firstTitle : secondTitle

  const folderOf = (note: Note | null) =>
    note?.folderId ? (folderNames.get(note.folderId) ?? t('tidy.noFolder')) : t('tidy.noFolder')

  const baseBody = keyedLines(base ? bodyLines(base) : [])
  const diff =
    base && other ? diffMergeLines(base.content, other.content) : { duplicate: [], added: [] }
  const duplicateLines = keyedLines(diff.duplicate)
  const addedLines = keyedLines(diff.added)
  // Remove a heading line from diff if it merely repeats the note title.
  const cleanLine = (line: string) => line.replace(/^#{1,6}\s+/, '').trim()

  return (
    <Dialog
      open={Boolean(suggestion)}
      onOpenChange={(open) => {
        if (!open && !busy) {
          setSwapped(false)
          onClose()
        }
      }}
    >
      <DialogContent
        data-back-layer
        className="flex max-h-[88dvh] w-[min(1184px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0"
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
          <div className="space-y-1">
            <DialogTitle className="text-lg font-semibold tracking-tight">
              {t('tidy.mergeDialogTitle')}
            </DialogTitle>
            <DialogDescription className="text-[13px] text-muted-foreground">
              {t('tidy.mergeDialogBody')}
            </DialogDescription>
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => {
              setSwapped(false)
              onClose()
            }}
            aria-label={t('window.close')}
          >
            <X />
          </Button>
        </div>

        {/* Keep switcher */}
        <div className="flex flex-wrap items-center gap-2 px-6 pb-4">
          <span className="text-xs text-muted-foreground">{t('tidy.mergeKeepLabel')}</span>
          <div className="inline-flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setSwapped(false)}
              className={cn(
                'max-w-[260px] truncate rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                !swapped
                  ? 'border-border bg-card text-foreground shadow-xs'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {firstTitle}
            </button>
            <button
              type="button"
              onClick={() => setSwapped(true)}
              className={cn(
                'max-w-[260px] truncate rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                swapped
                  ? 'border-border bg-card text-foreground shadow-xs'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {secondTitle}
            </button>
          </div>
        </div>

        {/* 3 comparison columns */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5">
          {notes.isLoading ? (
            <div className="flex h-64 items-center justify-center text-muted-foreground">
              <Spinner />
            </div>
          ) : (
            <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.08fr)_auto_minmax(0,1fr)]">
              {/* Left: Base note */}
              <div className="rounded-xl border bg-card p-3.5">
                <div className="mb-3 flex items-center gap-2">
                  <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-foreground">
                    {t('tidy.mergeBadgeBase')}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
                    {baseTitle}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{folderOf(base)}</span>
                </div>
                <div className="rounded-lg bg-violet-500/[0.06] p-3 text-[13px] leading-relaxed dark:bg-violet-400/10">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-violet-600 dark:text-violet-400">
                    <ArrowRight className="size-3.5 shrink-0" />
                    <span>{t('tidy.mergeBaseCarry')}</span>
                  </div>
                  <div className="max-h-64 space-y-1.5 overflow-y-auto whitespace-pre-wrap text-foreground">
                    {baseBody.map((line) => (
                      <p key={line.key}>{line.text}</p>
                    ))}
                  </div>
                </div>
              </div>

              {/* Left connector */}
              <div
                aria-hidden="true"
                className="hidden self-center text-violet-500/70 lg:flex lg:items-center"
              >
                <span className="w-4 border-t border-dashed border-violet-400" />
                <ArrowRight className="size-3.5 -ml-1" />
              </div>

              {/* Center: Resulting note */}
              <div className="rounded-xl border bg-card p-3.5 shadow-xs">
                <div className="mb-3 flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
                    {baseTitle}
                  </span>
                  <span className="shrink-0 rounded-full bg-brand px-2 py-0.5 text-[11px] font-medium text-brand-foreground">
                    {t('tidy.mergeBadgeResult')}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{folderOf(base)}</span>
                </div>
                <div className="space-y-2.5">
                  <div className="rounded-lg bg-violet-500/[0.06] p-3 text-[13px] leading-relaxed dark:bg-violet-400/10">
                    <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-violet-600 dark:text-violet-400">
                      <span className="size-1.5 rounded-full bg-current" />
                      <span className="truncate">
                        {t('tidy.mergeFromNote', { title: baseTitle })}
                      </span>
                    </div>
                    <div className="max-h-48 space-y-1.5 overflow-y-auto whitespace-pre-wrap text-foreground">
                      {baseBody.map((line) => (
                        <p key={line.key}>{line.text}</p>
                      ))}
                    </div>
                  </div>
                  {addedLines.length > 0 ? (
                    <div className="rounded-lg bg-emerald-500/[0.08] p-3 text-[13px] leading-relaxed dark:bg-emerald-400/10">
                      <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <Plus className="size-3.5 shrink-0" />
                        <span className="truncate">
                          {t('tidy.mergeFromNote', { title: otherTitle })}
                        </span>
                      </div>
                      <div className="max-h-36 space-y-1.5 overflow-y-auto whitespace-pre-wrap text-foreground">
                        {addedLines.map((line) => (
                          <p key={line.key}>{line.text}</p>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Right connector */}
              <div
                aria-hidden="true"
                className="hidden self-center text-emerald-600/70 lg:flex lg:items-center"
              >
                <ArrowLeft className="size-3.5 -mr-1" />
                <span className="w-4 border-t border-dashed border-emerald-500" />
              </div>

              {/* Right: Duplicate note going to Trash */}
              <div className="rounded-xl border bg-card p-3.5">
                <div className="mb-3 flex items-center gap-2">
                  <span className="shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium text-foreground">
                    {t('tidy.mergeBadgeTrash')}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
                    {otherTitle}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{folderOf(other)}</span>
                </div>
                <div className="space-y-2.5">
                  {duplicateLines.length > 0 ? (
                    <div className="max-h-32 space-y-1.5 overflow-y-auto px-1 text-[13px] text-muted-foreground">
                      {duplicateLines.map((line) => (
                        <div key={line.key} className="flex items-baseline justify-between gap-2">
                          <span className="min-w-0 truncate">{cleanLine(line.text)}</span>
                          <span className="shrink-0 text-[11px] text-muted-foreground/80">
                            {t('tidy.mergeAlreadyHave')}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {addedLines.length > 0 ? (
                    <div className="rounded-lg bg-emerald-500/[0.08] p-3 text-[13px] leading-relaxed dark:bg-emerald-400/10">
                      <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <ArrowLeft className="size-3.5 shrink-0" />
                        <span>{t('tidy.mergeUniqueCarry')}</span>
                      </div>
                      <div className="max-h-44 space-y-1.5 overflow-y-auto whitespace-pre-wrap text-foreground">
                        {addedLines.map((line) => (
                          <p key={line.key}>{line.text}</p>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="px-1 text-xs text-muted-foreground">{t('tidy.mergeNoUnique')}</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-6 py-4">
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Trash2 className="size-3.5 shrink-0" />
            <span>{t('tidy.mergeTrashNote', { title: otherTitle })}</span>
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setSwapped(false)
                onClose()
              }}
            >
              {t('tidy.mergeCancel')}
            </Button>
            <Button
              loading={busy}
              disabled={!base || !other}
              onClick={() => {
                onConfirm(swapped)
                setSwapped(false)
              }}
            >
              {t('tidy.mergeAction')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
