import { type Folder, folderTree } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, cn, Input, Popover, PopoverContent, PopoverTrigger } from '@fixnote/ui'
import {
  Check,
  ChevronDown,
  Folder as FolderIcon,
  FolderPlus,
  Inbox,
  Search,
  Sparkles,
} from 'lucide-react'
import { useMemo, useState } from 'react'

export interface FolderChoice {
  folderId: string | null
  folderName: string
  newFolder: boolean
}

/**
 * Searchable folder selector popover for a Tidy move suggestion (Screen 02 & Preview panel).
 * Shows Inbox ("No folder"), nested writable folders, an AI sparkle on the originally proposed
 * folder, and an inline "New folder…" option at the bottom.
 */
export function FolderPickerPopover({
  folders,
  currentFolderId,
  selected,
  suggestedFolderId,
  suggestedFolderName,
  onSelect,
  disabled,
  triggerClassName,
}: {
  folders: readonly Folder[]
  currentFolderId: string | null
  selected: FolderChoice
  suggestedFolderId?: string | null | undefined
  suggestedFolderName?: string | undefined
  onSelect: (next: FolderChoice) => void
  disabled?: boolean
  triggerClassName?: string
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')

  const writable = useMemo(() => folderTree(folders.filter((f) => f.access !== 'view')), [folders])
  const trimmed = query.trim().toLocaleLowerCase()
  const visible = useMemo(
    () =>
      trimmed
        ? writable.filter((n) => n.folder.name.toLocaleLowerCase().includes(trimmed))
        : writable,
    [writable, trimmed],
  )

  const aiFolderId = suggestedFolderId !== undefined ? suggestedFolderId : selected.folderId
  const aiFolderName = (suggestedFolderName ?? selected.folderName).toLocaleLowerCase()

  const pick = (choice: FolderChoice) => {
    onSelect(choice)
    setOpen(false)
    setQuery('')
    setCreating(false)
    setNewName('')
  }

  const submitNew = () => {
    const clean = newName.replace(/\s+/g, ' ').trim().slice(0, 60)
    if (!clean) return
    const existing = folders.find((f) => f.name.toLocaleLowerCase() === clean.toLocaleLowerCase())
    pick(
      existing
        ? { folderId: existing.id, folderName: existing.name, newFolder: false }
        : { folderId: null, folderName: clean, newFolder: true },
    )
  }

  const label = selected.folderName || t('tidy.noFolder')
  const isInboxSelected = selected.folderId === null && !selected.newFolder && !selected.folderName

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setQuery('')
          setCreating(false)
          setNewName('')
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            'inline-flex h-6 max-w-[200px] items-center gap-1.5 rounded-md bg-secondary/80 px-2 text-xs font-medium text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50',
            triggerClassName,
          )}
        >
          {isInboxSelected ? (
            <Inbox className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate">{label}</span>
          {selected.newFolder ? (
            <span className="shrink-0 rounded bg-brand/15 px-1 text-[10px] font-medium text-brand">
              {t('tidy.newFolderBadge')}
            </span>
          ) : null}
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-1" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b px-2 py-1.5">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('tidy.searchFolder')}
            className="w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
          />
        </div>

        <div className="max-h-64 overflow-y-auto py-1">
          {!trimmed || t('tidy.noFolder').toLocaleLowerCase().includes(trimmed) ? (
            <button
              type="button"
              onClick={() => pick({ folderId: null, folderName: '', newFolder: false })}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors hover:bg-accent',
                isInboxSelected && 'bg-accent/70 font-medium',
              )}
            >
              <Inbox className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{t('tidy.noFolder')}</span>
              {currentFolderId === null ? (
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {t('tidy.currentFolder')}
                </span>
              ) : isInboxSelected ? (
                <Check className="size-3.5 shrink-0 text-foreground" />
              ) : null}
            </button>
          ) : null}

          {selected.newFolder &&
          (!trimmed || selected.folderName.toLocaleLowerCase().includes(trimmed)) ? (
            <button
              type="button"
              onClick={() => pick(selected)}
              className="flex w-full items-center gap-2 rounded-md bg-accent/70 px-2 py-1.5 text-left text-[13px] font-medium transition-colors hover:bg-accent"
            >
              <FolderPlus className="size-4 shrink-0 text-brand" />
              <span className="min-w-0 flex-1 truncate">{selected.folderName}</span>
              {selected.folderName.toLocaleLowerCase() === aiFolderName ? (
                <Sparkles className="size-3.5 shrink-0 text-brand" />
              ) : null}
              <Check className="size-3.5 shrink-0 text-foreground" />
            </button>
          ) : null}

          {visible.map(({ folder, depth }) => {
            const isSelected = !selected.newFolder && selected.folderId === folder.id
            const isCurrent = currentFolderId === folder.id
            const isAi =
              (aiFolderId !== null && aiFolderId === folder.id) ||
              (aiFolderId === null && folder.name.toLocaleLowerCase() === aiFolderName)
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() =>
                  pick({ folderId: folder.id, folderName: folder.name, newFolder: false })
                }
                style={{ paddingLeft: `${8 + Math.min(depth, 4) * 16}px` }}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-[13px] transition-colors hover:bg-accent',
                  isSelected && 'bg-accent/70 font-medium',
                )}
              >
                <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                {isCurrent ? (
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {t('tidy.currentFolder')}
                  </span>
                ) : null}
                {isAi ? <Sparkles className="size-3.5 shrink-0 text-brand" /> : null}
                {isSelected ? <Check className="size-3.5 shrink-0 text-foreground" /> : null}
              </button>
            )
          })}
        </div>

        <div className="border-t pt-1">
          {creating ? (
            <form
              className="flex items-center gap-1.5 p-1"
              onSubmit={(e) => {
                e.preventDefault()
                submitNew()
              }}
            >
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t('tidy.newFolderPlaceholder')}
                className="h-7 text-xs"
              />
              <Button
                type="submit"
                size="sm"
                className="h-7 px-2 text-xs"
                disabled={!newName.trim()}
              >
                <Check className="size-3.5" />
              </Button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setCreating(true)
                setNewName(query.trim())
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-foreground transition-colors hover:bg-accent"
            >
              <FolderPlus className="size-4 shrink-0 text-muted-foreground" />
              <span>{t('tidy.newFolderOption')}</span>
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
