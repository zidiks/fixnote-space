import { type Folder, type TidySuggestion, toPlainText } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, Spinner } from '@fixnote/ui'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  Check,
  ExternalLink,
  Folder as FolderIcon,
  Inbox,
  Sparkles,
  X,
} from 'lucide-react'
import { useMemo } from 'react'
import { useDb } from '../../lib/db'
import { type FolderChoice, FolderPickerPopover } from './FolderPickerPopover'
import { TitleEditorPopover } from './TitleEditorPopover'

/**
 * Right-side 340px note preview panel when a Tidy suggestion row is selected (Screen 03).
 * Displays the full note text alongside the proposed change and quick Reject / Accept controls.
 */
export function TidyPreviewPanel({
  suggestion,
  folders,
  busy,
  onClose,
  onOpenNote,
  onChangeMove,
  onChangeTitle,
  onCompare,
  onReject,
  onAccept,
}: {
  suggestion: TidySuggestion
  folders: readonly Folder[]
  busy: string | null
  onClose: () => void
  onOpenNote: (noteId: string) => void
  onChangeMove: (id: string, next: FolderChoice) => void
  onChangeTitle: (id: string, nextTitle: string) => void
  onCompare: () => void
  onReject: () => void
  onAccept: () => void
}) {
  const { t } = useTranslation()
  const { repo } = useDb()
  const folderNames = useMemo(() => new Map(folders.map((f) => [f.id, f.name])), [folders])

  const noteQuery = useQuery({
    queryKey: ['tidy', 'preview-note', suggestion.noteId],
    queryFn: () => repo.getNote(suggestion.noteId),
  })

  const note = noteQuery.data
  const title = note?.title || suggestion.noteTitle || t('common.untitled')
  const currentFolderId = note?.folderId ?? suggestion.currentFolderId ?? null
  const currentFolderName = currentFolderId
    ? (folderNames.get(currentFolderId) ?? t('tidy.noFolder'))
    : t('tidy.noFolder')

  // Split note content into clean readable paragraphs, omitting a duplicate leading title line.
  const paragraphs = useMemo(() => {
    if (!note?.content) return []
    const raw = note.content.trim()
    const lines = raw.split('\n')
    const firstPlain = toPlainText(lines[0] ?? '').trim()
    const body = firstPlain === title.trim() ? lines.slice(1).join('\n').trim() : raw
    if (!body) return []
    const counts = new Map<string, number>()
    return body
      .split(/\n{2,}/)
      .map((p) => toPlainText(p).trim())
      .filter(Boolean)
      .map((text) => {
        const n = (counts.get(text) ?? 0) + 1
        counts.set(text, n)
        return { key: `${n}:${text}`, text }
      })
  }, [note?.content, title])

  const isBusy = busy !== null

  return (
    <aside className="mt-1 mr-3 mb-3 ml-1.5 flex min-h-0 w-[340px] max-w-full shrink-0 flex-col overflow-hidden rounded-lg border bg-card max-lg:shadow-float max-sm:m-0 max-sm:w-full max-sm:rounded-none max-sm:border-0">
      {/* Header */}
      <div className="flex h-[52px] shrink-0 items-center justify-between border-b px-4">
        <h2 className="text-sm font-semibold">{t('tidy.previewTitle')}</h2>
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('tidy.previewOpenNote')}
            title={t('tidy.previewOpenNote')}
            onClick={() => onOpenNote(suggestion.noteId)}
          >
            <ExternalLink className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('window.close')}
            title={t('window.close')}
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>

      {/* Scrollable body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {/* Meta row */}
        <div className="mb-3.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {currentFolderId ? (
            <FolderIcon className="size-3.5 shrink-0" />
          ) : (
            <Inbox className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{currentFolderName}</span>
          {suggestion.kind === 'move' ? (
            <>
              <ArrowRight className="size-3 shrink-0" />
              <span className="inline-flex items-center gap-1 rounded-md bg-secondary/80 px-2 py-0.5 font-medium text-foreground">
                <FolderIcon className="size-3 shrink-0 text-muted-foreground" />
                <span className="truncate">{suggestion.folderName || t('tidy.noFolder')}</span>
              </span>
            </>
          ) : null}
        </div>

        <h3 className="text-[19px] leading-snug font-semibold tracking-tight text-foreground">
          {title}
        </h3>

        {noteQuery.isLoading ? (
          <div className="mt-6 flex justify-center text-muted-foreground">
            <Spinner />
          </div>
        ) : paragraphs.length > 0 ? (
          <div className="mt-4 space-y-3.5 text-sm leading-relaxed text-foreground/85">
            {paragraphs.map((p) => (
              <p key={p.key} className="whitespace-pre-wrap">
                {p.text}
              </p>
            ))}
          </div>
        ) : null}
      </div>

      {/* Bottom suggestion bar */}
      <div className="shrink-0 space-y-3 border-t bg-card px-3.5 py-3">
        <div className="flex items-center gap-1.5 text-xs">
          <Sparkles className="size-3.5 shrink-0 text-brand" />
          {suggestion.kind === 'move' ? (
            <>
              <span className="shrink-0 text-muted-foreground">{t('tidy.previewMoveTo')}</span>
              <FolderPickerPopover
                folders={folders}
                currentFolderId={currentFolderId}
                selected={{
                  folderId: suggestion.folderId,
                  folderName: suggestion.folderName,
                  newFolder: suggestion.newFolder,
                }}
                suggestedFolderId={suggestion.suggestedFolderId}
                suggestedFolderName={suggestion.suggestedFolderName}
                onSelect={(next) => onChangeMove(suggestion.id, next)}
                disabled={isBusy}
              />
            </>
          ) : suggestion.kind === 'title' ? (
            <>
              <span className="shrink-0 text-muted-foreground">{t('tidy.previewSetTitle')}:</span>
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                {suggestion.title}
              </span>
              <TitleEditorPopover
                title={suggestion.title}
                suggestedTitle={suggestion.suggestedTitle}
                onSave={(nextTitle) => onChangeTitle(suggestion.id, nextTitle)}
                disabled={isBusy}
              />
            </>
          ) : (
            <>
              <span className="shrink-0 text-muted-foreground">{t('tidy.previewMergeWith')}</span>
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                {suggestion.otherTitle || t('common.untitled')}
              </span>
            </>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          {suggestion.kind === 'merge' ? (
            <Button variant="outline" size="sm" disabled={isBusy} onClick={onCompare}>
              {t('tidy.compare')}
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={isBusy}
              loading={busy === `reject:${suggestion.id}`}
              onClick={onReject}
            >
              {t('tidy.reject')}
            </Button>
          )}
          <Button
            size="sm"
            disabled={isBusy}
            loading={busy === `accept:${suggestion.id}`}
            onClick={onAccept}
          >
            <Check />
            {suggestion.kind === 'merge' ? t('tidy.mergeAction') : t('tidy.accept')}
          </Button>
        </div>
      </div>
    </aside>
  )
}
