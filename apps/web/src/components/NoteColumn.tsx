import { type NoteFilter, type NoteSummary, subtreeCounts } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, chipVariants, cn, Tooltip, TooltipContent, TooltipTrigger } from '@fixnote/ui'
import { useQueryClient } from '@tanstack/react-query'
import { Blocks, Inbox, Plus, Upload, X } from 'lucide-react'
import { type RefObject, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { clampListWidth, LIST_WIDTH, type ListRoute, useUi } from '../app/store'
import { track } from '../lib/analytics'
import { useDb } from '../lib/db'
import { errorMessage } from '../lib/errors'
import { listFilter } from '../lib/layout'
import { useNoteList } from '../lib/note-list'
import {
  prefetchNote,
  useCounts,
  useCreateNote,
  useFolders,
  useInvalidateNotes,
  usePendingSkillProposalCount,
  useSearch,
  useSearchSession,
} from '../lib/queries'
import { notifyResizeSettled } from '../lib/resize'
import { useScrollFadeTop } from '../lib/scroll'
import { startOfDay } from '../lib/time'
import { FolderKindChips } from './FolderKindChips'
import { NewLinkDialog, usePasteUrlToSave } from './NewLinkDialog'
import { NoteSnippet } from './NoteCard'
import { useGroupLabel, ViewMenu } from './NoteGrid'
import { SectionOwnershipChips } from './SectionOwnershipChips'
import { SelectionBar } from './SelectionBar'
import { CalendarDays, FolderIcon, House, Link2, PinIcon, Search, SquarePen } from './SidebarIcons'
import { NewSkillDialog, SkillOutboxDialog, tryImportSkillFile } from './SkillDialogs'
import { SlidingIndicator } from './SlidingIndicator'
import { Snippet } from './Spotlight'
import { VirtualList } from './VirtualList'

/**
 * The middle column of the notes layout: the notes of the list picked in the sidebar (Home,
 * Today, a folder) as compact cards, with the same order, infinite scroll and picking as the
 * other lists (`useNoteList`, `useNotePress`, `SelectionBar`), and a search among them. On a
 * phone it is the whole screen, and a note opens over it (Back returns).
 */
export function NoteColumn({
  list,
  activeId,
  wide = false,
  onFirst,
}: {
  list: ListRoute
  /** The note open beside the list. */
  activeId?: string | undefined
  /** Told the list's first note (pinned ones first), or null when it has none. */
  onFirst?: (id: string | null) => void
  /** The whole width (a phone): no resize handle. */
  wide?: boolean
}) {
  const { t } = useTranslation()
  const { repo, attachments } = useDb()
  const invalidate = useInvalidateNotes()
  const navigate = useUi((s) => s.navigate)
  const width = useUi((s) => s.listWidth)
  const reading = useUi((s) => s.fontMode === 'reading')
  const columnRef = useRef<HTMLElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const listBoxRef = useRef<HTMLDivElement>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [newLinkOpen, setNewLinkOpen] = useState(false)
  const [newSkillOpen, setNewSkillOpen] = useState(false)
  const [outboxOpen, setOutboxOpen] = useState(false)
  const folders = useFolders().data
  const counts = useCounts().data
  const pendingProposals = usePendingSkillProposalCount().data ?? 0
  const createNote = useCreateNote()
  const [q, setQ] = useState('')
  const query = useDeferredValue(q).trim()
  useScrollFadeTop(scrollRef, query)
  // Today starts when the list is opened; it does not shrink at midnight while on screen.
  const midnight = useMemo(() => startOfDay(), [])
  const filter = useMemo(() => listFilter(list, midnight), [list, midnight])

  const folder = list.kind === 'folder' ? folders?.find((f) => f.id === list.id) : undefined
  usePasteUrlToSave(
    list.kind === 'links' || (list.kind === 'folder' && folder?.access !== 'view'),
    list.kind === 'folder' ? list.id : null,
  )
  const title =
    list.kind === 'folder'
      ? (folder?.name ?? '')
      : list.kind === 'today'
        ? t('sidebar.daily')
        : list.kind === 'links'
          ? t('links.nav')
          : list.kind === 'skills'
            ? t('skills.nav')
            : t('nav.home')
  const Icon =
    list.kind === 'folder'
      ? FolderIcon
      : list.kind === 'today'
        ? CalendarDays
        : list.kind === 'links'
          ? Link2
          : list.kind === 'skills'
            ? Blocks
            : House
  const count =
    list.kind === 'folder'
      ? folder && folders
        ? subtreeCounts(folders).get(folder.id)
        : undefined
      : list.kind === 'home'
        ? list.filter === 'inbox'
          ? counts?.inbox
          : counts?.all
        : list.kind === 'links'
          ? counts?.links
          : list.kind === 'skills'
            ? counts?.skills
            : undefined
  // View only: nothing is added to someone else's folder from here.
  const canAdd = folder?.access !== 'view' && list.kind !== 'links' && list.kind !== 'skills'
  const newNote = () =>
    createNote.mutate(
      { content: '', folderId: list.kind === 'folder' ? list.id : null },
      { onSuccess: (n) => navigate({ kind: 'note', id: n.id }) },
    )
  const onImportSkill = async (file: File | undefined) => {
    if (!file) return
    try {
      const created = await tryImportSkillFile(file, repo, attachments, null)
      if (!created) return
      await invalidate()
      toast(t('skills.imported', { name: created.title }))
      navigate({ kind: 'note', id: created.id })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  return (
    <section
      ref={columnRef}
      aria-label={title}
      className={cn(
        'relative flex h-full min-h-0 flex-col bg-background [contain:layout_style]',
        !reading && "font-['Geist_Variable',var(--ui-font)] [font-feature-settings:normal]",
        wide ? 'min-w-0 flex-1' : 'shrink-0',
      )}
      style={wide ? undefined : { width }}
    >
      <header className="shrink-0">
        <div className="flex h-14 items-center gap-2 py-3 pr-2 pl-3">
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
            <h1 className="truncate text-base font-semibold leading-6 tracking-normal text-foreground">
              {title}
            </h1>
            {count !== undefined ? (
              <span className="shrink-0 text-base font-normal leading-6 text-muted-foreground tabular-nums">
                {count}
              </span>
            ) : null}
          </div>
          <span className="ml-auto flex shrink-0 items-center gap-0.5">
            <ViewMenu sortOnly />
            {list.kind === 'links' ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setNewLinkOpen(true)}
                    aria-label={t('links.newLink')}
                  >
                    <Plus />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t('links.newLink')}</TooltipContent>
              </Tooltip>
            ) : null}
            {list.kind === 'skills' ? (
              <>
                {pendingProposals > 0 ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="relative text-brand"
                        onClick={() => setOutboxOpen(true)}
                        aria-label={t('skills.outbox')}
                      >
                        <Inbox />
                        <span className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-brand px-0.5 text-[9px] font-semibold leading-none text-brand-foreground tabular-nums">
                          {pendingProposals}
                        </span>
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t('skills.outbox')}</TooltipContent>
                  </Tooltip>
                ) : null}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => importInputRef.current?.click()}
                      aria-label={t('skills.import')}
                    >
                      <Upload />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('skills.import')}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setNewSkillOpen(true)}
                      aria-label={t('skills.newSkill')}
                    >
                      <Plus />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('skills.newSkill')}</TooltipContent>
                </Tooltip>
              </>
            ) : null}
            {canAdd ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={newNote}
                    loading={createNote.isPending}
                    aria-label={t('sidebar.newNote')}
                  >
                    <SquarePen />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t('sidebar.newNote')}</TooltipContent>
              </Tooltip>
            ) : null}
          </span>
        </div>
        <div className="space-y-2 px-3">
          <label className="flex h-10 items-center gap-2 rounded-sm border border-input bg-card px-3 text-[13px] leading-5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && q) {
                  e.stopPropagation()
                  setQ('')
                }
              }}
              placeholder={t('layout.search')}
              aria-label={t('layout.search')}
              className="min-w-0 flex-1 bg-transparent text-[13px] leading-5 outline-none placeholder:text-muted-foreground pointer-coarse:text-base"
            />
            {q ? (
              <button
                type="button"
                onClick={() => setQ('')}
                aria-label={t('layout.clearSearch')}
                className="-mr-1 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </label>
          {list.kind === 'folder' ? (
            <FolderKindChips folderId={list.id} active={list.kindFilter ?? 'notes'} />
          ) : null}
          {list.kind === 'links' ? (
            <SectionOwnershipChips
              section="links"
              folderId={list.folder}
              active={list.ownership ?? 'personal'}
            />
          ) : null}
          {list.kind === 'skills' ? (
            <SectionOwnershipChips section="skills" active={list.ownership ?? 'personal'} />
          ) : null}
          {list.kind === 'home' ? (
            <div className="flex gap-1">
              {(['all', 'inbox'] as const).map((s) => {
                const on = (list.filter === 'inbox') === (s === 'inbox')
                return (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      navigate(
                        s === 'inbox' ? { kind: 'home', filter: 'inbox' } : { kind: 'home' },
                        {
                          replace: true,
                        },
                      )
                    }
                    className={chipVariants({ selected: on })}
                  >
                    {t(`home.filters.${s}`)}
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
      </header>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-1.5 pt-0 pb-24">
        <div ref={listBoxRef} className="relative">
          <SlidingIndicator
            container={listBoxRef}
            activeKey={activeId ?? false}
            observeMutations
            className="rounded-lg bg-accent"
          />
          {query ? (
            <SearchResults
              query={query}
              filter={filter}
              inFolder={folderId(list)}
              activeId={activeId}
            />
          ) : (
            <Notes
              filter={filter}
              pinnedFirst={list.kind !== 'today'}
              inFolder={folderId(list)}
              activeId={activeId}
              onFirst={onFirst}
              empty={
                list.kind === 'folder'
                  ? t('list.emptyFolder')
                  : list.kind === 'links'
                    ? t('links.empty')
                    : list.kind === 'skills'
                      ? t('skills.empty')
                      : list.kind === 'today'
                        ? t('layout.emptyToday')
                        : list.filter === 'inbox'
                          ? t('home.emptyFiltered')
                          : t('home.empty.title')
              }
            />
          )}
        </div>
      </div>
      <input
        ref={importInputRef}
        type="file"
        accept=".md,.zip"
        className="hidden"
        onChange={(e) => {
          void onImportSkill(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <NewLinkDialog open={newLinkOpen} onClose={() => setNewLinkOpen(false)} />
      <NewSkillDialog open={newSkillOpen} onClose={() => setNewSkillOpen(false)} />
      <SkillOutboxDialog open={outboxOpen} onClose={() => setOutboxOpen(false)} />
      {wide ? null : <Resizer target={columnRef} />}
    </section>
  )
}

const folderId = (list: ListRoute) => (list.kind === 'folder' ? list.id : undefined)

type ColumnRow = { key: string; title: string; pinned?: boolean } | NoteSummary
const columnRowKey = (row: ColumnRow) => ('id' in row ? row.id : `header:${row.key}`)
const columnRowEstimate = (row: ColumnRow) => ('id' in row ? 68 : 32)
const searchHitKey = (hit: { note: NoteSummary }) => hit.note.id
const searchHitEstimate = () => 68

function Notes({
  filter,
  pinnedFirst,
  inFolder,
  activeId,
  empty,
  onFirst,
}: {
  filter: NoteFilter
  pinnedFirst: boolean
  inFolder: string | undefined
  activeId: string | undefined
  empty: string
  onFirst: ((id: string | null) => void) | undefined
}) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const { repo } = useDb()
  const label = useGroupLabel()
  const list = useNoteList(filter, pinnedFirst)
  const first = list.pending || list.placeholder ? undefined : (list.pickable[0]?.id ?? null)
  useEffect(() => {
    if (first !== undefined) onFirst?.(first)
  }, [first, onFirst])

  // Speculatively warm the neighbors around the active note so rapid clicking or arrow-key
  // stepping hits TanStack Query cache on frame 0 without waiting on SQLite.
  useEffect(() => {
    if (list.pending || list.placeholder || !list.pickable.length) return
    const idx = activeId ? list.pickable.findIndex((n) => n.id === activeId) : 0
    const neighbors = [
      list.pickable[idx >= 0 ? idx : 0],
      idx > 0 ? list.pickable[idx - 1] : undefined,
      idx >= 0 ? list.pickable[idx + 1] : list.pickable[1],
    ]
    for (const item of neighbors) {
      if (item) prefetchNote(qc, repo, item.id)
    }
  }, [activeId, list.pending, list.placeholder, list.pickable, qc, repo])

  const rows = useMemo(() => {
    const out: ColumnRow[] = []
    if (list.pinned.length)
      out.push({ key: 'pinned', title: t('pin.section'), pinned: true }, ...list.pinned)
    for (const section of list.groups) {
      if (section.group) out.push({ key: section.key, title: label(section.group) })
      out.push(...section.notes)
    }
    return out
  }, [list.pinned, list.groups, t, label])

  if (list.pending) return <Hint>{t('common.loading')}</Hint>
  if (list.empty) return <Hint>{empty}</Hint>
  const startsWithNote = Boolean(rows[0] && 'id' in rows[0])
  return (
    <>
      <VirtualList
        items={rows}
        itemKey={columnRowKey}
        estimate={columnRowEstimate}
        className={cn('relative z-[1]', startsWithNote && 'pt-3')}
        render={(row) =>
          'id' in row ? (
            <div className="pb-0.5">
              <NoteSnippet note={row} inFolder={inFolder} active={row.id === activeId} />
            </div>
          ) : (
            <h2 className="flex h-9 items-center gap-1.5 px-4 pt-3 pb-2 text-xs font-medium leading-4 text-muted-foreground">
              {row.pinned ? <PinIcon className="size-3 shrink-0" /> : null}
              {row.title}
            </h2>
          )
        }
      />
      <div ref={list.sentinel} aria-hidden className="h-px" />
      {list.loadingMore ? <Hint>{t('common.loading')}</Hint> : null}
      <SelectionBar notes={list.pickable} />
    </>
  )
}

const openedResult = () => track('search_result_opened')

/** Found among the list's notes, best match first (with the matching words marked). */
function SearchResults({
  query,
  filter,
  inFolder,
  activeId,
}: {
  query: string
  filter: NoteFilter
  inFolder: string | undefined
  activeId: string | undefined
}) {
  const { t } = useTranslation()
  const search = useSearch(query, filter, 50)
  const hits = search.data ?? []
  useSearchSession(Boolean(query), search.isSuccess && !search.isFetching && !hits.length)
  const notes = useMemo(() => hits.map((h) => h.note), [hits])
  if (search.isPending) return <Hint>{t('common.loading')}</Hint>
  if (!hits.length) return <Hint>{t('layout.noResults')}</Hint>
  return (
    <>
      <VirtualList
        items={hits}
        itemKey={searchHitKey}
        estimate={searchHitEstimate}
        className="relative z-[1] pt-3"
        render={(h) => (
          <div className="pb-0.5">
            <NoteSnippet
              note={h.note}
              onOpen={openedResult}
              inFolder={inFolder}
              active={h.note.id === activeId}
              excerpt={h.snippet ? <Snippet text={h.snippet} /> : undefined}
            />
          </div>
        )}
      />
      <SelectionBar notes={notes} />
    </>
  )
}

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="px-3 py-4 text-sm text-muted-foreground">{children}</p>
}

/**
 * The column's right edge: drag (or arrow keys) to change its width; double-click resets it.
 * Updates the DOM width at VSync via rAF during drag and commits to the store once on release,
 * avoiding React re-renders and localStorage writes on every high-rate pointermove event.
 */
function Resizer({ target }: { target: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation()
  const width = useUi((s) => s.listWidth)
  const setWidth = useUi((s) => s.setListWidth)
  const sepRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; w: number; next: number; raf: number } | null>(null)

  useEffect(
    () => () => {
      if (drag.current?.raf) cancelAnimationFrame(drag.current.raf)
      delete document.documentElement.dataset.resizing
    },
    [],
  )

  const finishDrag = (commit: boolean) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    if (d.raf) cancelAnimationFrame(d.raf)
    delete document.documentElement.dataset.resizing
    const finalWidth = commit ? d.next : d.w
    if (target.current) target.current.style.width = `${finalWidth}px`
    sepRef.current?.setAttribute('aria-valuenow', String(finalWidth))
    if (commit && finalWidth !== d.w) setWidth(finalWidth)
    notifyResizeSettled()
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable separator is the ARIA pattern for a splitter.
    <div
      ref={sepRef}
      role="separator"
      aria-orientation="vertical"
      aria-label={t('layout.resize')}
      aria-valuenow={width}
      aria-valuemin={LIST_WIDTH.min}
      aria-valuemax={LIST_WIDTH.max}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, w: width, next: width, raf: 0 }
        document.documentElement.dataset.resizing = 'col'
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        d.next = clampListWidth(d.w + e.clientX - d.x)
        if (!d.raf) {
          d.raf = requestAnimationFrame(() => {
            d.raf = 0
            if (target.current) target.current.style.width = `${d.next}px`
            sepRef.current?.setAttribute('aria-valuenow', String(d.next))
          })
        }
      }}
      onPointerUp={() => finishDrag(true)}
      onPointerCancel={() => finishDrag(false)}
      onDoubleClick={() => setWidth(LIST_WIDTH.initial)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') setWidth(width - 16)
        else if (e.key === 'ArrowRight') setWidth(width + 16)
        else return
        e.preventDefault()
      }}
      className="group absolute inset-y-0 -right-1.5 z-10 w-3 cursor-col-resize outline-none touch-none"
    >
      <span className="mx-auto block h-full w-px bg-transparent transition-colors group-hover:bg-ring/60 group-focus-visible:bg-ring group-active:bg-ring" />
    </div>
  )
}

/** The third column with no note open: where a note/link/skill will appear, and a way to start one. */
export function NoNoteOpen({
  onNew,
  listKind,
}: {
  onNew: () => void
  listKind?: ListRoute['kind']
}) {
  const { t } = useTranslation()
  const [newSkillOpen, setNewSkillOpen] = useState(false)
  const [newLinkOpen, setNewLinkOpen] = useState(false)
  const isSkill = listKind === 'skills'
  const isLink = listKind === 'links'
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 pb-16 text-center">
      <p className="font-medium">
        {isSkill ? t('skills.nav') : isLink ? t('links.nav') : t('layout.pickNote')}
      </p>
      <p className="max-w-xs text-sm text-muted-foreground">
        {isSkill ? t('skills.empty') : isLink ? t('links.empty') : t('layout.pickNoteBody')}
      </p>
      <Button
        variant="outline"
        className="mt-1 rounded-full"
        onClick={() => {
          if (isSkill) setNewSkillOpen(true)
          else if (isLink) setNewLinkOpen(true)
          else onNew()
        }}
      >
        {isSkill ? <Blocks /> : isLink ? <Link2 /> : <SquarePen />}
        {isSkill ? t('skills.newSkill') : isLink ? t('links.newLink') : t('sidebar.newNote')}
      </Button>
      <NewSkillDialog open={newSkillOpen} onClose={() => setNewSkillOpen(false)} />
      <NewLinkDialog open={newLinkOpen} onClose={() => setNewLinkOpen(false)} />
    </div>
  )
}
