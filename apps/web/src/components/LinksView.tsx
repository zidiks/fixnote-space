import {
  addLesson,
  cleanUrl,
  type Folder,
  findLinkNote,
  folderTree,
  LESSONS_KEY,
  linkDescriptionOf,
  linkHost,
  linkMarkdown,
  type NoteSummary,
  parseLessons,
  standaloneUrl,
  updateLinkMarkdown,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  ConfirmDialog,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@fixnote/ui'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  FileText,
  Folder as FolderLucide,
  FolderPlus,
  Globe,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import {
  type DragEvent,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { toast } from 'sonner'
import { type Route, useUi } from '../app/store'
import { useAccount } from '../lib/account/account'
import { useLlm } from '../lib/assistant/llm'
import { useDb } from '../lib/db'
import { errorMessage } from '../lib/errors'
import { kvStore } from '../lib/kv'
import { linkFetcher } from '../lib/links'
import { useNoteList } from '../lib/note-list'
import { platform } from '../lib/platform'
import {
  useCounts,
  useDeleteWithUndo,
  useFolderMutations,
  useFolders,
  useInvalidateNotes,
  useLinkFolders,
  useSearch,
} from '../lib/queries'
import { FolderShareDialog } from './FolderShareDialog'
import { usePasteUrlToSave } from './NewLinkDialog'
import { FolderIcon } from './SidebarIcons'

type LinksRoute = Extract<Route, { kind: 'links' }>

const MAX_VISIBLE_TABS = 7

/** Accepts bare domains like `linear.app` as well as full `https://…` URLs. */
function coerceUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const direct = standaloneUrl(trimmed)
  if (direct) return direct
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed)) {
    return standaloneUrl(`https://${trimmed}`)
  }
  return null
}

/** Favicon for a bookmark with clean Globe fallback matching Figma `Links / Favicon / Fallback`. */
export function BookmarkFavicon({
  url,
  className = 'size-4',
}: {
  url: string
  className?: string
}) {
  const localOnly = useLlm((s) => s.localOnly)
  const [failed, setFailed] = useState(false)
  const host = linkHost(url)
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset error state when host changes
  useEffect(() => {
    setFailed(false)
  }, [host])
  if (localOnly || !host || failed) {
    return <Globe className={cn(className, 'shrink-0 text-muted-foreground')} />
  }
  return (
    <img
      src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=32`}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => setFailed(true)}
      className={cn(className, 'shrink-0 rounded-[3px] object-contain')}
    />
  )
}

export function LinksView({ route }: { route: LinksRoute }) {
  const { t } = useTranslation()
  const navigate = useUi((s) => s.navigate)
  const reading = useUi((s) => s.fontMode === 'reading')
  const folders = useFolders().data ?? []
  const linkFoldersData = useLinkFolders().data ?? []
  const counts = useCounts().data
  const canShare = useAccount((s) => s.phase === 'ready')
  const { create, rename, reorder, removeLinks } = useFolderMutations()

  const activeFolderId = route.folder
  const [searchOpen, setSearchOpen] = useState(false)
  const [queryText, setQueryText] = useState('')
  const query = useDeferredValue(queryText).trim()
  const searchInputRef = useRef<HTMLInputElement>(null)

  const [addOpen, setAddOpen] = useState(false)
  const [newFolderOpen, setNewFolderOpen] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [sharingFolder, setSharingFolder] = useState<Folder | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Folder | null>(null)
  const [recentId, setRecentId] = useState<string | null>(null)

  // Drag-and-drop tab reorder state.
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropBeforeId, setDropBeforeId] = useState<string | null>(null)

  // Paste any URL while viewing Links to save directly into the active folder tab.
  usePasteUrlToSave(true, activeFolderId ?? null)

  // Folder counts map for link-only count per folder.
  const linkCountByFolder = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of linkFoldersData) {
      if (row.folderId) map.set(row.folderId, row.count)
    }
    return map
  }, [linkFoldersData])

  // Build ordered folder tabs: top-level folders + any subfolder holding links (or currently active),
  // preserving explicit `folder.sort` order from SQLite.
  const tabFolders = useMemo(() => {
    const byId = new Map(folders.map((f) => [f.id, f]))
    const picked = new Set<string>()
    for (const f of folders) {
      if (f.parentId === null) picked.add(f.id)
      if ((linkCountByFolder.get(f.id) ?? 0) > 0) picked.add(f.id)
    }
    if (activeFolderId && byId.has(activeFolderId)) picked.add(activeFolderId)
    return folders.filter((f) => picked.has(f.id))
  }, [folders, linkCountByFolder, activeFolderId])

  const { visibleTabs, overflowTabs } = useMemo(() => {
    if (tabFolders.length <= MAX_VISIBLE_TABS) {
      return { visibleTabs: tabFolders, overflowTabs: [] as Folder[] }
    }
    const vis = tabFolders.slice(0, MAX_VISIBLE_TABS)
    const rest = tabFolders.slice(MAX_VISIBLE_TABS)
    if (activeFolderId && rest.some((f) => f.id === activeFolderId)) {
      const active = rest.find((f) => f.id === activeFolderId)
      if (active) {
        const swapped = [...vis.slice(0, MAX_VISIBLE_TABS - 1), active]
        const swappedIds = new Set(swapped.map((f) => f.id))
        return {
          visibleTabs: swapped,
          overflowTabs: tabFolders.filter((f) => !swappedIds.has(f.id)),
        }
      }
    }
    return { visibleTabs: vis, overflowTabs: rest }
  }, [tabFolders, activeFolderId])

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders])
  const activeFolder = activeFolderId ? folderById.get(activeFolderId) : undefined

  const filter = useMemo(
    () => ({
      links: true as const,
      ...(activeFolderId ? { folderId: activeFolderId } : {}),
    }),
    [activeFolderId],
  )
  const list = useNoteList(filter, false)

  // Search across ALL links regardless of active folder tab (matches Figma `Links · 04 — Search`).
  const allLinksFilter = useMemo(() => ({ links: true as const }), [])
  const searchQuery = useSearch(query, allLinksFilter, 100)
  // Also fallback to local substring matching over loaded items when FTS misses short prefixes (e.g. "no").
  const allList = useNoteList(allLinksFilter, false)
  const searchResults = useMemo(() => {
    if (!query) return [] as NoteSummary[]
    const qLower = query.toLocaleLowerCase()
    const byId = new Map<string, NoteSummary>()
    for (const hit of searchQuery.data ?? []) byId.set(hit.note.id, hit.note)
    for (const item of allList.pickable) {
      if (byId.has(item.id)) continue
      const folderName = item.folderId ? (folderById.get(item.folderId)?.name ?? '') : ''
      if (
        item.title.toLocaleLowerCase().includes(qLower) ||
        item.excerpt.toLocaleLowerCase().includes(qLower) ||
        (item.url ?? '').toLocaleLowerCase().includes(qLower) ||
        folderName.toLocaleLowerCase().includes(qLower)
      ) {
        byId.set(item.id, item)
      }
    }
    return [...byId.values()]
  }, [query, searchQuery.data, allList.pickable, folderById])

  const displayedNotes = query ? searchResults : list.pickable
  const totalLinksCount = counts?.links ?? allList.pickable.length

  const selectFolder = useCallback(
    (folderId: string | undefined) => {
      navigate(folderId ? { kind: 'links', folder: folderId } : { kind: 'links' }, {
        replace: true,
      })
    },
    [navigate],
  )

  const commitReorder = useCallback(
    (sourceId: string, targetId: string | null) => {
      if (sourceId === targetId) return
      const ids = tabFolders.map((f) => f.id)
      const from = ids.indexOf(sourceId)
      if (from < 0) return
      ids.splice(from, 1)
      const to = targetId ? ids.indexOf(targetId) : ids.length
      ids.splice(to < 0 ? ids.length : to, 0, sourceId)
      reorder.mutate(ids)
    },
    [tabFolders, reorder],
  )

  const moveTabBy = useCallback(
    (id: string, delta: -1 | 1) => {
      const ids = tabFolders.map((f) => f.id)
      const idx = ids.indexOf(id)
      const next = idx + delta
      if (idx < 0 || next < 0 || next >= ids.length) return
      const [item] = ids.splice(idx, 1)
      if (!item) return
      ids.splice(next, 0, item)
      reorder.mutate(ids)
    },
    [tabFolders, reorder],
  )

  const onTabDragStart = (e: DragEvent, id: string) => {
    setDragId(id)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', id)
  }

  const onTabDragOver = (e: DragEvent, id: string) => {
    if (!dragId || dragId === id) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDropBeforeId(id)
  }

  const onTabDrop = (e: DragEvent, id: string) => {
    e.preventDefault()
    const source = dragId
    setDragId(null)
    setDropBeforeId(null)
    if (source && source !== id) commitReorder(source, id)
  }

  const onTabDragEnd = () => {
    setDragId(null)
    setDropBeforeId(null)
  }

  const openSearch = () => {
    setSearchOpen(true)
    requestAnimationFrame(() => searchInputRef.current?.focus())
  }

  const closeSearch = () => {
    setQueryText('')
    setSearchOpen(false)
  }

  const highlightRecent = (id: string) => {
    setRecentId(id)
    setTimeout(() => setRecentId((cur) => (cur === id ? null : cur)), 2400)
  }

  const showModuleEmpty = !query && !activeFolderId && !list.pending && totalLinksCount === 0
  const showFolderEmpty =
    !query && Boolean(activeFolderId) && !list.pending && displayedNotes.length === 0
  const showSearchEmpty = Boolean(query) && !searchQuery.isPending && displayedNotes.length === 0

  return (
    <div
      className={cn(
        'mx-auto w-full max-w-[940px] px-6 pt-10 pb-24 sm:px-10',
        !reading && "font-['Geist_Variable',var(--ui-font)] [font-feature-settings:normal]",
      )}
    >
      {/* Module header */}
      <header className="flex items-start justify-between gap-6">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold leading-8 tracking-normal text-foreground">
            {t('links.nav')}
          </h1>
          <p className="text-sm leading-5 text-muted-foreground">{t('links.subtitle')}</p>
        </div>

        <div className="shrink-0">
          {searchOpen ? (
            <label className="flex h-10 w-[280px] max-w-[55vw] items-center gap-2 rounded-sm border border-ring bg-card px-3 text-sm shadow-xs focus-within:ring-2 focus-within:ring-ring/25">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <input
                ref={searchInputRef}
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    closeSearch()
                  }
                }}
                placeholder={t('links.searchPlaceholder')}
                aria-label={t('links.searchPlaceholder')}
                className="min-w-0 flex-1 bg-transparent text-sm leading-5 outline-none placeholder:text-muted-foreground"
              />
              <button
                type="button"
                onClick={closeSearch}
                aria-label={t('links.clearSearch')}
                className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </label>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={openSearch}
                  aria-label={t('links.searchPlaceholder')}
                >
                  <Search className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('links.searchPlaceholder')}</TooltipContent>
            </Tooltip>
          )}
        </div>
      </header>

      {/* Toolbar: Folder nav + Add link */}
      {!showModuleEmpty ? (
        <div className="mt-7 flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5">
            <button
              type="button"
              onClick={() => selectFolder(undefined)}
              className={cn(
                'inline-flex h-8 items-center gap-1 rounded-sm px-3 text-sm font-medium leading-5 transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring',
                !activeFolderId
                  ? 'bg-subtle-hover text-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {t('links.personalTab')}
            </button>

            {visibleTabs.map((f, index) => {
              const active = activeFolderId === f.id
              const isRenaming = renamingId === f.id
              const isDropTarget = dropBeforeId === f.id && dragId !== f.id
              const tabIdx = tabFolders.findIndex((x) => x.id === f.id)
              const canLeft = tabIdx > 0
              const canRight = tabIdx >= 0 && tabIdx < tabFolders.length - 1
              const readOnlyFolder = f.access === 'view'

              if (isRenaming) {
                return (
                  <InlineTabRename
                    key={f.id}
                    initial={f.name}
                    onDone={(nextName) => {
                      setRenamingId(null)
                      if (nextName && nextName !== f.name) {
                        rename.mutate({ id: f.id, name: nextName })
                      }
                    }}
                  />
                )
              }

              return (
                <div key={f.id} className="relative flex items-center">
                  {isDropTarget ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -left-0.5 top-1 h-6 w-0.5 rounded-full bg-brand"
                    />
                  ) : null}
                  <ContextMenu>
                    <ContextMenuTrigger asChild>
                      <button
                        type="button"
                        draggable={!readOnlyFolder}
                        onDragStart={(e) => onTabDragStart(e, f.id)}
                        onDragOver={(e) => onTabDragOver(e, f.id)}
                        onDrop={(e) => onTabDrop(e, f.id)}
                        onDragEnd={onTabDragEnd}
                        onClick={() => selectFolder(f.id)}
                        onDoubleClick={() => {
                          if (!readOnlyFolder) setRenamingId(f.id)
                        }}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'inline-flex h-8 max-w-44 items-center gap-1 rounded-sm px-3 text-sm font-medium leading-5 transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring',
                          active
                            ? 'bg-subtle-hover text-foreground'
                            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                          dragId === f.id &&
                            'border border-border bg-card text-foreground opacity-80 shadow-xs',
                        )}
                      >
                        <span className="truncate">{f.name}</span>
                      </button>
                    </ContextMenuTrigger>
                    <ContextMenuContent className="w-[220px] rounded-lg p-1">
                      {!readOnlyFolder ? (
                        <ContextMenuItem
                          onSelect={() => setTimeout(() => setRenamingId(f.id), 0)}
                          className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
                        >
                          <Pencil className="size-4" />
                          {t('links.renameFolder')}
                        </ContextMenuItem>
                      ) : null}
                      {canShare && !readOnlyFolder ? (
                        <ContextMenuItem
                          onSelect={() => setSharingFolder(f)}
                          className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
                        >
                          <Users className="size-4" />
                          {t('links.shareFolder')}
                        </ContextMenuItem>
                      ) : null}
                      <ContextMenuItem
                        disabled={!canLeft}
                        onSelect={() => moveTabBy(f.id, -1)}
                        className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
                      >
                        <ArrowLeft className="size-4" />
                        {t('links.moveLeft')}
                      </ContextMenuItem>
                      <ContextMenuItem
                        disabled={!canRight || index < 0}
                        onSelect={() => moveTabBy(f.id, 1)}
                        className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
                      >
                        <ArrowRight className="size-4" />
                        {t('links.moveRight')}
                      </ContextMenuItem>
                      {!readOnlyFolder ? (
                        <>
                          <ContextMenuSeparator />
                          <ContextMenuItem
                            destructive
                            onSelect={() => setDeleteTarget(f)}
                            className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
                          >
                            <Trash2 className="size-4" />
                            {t('links.deleteFolder')}
                          </ContextMenuItem>
                        </>
                      ) : null}
                    </ContextMenuContent>
                  </ContextMenu>
                </div>
              )
            })}

            {overflowTabs.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex h-8 items-center gap-1 rounded-sm px-3 text-sm font-medium leading-5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <span>{t('links.moreFolders', { count: overflowTabs.length })}</span>
                    <ChevronDown className="size-4" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-[200px] rounded-lg p-1">
                  {overflowTabs.map((f) => (
                    <DropdownMenuItem
                      key={f.id}
                      onSelect={() => selectFolder(f.id)}
                      className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
                    >
                      <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate">{f.name}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}

            <div className="w-1 shrink-0" />
            <NewFolderPopover
              open={newFolderOpen}
              onOpenChange={setNewFolderOpen}
              onCreate={async (name) => {
                const created = await create.mutateAsync({ name })
                selectFolder(created.id)
                toast(t('links.folderCreated'))
              }}
            >
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t('links.newFolder')}
                className="text-muted-foreground hover:text-foreground"
              >
                <Plus className="size-4" />
              </Button>
            </NewFolderPopover>
          </div>

          <AddLinkPopover
            open={addOpen}
            onOpenChange={setAddOpen}
            defaultFolderId={activeFolderId ?? null}
            folders={folders}
            onAdded={(noteId, folderId) => {
              if (activeFolderId && folderId !== activeFolderId) {
                selectFolder(folderId ?? undefined)
              }
              highlightRecent(noteId)
            }}
          >
            <Button size="sm" className="h-8 gap-1.5 rounded-sm px-3 text-[13px] font-medium">
              <Plus className="size-4" />
              {t('links.addLink')}
            </Button>
          </AddLinkPopover>
        </div>
      ) : null}

      {/* Content area */}
      <div className="mt-6">
        {showModuleEmpty ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Link2 className="size-4" />
            </div>
            <h2 className="mt-4 text-base font-semibold leading-6 text-foreground">
              {t('links.emptyTitle')}
            </h2>
            <p className="mt-1 max-w-[372px] text-sm leading-5 text-muted-foreground">
              {t('links.emptyDescription')}
            </p>
            <div className="mt-4 flex items-center gap-2">
              <NewFolderPopover
                open={newFolderOpen}
                onOpenChange={setNewFolderOpen}
                onCreate={async (name) => {
                  const created = await create.mutateAsync({ name })
                  selectFolder(created.id)
                  toast(t('links.folderCreated'))
                }}
              >
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 rounded-sm px-3 text-[13px] font-medium"
                >
                  <FolderPlus className="size-4" />
                  {t('links.newFolder')}
                </Button>
              </NewFolderPopover>
              <AddLinkPopover
                open={addOpen}
                onOpenChange={setAddOpen}
                defaultFolderId={null}
                folders={folders}
                onAdded={(noteId) => highlightRecent(noteId)}
              >
                <Button size="sm" className="h-8 gap-1.5 rounded-sm px-3 text-[13px] font-medium">
                  <Plus className="size-4" />
                  {t('links.addLink')}
                </Button>
              </AddLinkPopover>
            </div>
          </div>
        ) : showFolderEmpty ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <FolderLucide className="size-4" />
            </div>
            <h2 className="mt-4 text-base font-semibold leading-6 text-foreground">
              {t('links.emptyFolderTitle')}
            </h2>
            <p className="mt-1 max-w-[372px] text-sm leading-5 text-muted-foreground">
              {t('links.emptyFolderDescription', { folder: activeFolder?.name ?? '' })}
            </p>
            <div className="mt-4">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setAddOpen(true)}
                className="h-8 gap-1.5 rounded-sm px-3 text-[13px] font-medium"
              >
                <Plus className="size-4" />
                {t('links.addLink')}
              </Button>
            </div>
          </div>
        ) : showSearchEmpty ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Search className="size-4" />
            </div>
            <h2 className="mt-4 text-base font-semibold leading-6 text-foreground">
              {t('links.noResultsTitle')}
            </h2>
            <p className="mt-1 max-w-[372px] text-sm leading-5 text-muted-foreground">
              {t('links.noResultsDescription', { query })}
            </p>
            <div className="mt-4">
              <Button
                variant="outline"
                size="sm"
                onClick={closeSearch}
                className="h-8 gap-1.5 rounded-sm px-3 text-[13px] font-medium"
              >
                <X className="size-4" />
                {t('links.clearSearch')}
              </Button>
            </div>
          </div>
        ) : (
          <>
            {query ? (
              <p className="mb-2 px-2.5 text-xs font-medium leading-4 text-muted-foreground">
                {t('links.searchCount', { count: displayedNotes.length })}
              </p>
            ) : null}
            <ul className="flex flex-col gap-0.5">
              {displayedNotes.map((note) => (
                <BookmarkRow
                  key={note.id}
                  note={note}
                  folderName={note.folderId ? folderById.get(note.folderId)?.name : undefined}
                  folders={folders}
                  highlighted={note.id === recentId}
                />
              ))}
            </ul>
            {!query ? <div ref={list.sentinel} aria-hidden className="h-px" /> : null}
          </>
        )}
      </div>

      {/* Delete folder confirm dialog */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={t('links.deleteFolderTitle', { name: deleteTarget?.name ?? '' })}
        description={
          (linkCountByFolder.get(deleteTarget?.id ?? '') ?? 0) > 0
            ? t('links.deleteFolderBody', {
                count: linkCountByFolder.get(deleteTarget?.id ?? '') ?? 0,
              })
            : t('links.deleteFolderEmptyBody')
        }
        confirmLabel={t('links.deleteFolder')}
        cancelLabel={t('common.cancel')}
        destructive
        focusConfirm
        onConfirm={async () => {
          const target = deleteTarget
          if (!target) return
          setDeleteTarget(null)
          try {
            await removeLinks.mutateAsync(target.id)
            if (activeFolderId === target.id) selectFolder(undefined)
          } catch (err) {
            toast.error(errorMessage(err))
          }
        }}
      />

      <FolderShareDialog
        folder={sharingFolder}
        onOpenChange={(open) => !open && setSharingFolder(null)}
      />
    </div>
  )
}

function InlineTabRename({
  initial,
  onDone,
}: {
  initial: string
  onDone: (next: string | null) => void
}) {
  const [val, setVal] = useState(initial)
  const settled = useRef(false)
  const finish = (name: string | null) => {
    if (settled.current) return
    settled.current = true
    onDone(name?.trim() || null)
  }
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: explicit inline rename action
      autoFocus
      value={val}
      onChange={(e) => setVal(e.target.value)}
      onBlur={() => finish(val)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(val)
        if (e.key === 'Escape') finish(null)
      }}
      style={{ width: `${Math.max(val.length, 4) + 3}ch` }}
      className="h-8 min-w-16 max-w-44 rounded-sm border border-ring bg-card px-2.5 text-sm font-medium leading-5 text-foreground outline-none"
    />
  )
}

function NewFolderPopover({
  open,
  onOpenChange,
  onCreate,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreate: (name: string) => Promise<void>
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setName('')
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [open])

  const submit = async () => {
    const clean = name.trim()
    if (!clean || busy) return
    setBusy(true)
    try {
      await onCreate(clean)
      onOpenChange(false)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-[280px] rounded-lg p-4 shadow-float">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <h3 className="text-base font-semibold leading-6 text-foreground">
            {t('links.newFolder')}
          </h3>
          <input
            ref={inputRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('links.folderNamePlaceholder')}
            aria-label={t('links.folderNamePlaceholder')}
            className="h-10 w-full rounded-sm border border-input bg-card px-3 text-sm leading-5 outline-none focus:border-ring focus:ring-2 focus:ring-ring/25"
          />
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
              disabled={busy}
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" loading={busy} disabled={!name.trim()}>
              {t('links.createFolder')}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}

function AddLinkPopover({
  open,
  onOpenChange,
  defaultFolderId,
  folders,
  onAdded,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultFolderId: string | null
  folders: Folder[]
  onAdded: (noteId: string, folderId: string | null) => void
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const { driver, repo, links } = useDb()
  const invalidate = useInvalidateNotes()
  const [urlInput, setUrlInput] = useState('')
  const [titleInput, setTitleInput] = useState('')
  const [titleTouched, setTitleTouched] = useState(false)
  const [folderId, setFolderId] = useState<string>(defaultFolderId ?? '')
  const [descInput, setDescInput] = useState('')
  const [fetchState, setFetchState] = useState<
    { kind: 'idle' } | { kind: 'fetching' } | { kind: 'done'; url: string; title: string }
  >({ kind: 'idle' })
  const [busy, setBusy] = useState(false)
  const urlRef = useRef<HTMLInputElement>(null)

  const writableFolders = useMemo(
    () => folderTree(folders.filter((f) => f.access !== 'view')),
    [folders],
  )

  useEffect(() => {
    if (!open) return
    setUrlInput('')
    setTitleInput('')
    setTitleTouched(false)
    setFolderId(defaultFolderId ?? '')
    setDescInput('')
    setFetchState({ kind: 'idle' })
    requestAnimationFrame(() => urlRef.current?.focus())
  }, [open, defaultFolderId])

  // Debounced live metadata fetch when a valid URL is entered.
  useEffect(() => {
    if (!open) return
    const valid = coerceUrl(urlInput)
    if (!valid) {
      setFetchState({ kind: 'idle' })
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      setFetchState({ kind: 'fetching' })
      void links
        .get(valid, linkFetcher())
        .then((preview) => {
          if (cancelled) return
          const fetchedTitle = preview?.title?.trim() || linkHost(valid) || valid
          setFetchState({ kind: 'done', url: valid, title: fetchedTitle })
          if (!titleTouched && preview?.title?.trim()) {
            setTitleInput(preview.title.trim())
          }
        })
        .catch(() => {
          if (!cancelled) setFetchState({ kind: 'idle' })
        })
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [open, urlInput, links, titleTouched])

  const submit = async () => {
    const valid = coerceUrl(urlInput)
    if (!valid) {
      toast.error(t('links.invalid'))
      return
    }
    if (busy) return
    setBusy(true)
    try {
      const existing = await findLinkNote(driver, valid)
      if (existing) {
        onOpenChange(false)
        onAdded(existing.id, existing.folderId)
        const existingFolder = existing.folderId
          ? folders.find((f) => f.id === existing.folderId)?.name
          : undefined
        toast(t('links.already', { path: existingFolder ?? t('common.noFolder') }))
        return
      }
      const targetFolder = folderId || null
      const md = linkMarkdown(
        {
          url: cleanUrl(valid),
          title: titleInput.trim() || linkHost(valid) || valid,
          description: descInput.trim() || undefined,
        },
        { pageText: t('links.pageText') },
      )
      const created = await repo.createNote({ content: md, folderId: targetFolder })
      await invalidate()
      onOpenChange(false)
      onAdded(created.id, targetFolder)
      const folderLabel = targetFolder
        ? (folders.find((f) => f.id === targetFolder)?.name ?? t('links.personalTab'))
        : t('links.personalTab')
      toast(t('links.linkAddedTo', { folder: folderLabel }), {
        action: {
          label: t('common.undo'),
          onClick: () => void repo.deleteNote(created.id).then(invalidate),
        },
      })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="end" className="w-[340px] rounded-lg p-0 shadow-float">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="px-4 pt-4">
            <h3 className="text-base font-semibold leading-6 text-foreground">
              {t('links.addLink')}
            </h3>
          </div>

          <div className="flex flex-col gap-3 px-4 pt-3 pb-4">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="add-link-url"
                className="text-xs font-medium leading-4 text-muted-foreground"
              >
                {t('links.urlLabel')}
              </label>
              <div className="flex h-10 items-center gap-2 rounded-sm border border-input bg-card px-3 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/25">
                <Link2 className="size-4 shrink-0 text-muted-foreground" />
                <input
                  id="add-link-url"
                  ref={urlRef}
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder={t('links.urlPlaceholder')}
                  inputMode="url"
                  className="min-w-0 flex-1 bg-transparent text-sm leading-5 outline-none placeholder:text-muted-foreground"
                />
              </div>
            </div>

            {fetchState.kind === 'fetching' ? (
              <div className="flex h-9 items-center gap-2 rounded-sm bg-muted px-2.5 text-[13px] leading-5 text-muted-foreground">
                <Loader2 className="size-4 shrink-0 animate-spin" />
                <span className="truncate">{t('links.fetchingMeta')}</span>
              </div>
            ) : fetchState.kind === 'done' ? (
              <div className="flex h-9 items-center gap-2 rounded-sm bg-muted px-2.5 text-[13px] leading-5 text-foreground">
                <BookmarkFavicon url={fetchState.url} className="size-4" />
                <span className="min-w-0 flex-1 truncate">{fetchState.title}</span>
                <Check className="size-4 shrink-0 text-success" />
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="add-link-title"
                className="text-xs font-medium leading-4 text-muted-foreground"
              >
                {t('links.titleLabel')}
              </label>
              <input
                id="add-link-title"
                value={titleInput}
                onChange={(e) => {
                  setTitleTouched(true)
                  setTitleInput(e.target.value)
                }}
                placeholder={t('links.titlePlaceholder')}
                className="h-10 w-full rounded-sm border border-input bg-card px-3 text-sm leading-5 outline-none placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/25"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="add-link-folder"
                className="text-xs font-medium leading-4 text-muted-foreground"
              >
                {t('links.folderLabel')}
              </label>
              <select
                id="add-link-folder"
                value={folderId}
                onChange={(e) => setFolderId(e.target.value)}
                className="h-10 w-full rounded-sm border border-input bg-card px-3 text-sm leading-5 outline-none focus:border-ring focus:ring-2 focus:ring-ring/25"
              >
                <option value="">{t('links.personalTab')}</option>
                {writableFolders.map(({ folder: f, depth }) => (
                  <option key={f.id} value={f.id}>
                    {'  '.repeat(depth)}
                    {f.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="add-link-desc"
                className="text-xs font-medium leading-4 text-muted-foreground"
              >
                {t('links.descriptionLabel')}
              </label>
              <input
                id="add-link-desc"
                value={descInput}
                onChange={(e) => setDescInput(e.target.value)}
                placeholder={t('links.descriptionPlaceholder')}
                className="h-10 w-full rounded-sm border border-input bg-card px-3 text-sm leading-5 outline-none placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/25"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 border-t px-3 py-3 pl-4">
            <span className="flex-1 text-xs font-medium leading-4 text-muted-foreground">
              {t('links.enterToSave')}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
              disabled={busy}
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" loading={busy} disabled={!coerceUrl(urlInput)}>
              {t('links.addLink')}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}

function BookmarkRow({
  note,
  folderName,
  folders,
  highlighted,
}: {
  note: NoteSummary
  folderName: string | undefined
  folders: Folder[]
  highlighted: boolean
}) {
  const { t } = useTranslation()
  const navigate = useUi((s) => s.navigate)
  const deleteWithUndo = useDeleteWithUndo()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const url = note.url ?? ''
  const domain = linkHost(url) || url

  const copyUrl = async (e?: React.MouseEvent) => {
    e?.stopPropagation()
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      toast(t('links.linkCopied'))
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard denied.
    }
  }

  return (
    <li>
      <ContextMenu>
        <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
          <ContextMenuTrigger asChild>
            <div
              className={cn(
                'group flex w-full items-start gap-2 rounded-sm py-2 pr-2 pl-2.5 transition-colors hover:bg-accent active:bg-subtle-hover has-[:focus-visible]:bg-accent has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-ring',
                (settingsOpen || highlighted) && 'bg-accent',
                highlighted && 'ring-1 ring-ring',
              )}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey) {
                      e.preventDefault()
                      if (url) void platform.openExternal(url)
                    }
                  }}
                  onDoubleClick={() => {
                    if (url) void platform.openExternal(url)
                  }}
                  className="flex min-w-0 flex-1 cursor-pointer items-start gap-6 text-left outline-none"
                >
                  {/* Identity */}
                  <span className="flex min-w-0 flex-1 items-start gap-2.5">
                    <span className="flex h-6 w-4 shrink-0 items-center justify-center">
                      <BookmarkFavicon url={url} className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1 py-0.5">
                      <span className="block truncate text-sm font-normal leading-5 text-foreground">
                        {note.title || domain}
                      </span>
                      {note.excerpt ? (
                        <span className="block truncate text-[13px] leading-5 text-muted-foreground">
                          {note.excerpt}
                        </span>
                      ) : null}
                    </span>
                  </span>

                  {/* Meta details */}
                  <span className="hidden shrink-0 items-center gap-4 py-0.5 text-[13px] leading-5 text-muted-foreground sm:flex">
                    <span className="w-[152px] truncate" title={url}>
                      {domain}
                    </span>
                    <span className="hidden w-[168px] items-center gap-1.5 md:flex">
                      <FolderIcon className="size-3.5 shrink-0" />
                      <span className="truncate">{folderName ?? t('links.personalTab')}</span>
                    </span>
                  </span>
                </button>
              </PopoverTrigger>

              {/* Reserved 24x24 copy slot — nothing shifts on hover */}
              <div className="flex size-6 shrink-0 items-center justify-center self-start">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={(e) => void copyUrl(e)}
                      aria-label={t('links.copyLink')}
                      className={cn(
                        'flex size-6 items-center justify-center rounded-xs text-muted-foreground transition-opacity hover:bg-subtle-hover hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-100',
                        copied
                          ? 'opacity-100 text-foreground'
                          : 'opacity-0 group-hover:opacity-100',
                      )}
                    >
                      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{t('links.copyLink')}</TooltipContent>
                </Tooltip>
              </div>
            </div>
          </ContextMenuTrigger>

          <BookmarkSettingsPopover
            note={note}
            folders={folders}
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            onCopy={() => void copyUrl()}
          />
        </Popover>

        <ContextMenuContent className="w-[200px] rounded-lg p-1">
          <ContextMenuItem
            onSelect={() => {
              if (url) void platform.openExternal(url)
            }}
            className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
          >
            <ArrowUpRight className="size-4" />
            {t('links.openWebsite')}
          </ContextMenuItem>
          <ContextMenuItem
            onSelect={() => void copyUrl()}
            className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
          >
            <Copy className="size-4" />
            {t('links.copyLink')}
          </ContextMenuItem>
          <ContextMenuItem
            onSelect={() => navigate({ kind: 'note', id: note.id })}
            className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
          >
            <FileText className="size-4" />
            {t('links.openAsNote')}
          </ContextMenuItem>
          {!note.readOnly ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                destructive
                onSelect={() => void deleteWithUndo(note.id)}
                className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
              >
                <Trash2 className="size-4" />
                {t('common.delete')}
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuContent>
      </ContextMenu>
    </li>
  )
}

function BookmarkSettingsPopover({
  note,
  folders,
  open,
  onClose,
  onCopy,
}: {
  note: NoteSummary
  folders: Folder[]
  open: boolean
  onClose: () => void
  onCopy: () => void
}) {
  const { t } = useTranslation()
  const { driver, repo } = useDb()
  const invalidate = useInvalidateNotes()
  const deleteWithUndo = useDeleteWithUndo()

  const [title, setTitle] = useState(note.title)
  const [url, setUrl] = useState(note.url ?? '')
  const [folderId, setFolderId] = useState<string>(note.folderId ?? '')
  const [description, setDescription] = useState(note.excerpt)
  const loadedContentRef = useRef<string | null>(null)
  const dirtyRef = useRef(false)

  const writableFolders = useMemo(
    () => folderTree(folders.filter((f) => f.access !== 'view')),
    [folders],
  )

  useEffect(() => {
    if (!open) return
    setTitle(note.title)
    setUrl(note.url ?? '')
    setFolderId(note.folderId ?? '')
    setDescription(note.excerpt)
    dirtyRef.current = false
    let cancelled = false
    void repo.getNote(note.id).then((full) => {
      if (cancelled || !full) return
      loadedContentRef.current = full.content
      setDescription(linkDescriptionOf(full.content))
    })
    return () => {
      cancelled = true
    }
  }, [open, note.id, note.title, note.url, note.folderId, note.excerpt, repo])

  const persist = useCallback(async () => {
    if (note.readOnly || !dirtyRef.current) return
    const valid = coerceUrl(url)
    if (!valid) return
    dirtyRef.current = false
    try {
      const full = await repo.getNote(note.id)
      const base = full?.content ?? loadedContentRef.current ?? ''
      const nextMd = updateLinkMarkdown(base, {
        title: title.trim() || linkHost(valid) || valid,
        url: valid,
        description,
      })
      if (nextMd !== base) {
        await repo.updateContent(note.id, nextMd, { base })
      }
      const nextFolder = folderId || null
      if (nextFolder !== note.folderId) {
        await repo.moveNote(note.id, nextFolder)
        if (nextFolder) {
          const kv = kvStore(driver)
          const lessons = addLesson(parseLessons(await kv.get(LESSONS_KEY)), {
            host: linkHost(valid),
            title: title.trim(),
            folderId: nextFolder,
            at: Date.now(),
          })
          await kv.set(LESSONS_KEY, JSON.stringify(lessons))
        }
      }
      await invalidate()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }, [
    note.id,
    note.folderId,
    note.readOnly,
    url,
    title,
    description,
    folderId,
    repo,
    driver,
    invalidate,
  ])

  const domain = linkHost(url) || url

  return (
    <PopoverContent
      align="start"
      sideOffset={4}
      onInteractOutside={() => void persist()}
      onEscapeKeyDown={() => void persist()}
      className="w-[320px] rounded-lg p-0 shadow-float"
    >
      {/* Header */}
      <div className="flex items-center gap-3 px-4 pt-4 pb-1">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-muted">
          <BookmarkFavicon url={url} className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold leading-5 text-foreground">
            {title || domain}
          </p>
          <p className="truncate text-xs leading-5 text-muted-foreground">{domain}</p>
        </div>
      </div>

      {/* Fields */}
      <div className="flex flex-col gap-3 px-4 pt-3 pb-4">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`bm-title-${note.id}`}
            className="text-xs font-medium leading-4 text-muted-foreground"
          >
            {t('links.titleLabel')}
          </label>
          <input
            id={`bm-title-${note.id}`}
            value={title}
            disabled={note.readOnly}
            onChange={(e) => {
              dirtyRef.current = true
              setTitle(e.target.value)
            }}
            onBlur={() => void persist()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                void persist()
                onClose()
              }
            }}
            className="h-10 w-full rounded-sm border border-input bg-card px-3 text-sm leading-5 outline-none focus:border-ring focus:ring-2 focus:ring-ring/25 disabled:opacity-60"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`bm-url-${note.id}`}
            className="text-xs font-medium leading-4 text-muted-foreground"
          >
            {t('links.urlLabel')}
          </label>
          <div className="flex h-10 items-center gap-2 rounded-sm border border-input bg-card px-3 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/25">
            <Link2 className="size-4 shrink-0 text-muted-foreground" />
            <input
              id={`bm-url-${note.id}`}
              value={url}
              disabled={note.readOnly}
              onChange={(e) => {
                dirtyRef.current = true
                setUrl(e.target.value)
              }}
              onBlur={() => void persist()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  void persist()
                  onClose()
                }
              }}
              className="min-w-0 flex-1 bg-transparent text-sm leading-5 outline-none disabled:opacity-60"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`bm-folder-${note.id}`}
            className="text-xs font-medium leading-4 text-muted-foreground"
          >
            {t('links.folderLabel')}
          </label>
          <select
            id={`bm-folder-${note.id}`}
            value={folderId}
            disabled={note.readOnly}
            onChange={(e) => {
              dirtyRef.current = true
              setFolderId(e.target.value)
            }}
            onBlur={() => void persist()}
            className="h-10 w-full rounded-sm border border-input bg-card px-3 text-sm leading-5 outline-none focus:border-ring focus:ring-2 focus:ring-ring/25 disabled:opacity-60"
          >
            <option value="">{t('links.personalTab')}</option>
            {writableFolders.map(({ folder: f, depth }) => (
              <option key={f.id} value={f.id}>
                {'  '.repeat(depth)}
                {f.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`bm-desc-${note.id}`}
            className="text-xs font-medium leading-4 text-muted-foreground"
          >
            {t('links.descriptionLabel')}
          </label>
          <textarea
            id={`bm-desc-${note.id}`}
            value={description}
            disabled={note.readOnly}
            onChange={(e) => {
              dirtyRef.current = true
              setDescription(e.target.value)
            }}
            onBlur={() => void persist()}
            placeholder={t('links.descriptionEditPlaceholder')}
            rows={2}
            className="min-h-16 w-full resize-none rounded-sm border border-input bg-card px-3 py-2.5 text-sm leading-5 outline-none placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/25 disabled:opacity-60"
          />
        </div>
      </div>

      {/* Footer */}
      <div className="flex items-center gap-2 border-t p-3">
        {!note.readOnly ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              onClose()
              void deleteWithUndo(note.id)
            }}
            className="h-8 gap-1.5 rounded-sm px-3 text-[13px] font-medium text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="size-4" />
            {t('common.delete')}
          </Button>
        ) : null}
        <div className="flex-1" />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onCopy}
              aria-label={t('links.copyLink')}
            >
              <Copy className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('links.copyLink')}</TooltipContent>
        </Tooltip>
        <Button
          type="button"
          size="sm"
          onClick={async () => {
            await persist()
            const target = coerceUrl(url) ?? note.url
            if (target) void platform.openExternal(target)
            onClose()
          }}
          className="h-8 gap-1.5 rounded-sm px-3 text-[13px] font-medium"
        >
          {t('links.openWebsite')}
          <ArrowUpRight className="size-4" />
        </Button>
      </div>
    </PopoverContent>
  )
}
