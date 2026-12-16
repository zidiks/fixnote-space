import {
  type Folder,
  folderTree,
  formatSkillMarkdown,
  lintSkill,
  type Note,
  type NoteSummary,
  type OwnershipFilter,
  parseSkill,
  repairSkill,
  SkillStore,
  skillUri,
  slugifySkill,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  ConfirmDialog,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@fixnote/ui'
import {
  AlertTriangle,
  ChevronRight,
  Download,
  FileText,
  FileUp,
  Globe,
  History,
  Inbox,
  Plug,
  RotateCcw,
  User,
  Wrench,
} from 'lucide-react'
import {
  type ReactNode,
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
import { useDb } from '../lib/db'
import { errorMessage } from '../lib/errors'
import { useNoteList } from '../lib/note-list'
import { syncLinkedProjectsForFolder } from '../lib/project-skills-sync'
import {
  useDeleteWithUndo,
  useFolders,
  useInvalidateNotes,
  useNote,
  useNoteFolders,
  usePendingSkillProposalCount,
  useSectionOwnership,
  useSetNoteFolders,
  useSkillRevisions,
  useSkillUsage,
} from '../lib/queries'
import { formatRelative } from '../lib/time'
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  FolderIcon,
  PlusIcon,
  Search as SearchIcon,
  SharedFolder,
  SkillIcon,
  SquarePen,
  TrashIcon,
} from './SidebarIcons'
import {
  exportSkillMarkdown,
  FolderProjectDialog,
  NewSkillDialog,
  SkillOutboxDialog,
  tryImportSkillFile,
} from './SkillDialogs'

type SkillsRoute = Extract<Route, { kind: 'skills' }>
type ModalTab = 'overview' | 'projects' | 'markdown'

const FIELD_CLASS =
  'h-10 w-full rounded-sm border border-input bg-card px-3 text-sm leading-5 text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-ring disabled:opacity-60'

function formatBytes(bytes: number, lang = 'en'): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  const formatted = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(kb)
  return lang === 'ru' ? `${formatted} КБ` : `${formatted} KB`
}

function formatShortDate(ms: number, lang = 'en'): string {
  return new Intl.DateTimeFormat(lang, {
    day: 'numeric',
    month: 'short',
    year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  }).format(ms)
}

function HighlightMatch({ text, query }: { text: string; query: string }) {
  const tokens = useMemo(
    () =>
      query
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((tok) => tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    [query],
  )
  if (!tokens.length || !text) return <>{text}</>
  const regex = new RegExp(`(${tokens.join('|')})`, 'gi')
  const parts = text.split(regex)
  if (parts.length <= 1) return <>{text}</>
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark
            // biome-ignore lint/suspicious/noArrayIndexKey: static regex split
            key={i}
            className="bg-transparent font-semibold text-foreground"
          >
            {part}
          </mark>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: static regex split
          <span key={i}>{part}</span>
        ),
      )}
    </>
  )
}

/** 32×18 toggle switch matching Figma `Skills / Switch` (`1519:102675`). */
function SkillSwitch({
  checked,
  disabled,
  ariaLabel,
  onChange,
}: {
  checked: boolean
  disabled?: boolean
  ariaLabel: string
  onChange: () => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation()
        onChange()
      }}
      className={cn(
        'relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        disabled ? 'cursor-default opacity-60' : 'cursor-pointer',
        checked ? 'bg-brand' : 'bg-muted-foreground/25 hover:bg-muted-foreground/35',
      )}
    >
      <span
        className={cn(
          'inline-block size-3.5 rounded-full bg-white shadow-xs transition-transform duration-150',
          checked ? 'translate-x-[16px]' : 'translate-x-[2px]',
        )}
      />
    </button>
  )
}

export function SkillsView({ route }: { route: SkillsRoute }) {
  const { t } = useTranslation()
  const navigate = useUi((s) => s.navigate)
  const reading = useUi((s) => s.fontMode === 'reading')
  const { repo, driver, attachments } = useDb()
  const invalidate = useInvalidateNotes()
  const folders = useFolders().data ?? []
  const ownershipCounts = useSectionOwnership('skills').data
  const pendingProposals = usePendingSkillProposalCount().data ?? 0

  const personalCount = ownershipCounts?.personal ?? 0
  const sharedCount = ownershipCounts?.shared ?? 0

  // Default to Personal unless Personal is empty and Shared has skills (matching Figma `Skills · 01`).
  const activeTab: OwnershipFilter =
    route.ownership ?? (personalCount === 0 && sharedCount > 0 ? 'shared' : 'personal')

  const [searchOpen, setSearchOpen] = useState(false)
  const [queryText, setQueryText] = useState('')
  const query = useDeferredValue(queryText).trim()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchWrapRef = useRef<HTMLDivElement>(null)
  const importInputRef = useRef<HTMLInputElement>(null)

  const [newSkillOpen, setNewSkillOpen] = useState(false)
  const [outboxOpen, setOutboxOpen] = useState(false)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [openSkill, setOpenSkill] = useState<{
    id: string
    initialTab?: ModalTab
    startEditing?: boolean
  } | null>(null)

  // Fetch all skills so searching searches across both Personal & Shared and switching tabs never flickers.
  const allSkillsFilter = useMemo(() => ({ skills: true as const }), [])
  const allList = useNoteList(allSkillsFilter, false)
  const tabFilter = useMemo(() => ({ skills: true as const, ownership: activeTab }), [activeTab])
  const tabList = useNoteList(tabFilter, false)

  const settledTabRef = useRef<NoteSummary[]>([])
  if (!tabList.pending) settledTabRef.current = tabList.pickable
  const tabItems = tabList.pending ? settledTabRef.current : tabList.pickable

  const displayedSkills = useMemo(() => {
    if (!query) return tabItems
    const qLower = query.toLocaleLowerCase()
    return allList.pickable.filter((item) => {
      const sk = item.skill
      return (
        item.title.toLocaleLowerCase().includes(qLower) ||
        item.excerpt.toLocaleLowerCase().includes(qLower) ||
        (sk?.slug ?? '').toLocaleLowerCase().includes(qLower) ||
        (sk?.description ?? '').toLocaleLowerCase().includes(qLower)
      )
    })
  }, [query, tabItems, allList.pickable])

  const setTab = (next: OwnershipFilter) => {
    navigate({ kind: 'skills', ownership: next }, { replace: true })
  }

  useEffect(() => {
    if (!searchOpen) return
    const onDown = (e: MouseEvent) => {
      if (queryText.trim()) return
      if (searchWrapRef.current?.contains(e.target as Node)) return
      setSearchOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [searchOpen, queryText])

  const openSearch = () => {
    setSearchOpen(true)
    setTimeout(() => searchInputRef.current?.focus(), 60)
  }

  const closeSearch = () => {
    setQueryText('')
    setSearchOpen(false)
  }

  const toggleSkillActive = useCallback(
    async (summary: NoteSummary) => {
      if (summary.readOnly || togglingId === summary.id) return
      setTogglingId(summary.id)
      try {
        const full = await repo.getNote(summary.id)
        if (!full?.skill) return
        const parsed = parseSkill(full.content)
        const body = parsed?.body ?? full.content
        const isDraft = full.skill.status === 'draft'
        const folderIds = full.folderIds ?? (full.folderId ? [full.folderId] : [])
        const nextMd = formatSkillMarkdown(
          {
            ...full.skill,
            scope: folderIds.length > 0 ? 'folder' : 'global',
            status: isDraft ? 'active' : 'draft',
          },
          body,
        )
        await repo.updateContent(full.id, nextMd, { base: full.content })
        await invalidate()
        for (const fid of folderIds) void syncLinkedProjectsForFolder(driver, fid)
      } catch (err) {
        toast.error(errorMessage(err))
      } finally {
        setTogglingId(null)
      }
    },
    [repo, driver, invalidate, togglingId],
  )

  const onImportSkill = async (file: File | undefined) => {
    if (!file) return
    try {
      const created = await tryImportSkillFile(file, repo, attachments, null)
      if (!created) return
      await invalidate()
      toast(t('skills.imported', { name: created.title }))
      setOpenSkill({ id: created.id, initialTab: 'overview' })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const showEmpty = !tabList.pending && displayedSkills.length === 0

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
            {t('skills.nav')}
          </h1>
          <p className="text-sm font-normal leading-5 text-muted-foreground">
            {t('skills.subtitle')}
          </p>
        </div>

        <div className="flex h-10 shrink-0 items-center gap-1.5">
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
                  <Inbox className="size-4" />
                  <span className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-brand px-0.5 text-[9px] font-semibold leading-none text-brand-foreground tabular-nums">
                    {pendingProposals}
                  </span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('skills.outbox')}</TooltipContent>
            </Tooltip>
          ) : null}

          <div ref={searchWrapRef} className="flex h-10 shrink-0 items-center justify-end">
            <div
              className={cn(
                'relative flex h-10 items-center overflow-hidden rounded-sm border transition-[width,background-color,border-color,padding] duration-200 ease-[var(--ease-apple)]',
                searchOpen
                  ? 'w-[280px] max-w-[55vw] border-ring bg-card px-3'
                  : 'w-9 border-transparent bg-transparent px-0 hover:bg-accent',
              )}
            >
              <Tooltip open={searchOpen ? false : undefined}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => {
                      if (!searchOpen) openSearch()
                      else searchInputRef.current?.focus()
                    }}
                    aria-label={t('skills.searchPlaceholder')}
                    className={cn(
                      'flex shrink-0 items-center justify-center text-muted-foreground transition-colors',
                      searchOpen ? 'size-4 cursor-default' : 'size-9 hover:text-foreground',
                    )}
                  >
                    <SearchIcon className="size-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>{t('skills.searchPlaceholder')}</TooltipContent>
              </Tooltip>

              <input
                ref={searchInputRef}
                value={queryText}
                tabIndex={searchOpen ? 0 : -1}
                onChange={(e) => setQueryText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    closeSearch()
                  }
                }}
                placeholder={t('skills.searchPlaceholder')}
                aria-label={t('skills.searchPlaceholder')}
                className={cn(
                  'min-w-0 bg-transparent text-sm leading-5 text-foreground outline-none transition-[opacity,margin] duration-150 placeholder:text-muted-foreground',
                  searchOpen ? 'ml-2 flex-1 opacity-100' : 'pointer-events-none ml-0 w-0 opacity-0',
                )}
              />

              <button
                type="button"
                tabIndex={searchOpen ? 0 : -1}
                onClick={closeSearch}
                aria-label={t('links.clearSearch')}
                className={cn(
                  'flex shrink-0 items-center justify-center rounded text-muted-foreground transition-[opacity,color,width] duration-150 hover:text-foreground',
                  searchOpen
                    ? 'ml-1.5 size-5 opacity-100'
                    : 'pointer-events-none ml-0 w-0 overflow-hidden opacity-0',
                )}
              >
                <CloseIcon className="size-4" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Toolbar: Personal / Shared tabs + Import + New skill */}
      <div className="mt-7 flex h-8 items-center justify-between gap-4">
        <div className="flex h-8 items-center gap-1">
          {(
            [
              ['personal', t('folderFilter.personal'), personalCount],
              ['shared', t('folderFilter.shared'), sharedCount],
            ] as const
          ).map(([id, label, count]) => {
            const active = activeTab === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-sm px-3 text-sm font-medium leading-5 transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring',
                  active
                    ? 'bg-subtle-hover text-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <span>{label}</span>
                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                  {count}
                </span>
              </button>
            )
          })}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                aria-label={t('skills.uploadSkill')}
                className="flex size-8 items-center justify-center rounded-sm border border-border bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <FileUp className="size-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t('skills.uploadSkill')}</TooltipContent>
          </Tooltip>

          <Button
            size="sm"
            onClick={() => setNewSkillOpen(true)}
            className="h-8 shrink-0 gap-1.5 rounded-sm px-3 text-[13px] font-medium"
          >
            <PlusIcon className="size-4" />
            {t('skills.newSkill')}
          </Button>
        </div>
      </div>

      {/* Content */}
      <div className="mt-6">
        {showEmpty ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <SkillIcon className="size-4" />
            </div>
            <h2 className="mt-4 text-base font-semibold leading-6 text-foreground">
              {query
                ? t('skills.noResultsTitle')
                : activeTab === 'shared'
                  ? t('skills.emptySharedTitle')
                  : t('skills.emptyPersonalTitle')}
            </h2>
            <p className="mt-1 max-w-[380px] text-sm leading-5 text-muted-foreground">
              {query
                ? t('skills.noResultsDescription', { query })
                : activeTab === 'shared'
                  ? t('skills.emptySharedBody')
                  : t('skills.emptyPersonalBody')}
            </p>
            <div className="mt-5 flex items-center gap-2">
              {query ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={closeSearch}
                  className="h-8 gap-1.5 rounded-sm px-3 text-[13px] font-medium"
                >
                  <CloseIcon className="size-4" />
                  {t('links.clearSearch')}
                </Button>
              ) : (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => importInputRef.current?.click()}
                    className="h-8 gap-1.5 rounded-sm px-3 text-[13px] font-medium"
                  >
                    <FileUp className="size-4" />
                    {t('skills.uploadSkill')}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setNewSkillOpen(true)}
                    className="h-8 gap-1.5 rounded-sm px-3 text-[13px] font-medium"
                  >
                    <PlusIcon className="size-4" />
                    {t('skills.newSkill')}
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {displayedSkills.map((item) => {
              const isActive = item.skill?.status !== 'draft'
              return (
                <article
                  key={item.id}
                  className="group relative flex min-h-[140px] flex-col rounded-xl border border-border bg-card transition-colors hover:border-foreground/20 has-[:focus-visible]:border-ring"
                >
                  <button
                    type="button"
                    onClick={() => setOpenSkill({ id: item.id, initialTab: 'overview' })}
                    className="flex flex-1 cursor-pointer flex-col rounded-xl p-4 text-left outline-none"
                  >
                    <div className="flex items-center justify-between gap-2 pr-10">
                      <span
                        className={cn(
                          'flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted transition-colors',
                          isActive ? 'text-brand' : 'text-muted-foreground',
                        )}
                      >
                        <SkillIcon className="size-4" />
                      </span>
                    </div>
                    <h3
                      className={cn(
                        'mt-3 truncate text-sm font-semibold leading-5 transition-colors',
                        isActive ? 'text-foreground' : 'text-muted-foreground',
                      )}
                    >
                      <HighlightMatch text={item.skill?.name || item.title} query={query} />
                    </h3>
                    <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-muted-foreground">
                      <HighlightMatch
                        text={item.skill?.description || item.excerpt || t('skills.propEmpty')}
                        query={query}
                      />
                    </p>
                  </button>
                  <div className="absolute top-5 right-4">
                    <SkillSwitch
                      checked={isActive}
                      disabled={item.readOnly || togglingId === item.id}
                      ariaLabel={isActive ? t('skills.statusActive') : t('skills.statusDisabled')}
                      onChange={() => void toggleSkillActive(item)}
                    />
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>

      {/* Hidden file picker for importing SKILL.md / .zip */}
      <input
        ref={importInputRef}
        type="file"
        accept=".md,.zip"
        hidden
        onChange={(e) => {
          const f = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          void onImportSkill(f)
        }}
      />

      {/* New skill dialog (opens newly created skill modal on SKILL.md edit tab) */}
      <NewSkillDialog
        open={newSkillOpen}
        onClose={() => setNewSkillOpen(false)}
        onCreated={(noteId) => {
          setOpenSkill({ id: noteId, initialTab: 'markdown', startEditing: true })
        }}
      />

      <SkillOutboxDialog open={outboxOpen} onClose={() => setOutboxOpen(false)} />

      {/* Skill detail modal (880×680, Figma `Skills · 02–04b, 06`) */}
      <SkillDetailModal target={openSkill} folders={folders} onClose={() => setOpenSkill(null)} />
    </div>
  )
}

/**
 * Full-featured Skill details modal matching Figma `1519:103481`–`1519:107141`:
 * Overview (metadata + sidebar card), Projects (many-to-many folder attachments), and SKILL.md
 * (rendered Markdown view + raw source editor with line numbers).
 */
function SkillDetailModal({
  target,
  folders,
  onClose,
}: {
  target: { id: string; initialTab?: ModalTab; startEditing?: boolean } | null
  folders: Folder[]
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const reading = useUi((s) => s.fontMode === 'reading')
  const { repo, driver } = useDb()
  const invalidate = useInvalidateNotes()
  const deleteWithUndo = useDeleteWithUndo()
  const accountEmail = useAccount((s) => s.email)

  const noteId = target?.id ?? null
  const { data: note } = useNote(noteId ?? '', { enabled: Boolean(noteId), fresh: true })
  const { data: attachedLinks = [] } = useNoteFolders(noteId)
  const setNoteFolders = useSetNoteFolders()
  const { data: revisions = [] } = useSkillRevisions(noteId)
  const { data: usage } = useSkillUsage(note?.skill?.slug ?? null)

  const [tab, setTab] = useState<ModalTab>('overview')
  const [nameInput, setNameInput] = useState('')
  const [descInput, setDescInput] = useState('')
  const [savingOverview, setSavingOverview] = useState(false)
  const [togglingStatus, setTogglingStatus] = useState(false)

  // SKILL.md tab state
  const [editingMd, setEditingMd] = useState(false)
  const [mdDraft, setMdDraft] = useState('')
  const [savingMd, setSavingMd] = useState(false)
  const [fixing, setFixing] = useState(false)
  const [restoring, setRestoring] = useState<string | null>(null)

  // Projects tab state
  const [pickerOpen, setPickerOpen] = useState(false)
  const [projectSearch, setProjectSearch] = useState('')
  const [ideConnectFolder, setIdeConnectFolder] = useState<Folder | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState(false)

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders])
  const writableFolders = useMemo(
    () => folderTree(folders.filter((f) => f.access !== 'view' && f.access !== 'edit')),
    [folders],
  )
  const attachedIds = useMemo(() => attachedLinks.map((l) => l.folderId), [attachedLinks])
  const attachedSet = useMemo(() => new Set(attachedIds), [attachedIds])

  // Sync modal tab & initial edit mode when opening a skill.
  useEffect(() => {
    if (!target) return
    setTab(target.initialTab ?? 'overview')
    setEditingMd(Boolean(target.startEditing))
    setPickerOpen(false)
    setProjectSearch('')
  }, [target])

  // Sync editable form fields when note data loads/changes.
  useEffect(() => {
    if (!note?.skill) return
    setNameInput(note.skill.name)
    setDescInput(note.skill.description)
    setMdDraft(note.content)
  }, [note?.content, note?.skill])

  const filteredPickerFolders = useMemo(() => {
    const q = projectSearch.trim().toLocaleLowerCase()
    if (!q) return writableFolders
    return writableFolders.filter(({ folder: f }) => f.name.toLocaleLowerCase().includes(q))
  }, [writableFolders, projectSearch])

  const skill = note?.skill
  const isActive = skill?.status !== 'draft'
  const isShared = Boolean(
    note?.sharedId || attachedIds.some((id) => Boolean(folderById.get(id)?.shared)),
  )
  const overviewDirty = Boolean(
    skill && (nameInput.trim() !== skill.name || descInput.trim() !== skill.description),
  )
  const mdDirty = Boolean(note && mdDraft !== note.content)
  const issues = useMemo(() => (note ? lintSkill(note.content) : []), [note])

  const authorInitials = useMemo(() => {
    if (!accountEmail) return 'FN'
    const head = accountEmail.split('@')[0] || 'U'
    return head.slice(0, 2).toUpperCase()
  }, [accountEmail])

  const persistSkillContent = async (
    currentNote: Note,
    nextContent: string,
    summary = '',
    bumpVersion = false,
  ) => {
    let finalContent = nextContent
    const parsed = parseSkill(nextContent)
    if (parsed && bumpVersion) {
      const nextVersion = Math.max(parsed.meta.version, (currentNote.skill?.version ?? 1) + 1)
      finalContent = formatSkillMarkdown({ ...parsed.meta, version: nextVersion }, parsed.body)
    }
    await repo.updateContent(currentNote.id, finalContent, { base: currentNote.content })
    const savedParsed = parseSkill(finalContent)
    if (savedParsed) {
      await new SkillStore(driver).recordRevision(
        currentNote.id,
        savedParsed.meta.version,
        finalContent,
        summary,
      )
    }
    await invalidate()
    for (const fid of attachedIds) void syncLinkedProjectsForFolder(driver, fid)
  }

  const handleToggleStatus = async () => {
    if (!note || !skill || note.readOnly || togglingStatus) return
    setTogglingStatus(true)
    try {
      const parsed = parseSkill(note.content)
      const body = parsed?.body ?? note.content
      const next = formatSkillMarkdown(
        {
          ...skill,
          scope: attachedIds.length > 0 ? 'folder' : 'global',
          status: isActive ? 'draft' : 'active',
        },
        body,
      )
      await repo.updateContent(note.id, next, { base: note.content })
      await invalidate()
      for (const fid of attachedIds) void syncLinkedProjectsForFolder(driver, fid)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setTogglingStatus(false)
    }
  }

  const handleSaveOverview = async () => {
    if (!note || !skill || note.readOnly || !overviewDirty || savingOverview) return
    const cleanName = nameInput.trim()
    if (!cleanName) return
    setSavingOverview(true)
    try {
      const parsed = parseSkill(note.content)
      const body = parsed?.body ?? note.content
      const next = formatSkillMarkdown(
        {
          ...skill,
          name: cleanName,
          slug: slugifySkill(cleanName),
          description: descInput.trim(),
          scope: attachedIds.length > 0 ? 'folder' : 'global',
        },
        body,
      )
      await persistSkillContent(note, next, t('skills.editMeta'), true)
      toast(t('note.saved'))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSavingOverview(false)
    }
  }

  const handleSaveMarkdown = async () => {
    if (!note || note.readOnly || !mdDirty || savingMd) return
    setSavingMd(true)
    try {
      const parsed = parseSkill(mdDraft)
      const currentV = note.skill?.version ?? 1
      const shouldBump = !parsed || parsed.meta.version <= currentV
      await persistSkillContent(note, mdDraft, 'SKILL.md', shouldBump)
      setEditingMd(false)
      toast(t('note.saved'))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSavingMd(false)
    }
  }

  const handleToggleProject = async (folderId: string) => {
    if (!note || note.readOnly) return
    const nextIds = attachedSet.has(folderId)
      ? attachedIds.filter((id) => id !== folderId)
      : [...attachedIds, folderId]
    try {
      await setNoteFolders.mutateAsync({ noteId: note.id, folderIds: nextIds })
      // Keep YAML `scope` aligned with whether the skill has any attached project folders.
      const parsed = parseSkill(note.content)
      if (parsed) {
        const wantScope = nextIds.length > 0 ? 'folder' : 'global'
        if (parsed.meta.scope !== wantScope) {
          const nextMd = formatSkillMarkdown({ ...parsed.meta, scope: wantScope }, parsed.body)
          await repo.updateContent(note.id, nextMd, { base: note.content })
          await invalidate()
        }
      }
      void syncLinkedProjectsForFolder(driver, folderId)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const handleAutoFix = async () => {
    if (!note || note.readOnly || fixing) return
    setFixing(true)
    try {
      const repaired = repairSkill(note.content, {
        folderId: note.folderId,
        fallbackName: note.title || 'Skill',
      })
      await persistSkillContent(note, repaired, t('skills.autoFix'), false)
      toast(t('skills.fixed'))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setFixing(false)
    }
  }

  const uri = skill ? skillUri(skill.slug) : ''
  const mdByteLength = note ? new TextEncoder().encode(note.content).byteLength : 0
  const parsedBody = note ? (parseSkill(note.content)?.body ?? note.content) : ''
  const lineCount = Math.max(12, mdDraft.split('\n').length)

  return (
    <>
      <Dialog open={target !== null} onOpenChange={(next) => !next && onClose()}>
        <DialogContent
          className={cn(
            'flex h-[min(680px,88vh)] w-[min(880px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-2xl border border-border bg-card p-0 shadow-float',
            !reading && "font-['Geist_Variable',var(--ui-font)] [font-feature-settings:normal]",
          )}
          data-back-layer
        >
          <DialogTitle className="sr-only">{skill?.name ?? t('skills.nav')}</DialogTitle>
          <DialogDescription className="sr-only">
            {skill?.description || t('skills.subtitle')}
          </DialogDescription>

          {!note || !skill ? (
            <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
              …
            </div>
          ) : (
            <>
              {/* Header */}
              <div className="flex h-[72px] shrink-0 items-center gap-3 px-6">
                <span
                  className={cn(
                    'flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted',
                    isActive ? 'text-brand' : 'text-muted-foreground',
                  )}
                >
                  <SkillIcon className="size-5" />
                </span>

                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-lg font-semibold leading-6 text-foreground">
                    {skill.name}
                  </h2>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                      {isShared ? (
                        <SharedFolder className="size-3 text-muted-foreground" />
                      ) : (
                        <User className="size-3 text-muted-foreground" />
                      )}
                      {isShared ? t('skills.typeShared') : t('skills.typePersonal')}
                    </span>
                    <span>
                      v{skill.version} ·{' '}
                      {t('note.edited', {
                        time: formatRelative(note.updatedAt, i18n.resolvedLanguage),
                      })}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  <span className="text-[13px] font-medium text-foreground">
                    {isActive ? t('skills.statusActive') : t('skills.statusDisabled')}
                  </span>
                  <SkillSwitch
                    checked={isActive}
                    disabled={note.readOnly || togglingStatus}
                    ariaLabel={isActive ? t('skills.statusActive') : t('skills.statusDisabled')}
                    onChange={() => void handleToggleStatus()}
                  />
                  <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label={t('window.close')}
                    className="flex size-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <CloseIcon className="size-4" />
                  </button>
                </div>
              </div>

              {/* Modal tabs */}
              <div className="flex shrink-0 items-center gap-1 border-b border-border px-6 pb-4">
                {(
                  [
                    ['overview', t('skills.tabOverview'), null],
                    ['projects', t('skills.tabProjects'), attachedIds.length],
                    ['markdown', 'SKILL.md', null],
                  ] as const
                ).map(([id, label, count]) => {
                  const active = tab === id
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setTab(id)
                        if (id !== 'markdown') setEditingMd(false)
                      }}
                      className={cn(
                        'inline-flex h-8 items-center gap-1.5 rounded-sm px-3 text-sm font-medium leading-5 transition-colors outline-none',
                        active
                          ? 'bg-subtle-hover text-foreground'
                          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                    >
                      <span>{label}</span>
                      {count !== null ? (
                        <span className="text-xs font-normal text-muted-foreground tabular-nums">
                          {count}
                        </span>
                      ) : null}
                    </button>
                  )
                })}
              </div>

              {/* Tab 1: Overview */}
              {tab === 'overview' ? (
                <>
                  <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                    <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,1fr)_248px]">
                      {/* Left column */}
                      <div className="space-y-5">
                        <div className="space-y-1.5">
                          <label
                            htmlFor="skill-detail-name"
                            className="block text-xs font-medium leading-4 text-muted-foreground"
                          >
                            {t('links.titleLabel')}
                          </label>
                          <input
                            id="skill-detail-name"
                            value={nameInput}
                            disabled={note.readOnly}
                            onChange={(e) => setNameInput(e.target.value)}
                            className={FIELD_CLASS}
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label
                            htmlFor="skill-detail-desc"
                            className="block text-xs font-medium leading-4 text-muted-foreground"
                          >
                            {t('skills.propDescription')}
                          </label>
                          <textarea
                            id="skill-detail-desc"
                            value={descInput}
                            disabled={note.readOnly}
                            onChange={(e) => setDescInput(e.target.value)}
                            rows={3}
                            placeholder={t('skills.descriptionPlaceholder')}
                            className="min-h-[78px] w-full resize-none rounded-sm border border-input bg-card px-3 py-2.5 text-sm leading-5 text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-ring disabled:opacity-60"
                          />
                          <p className="text-xs leading-4 text-muted-foreground">
                            {t('skills.descriptionAgentHint')}
                          </p>
                        </div>

                        {/* Status */}
                        <div className="space-y-2">
                          <p className="text-sm font-semibold leading-5 text-foreground">
                            {t('skills.statusLabel')}
                          </p>
                          <div className="flex items-start gap-3">
                            <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full bg-muted px-2.5 text-xs font-medium text-foreground">
                              <span
                                className={cn(
                                  'size-1.5 rounded-full',
                                  isActive ? 'bg-success' : 'bg-muted-foreground/50',
                                )}
                              />
                              {isActive ? t('skills.statusActive') : t('skills.statusDisabled')}
                            </span>
                            <p className="text-xs leading-5 text-muted-foreground">
                              {isActive
                                ? t('skills.statusActiveDesc')
                                : t('skills.statusDisabledDesc', { count: attachedIds.length })}
                            </p>
                          </div>
                        </div>

                        {/* Connected projects summary */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-semibold leading-5 text-foreground">
                              {t('skills.connectedProjects')}
                            </p>
                            <button
                              type="button"
                              onClick={() => setTab('projects')}
                              className="inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                            >
                              {t('skills.manageProjects')}
                              <ChevronRight className="size-3.5" />
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {attachedIds.length === 0 ? (
                              <span className="inline-flex h-7 items-center gap-1.5 rounded-sm bg-muted px-2.5 text-xs font-medium text-foreground">
                                <Globe className="size-3.5 text-muted-foreground" />
                                {t('skills.scopeGlobal')}
                              </span>
                            ) : (
                              attachedIds.map((fid) => {
                                const f = folderById.get(fid)
                                if (!f) return null
                                return (
                                  <button
                                    key={fid}
                                    type="button"
                                    onClick={() => setTab('projects')}
                                    className="inline-flex h-7 items-center gap-1.5 rounded-sm bg-muted px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                                  >
                                    <FolderIcon className="size-3.5 text-muted-foreground" />
                                    <span>{f.name}</span>
                                    {f.shared ? (
                                      <SharedFolder className="size-3 text-muted-foreground" />
                                    ) : null}
                                  </button>
                                )
                              })
                            )}
                          </div>
                          <p className="text-xs leading-5 text-muted-foreground">
                            {t('skills.projectsFootnote')}
                          </p>
                        </div>
                      </div>

                      {/* Right metadata card ("СВЕДЕНИЯ") */}
                      <aside className="h-fit space-y-3.5 rounded-xl bg-muted/60 p-4 text-xs">
                        <p className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                          {t('skills.detailsHeading')}
                        </p>

                        <div className="space-y-1">
                          <p className="text-muted-foreground">{t('skills.authorLabel')}</p>
                          <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                            <span className="flex size-5 items-center justify-center rounded-full bg-amber-500 text-[10px] font-semibold text-white">
                              {authorInitials}
                            </span>
                            <span>{t('skills.authorYou')}</span>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <p className="text-muted-foreground">{t('skills.usage28d')}</p>
                          <p className="text-sm font-medium text-foreground tabular-nums">
                            {usage?.count ?? 0}
                          </p>
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-muted-foreground">{t('skills.versionLabel')}</p>
                            {revisions.length > 0 ? (
                              <Popover>
                                <PopoverTrigger asChild>
                                  <button
                                    type="button"
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                                  >
                                    <History className="size-3" />
                                    {t('skills.history')}
                                  </button>
                                </PopoverTrigger>
                                <PopoverContent
                                  align="end"
                                  className="w-72 rounded-lg p-2 shadow-float"
                                >
                                  <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
                                    {t('skills.history')}
                                  </p>
                                  <div className="max-h-56 space-y-1 overflow-y-auto">
                                    {revisions.map((rev) => (
                                      <div
                                        key={rev.id}
                                        className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-xs hover:bg-accent"
                                      >
                                        <div className="min-w-0 flex-1">
                                          <div className="font-mono font-medium">
                                            v{rev.version}
                                          </div>
                                          <div className="truncate text-[11px] text-muted-foreground">
                                            {rev.summary ||
                                              formatRelative(rev.createdAt, i18n.resolvedLanguage)}
                                          </div>
                                        </div>
                                        {!note.readOnly ? (
                                          <Button
                                            variant="ghost"
                                            size="icon-xs"
                                            loading={restoring === rev.id}
                                            onClick={async () => {
                                              setRestoring(rev.id)
                                              try {
                                                await persistSkillContent(
                                                  note,
                                                  rev.content,
                                                  `Restore v${rev.version}`,
                                                  false,
                                                )
                                                toast(
                                                  t('skills.restored', { version: rev.version }),
                                                )
                                              } finally {
                                                setRestoring(null)
                                              }
                                            }}
                                            aria-label={t('skills.restore')}
                                          >
                                            <RotateCcw className="size-3.5" />
                                          </Button>
                                        ) : null}
                                      </div>
                                    ))}
                                  </div>
                                </PopoverContent>
                              </Popover>
                            ) : null}
                          </div>
                          <p className="text-sm font-medium text-foreground">
                            v{skill.version} ·{' '}
                            {formatShortDate(note.updatedAt, i18n.resolvedLanguage)}
                          </p>
                        </div>

                        <div className="space-y-1">
                          <p className="text-muted-foreground">Slug</p>
                          <p className="truncate font-mono text-[13px] text-foreground">
                            {skill.slug}
                          </p>
                        </div>

                        <div className="space-y-1">
                          <p className="text-muted-foreground">URI</p>
                          <div className="flex items-center gap-1.5">
                            <span
                              title={uri}
                              className="min-w-0 flex-1 truncate font-mono text-[13px] text-foreground"
                            >
                              {uri}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard.writeText(uri)
                                toast(t('skills.uriCopied'))
                              }}
                              aria-label={t('skills.copyUri')}
                              className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            >
                              <CopyIcon className="size-3.5" />
                            </button>
                          </div>
                        </div>
                      </aside>
                    </div>
                  </div>

                  {/* Footer */}
                  <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-t border-border px-6">
                    {!note.readOnly ? (
                      <button
                        type="button"
                        onClick={() => setDeleteConfirm(true)}
                        className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-destructive"
                      >
                        <TrashIcon className="size-4" />
                        {t('skills.deleteSkill')}
                      </button>
                    ) : (
                      <div />
                    )}
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-muted-foreground">
                        {overviewDirty ? t('skills.unsavedChanges') : t('skills.noChanges')}
                      </span>
                      <Button
                        size="sm"
                        loading={savingOverview}
                        disabled={note.readOnly || !overviewDirty || !nameInput.trim()}
                        onClick={() => void handleSaveOverview()}
                        className="h-8 rounded-sm px-4 text-[13px] font-medium"
                      >
                        {t('skills.save')}
                      </Button>
                    </div>
                  </div>
                </>
              ) : tab === 'projects' ? (
                /* Tab 2: Projects (many-to-many folder attachments, Figma `03` & `03b`) */
                <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1">
                      <h3 className="text-sm font-semibold leading-5 text-foreground">
                        {t('skills.projectsHeading')}
                      </h3>
                      <p className="max-w-[520px] text-xs leading-5 text-muted-foreground">
                        {t('skills.projectsDescription')}
                      </p>
                    </div>

                    {!note.readOnly ? (
                      <Popover
                        open={pickerOpen}
                        onOpenChange={(next) => {
                          setPickerOpen(next)
                          if (!next) setProjectSearch('')
                        }}
                      >
                        <PopoverTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 shrink-0 gap-1.5 rounded-sm px-3 text-[13px] font-medium"
                          >
                            <PlusIcon className="size-4" />
                            {t('skills.connectToProject')}
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent
                          align="end"
                          sideOffset={6}
                          className="w-[300px] rounded-xl border border-border bg-popover p-0 shadow-float"
                        >
                          <div className="p-2.5 pb-1.5">
                            <div className="flex h-10 items-center gap-2 rounded-sm border border-input bg-card px-3 transition-colors focus-within:border-ring">
                              <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
                              <input
                                autoFocus
                                value={projectSearch}
                                onChange={(e) => setProjectSearch(e.target.value)}
                                placeholder={t('skills.findProject')}
                                className="min-w-0 flex-1 bg-transparent text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground"
                              />
                            </div>
                          </div>

                          <div className="max-h-60 overflow-y-auto p-1">
                            {filteredPickerFolders.length === 0 ? (
                              <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                                {t('skills.noProjectsFound')}
                              </p>
                            ) : (
                              filteredPickerFolders.map(({ folder: f, depth }) => {
                                const selected = attachedSet.has(f.id)
                                return (
                                  <button
                                    key={f.id}
                                    type="button"
                                    onClick={() => void handleToggleProject(f.id)}
                                    style={{
                                      paddingLeft: `${10 + (projectSearch.trim() ? 0 : depth * 12)}px`,
                                    }}
                                    className={cn(
                                      'flex h-9 w-full items-center gap-2.5 rounded-sm pr-2.5 text-left text-sm font-medium leading-5 text-foreground transition-colors hover:bg-accent',
                                      selected && 'bg-accent/60',
                                    )}
                                  >
                                    <FolderIcon
                                      className={cn(
                                        'size-4 shrink-0',
                                        selected ? 'text-foreground' : 'text-muted-foreground',
                                      )}
                                    />
                                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                                    {f.shared ? (
                                      <SharedFolder className="size-3.5 shrink-0 text-muted-foreground" />
                                    ) : null}
                                    {selected ? (
                                      <CheckIcon className="size-4 shrink-0 text-foreground" />
                                    ) : null}
                                  </button>
                                )
                              })
                            )}
                          </div>

                          <div className="border-t border-border px-3 py-2.5 text-xs leading-4 text-muted-foreground">
                            {t('skills.multiSelectInstantHint')}
                          </div>
                        </PopoverContent>
                      </Popover>
                    ) : null}
                  </div>

                  <div className="mt-5">
                    <p className="mb-2 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                      {t('skills.connectedCount', { count: attachedLinks.length })}
                    </p>

                    {attachedLinks.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center">
                        <p className="text-sm font-medium text-foreground">
                          {t('skills.noProjectsConnectedTitle')}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t('skills.noProjectsConnectedBody')}
                        </p>
                      </div>
                    ) : (
                      <ul className="space-y-1">
                        {attachedLinks.map((link) => {
                          const f = folderById.get(link.folderId)
                          if (!f) return null
                          return (
                            <li
                              key={link.folderId}
                              className="group flex min-h-[52px] items-center gap-3 rounded-lg px-3 py-2 transition-colors hover:bg-muted/70"
                            >
                              <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-sm font-medium leading-5 text-foreground">
                                    {f.name}
                                  </span>
                                  {f.shared ? (
                                    <SharedFolder className="size-3.5 shrink-0 text-muted-foreground" />
                                  ) : null}
                                </div>
                                <p className="text-xs leading-4 text-muted-foreground">
                                  {t('list.count', { count: f.noteCount })} ·{' '}
                                  {t('skills.connectedAt', {
                                    date: formatShortDate(link.createdAt, i18n.resolvedLanguage),
                                  })}
                                </p>
                              </div>

                              <div className="flex shrink-0 items-center gap-1.5">
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      variant="ghost"
                                      size="icon-xs"
                                      onClick={() => setIdeConnectFolder(f)}
                                      aria-label={t('skills.connectProject')}
                                      className="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-foreground pointer-coarse:opacity-100"
                                    >
                                      <Plug className="size-3.5" />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent>{t('skills.connectProject')}</TooltipContent>
                                </Tooltip>

                                {!note.readOnly ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => void handleToggleProject(link.folderId)}
                                    className="h-8 rounded-sm bg-card px-3 text-xs font-medium opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100"
                                  >
                                    {t('skills.disconnectProject')}
                                  </Button>
                                ) : null}
                              </div>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              ) : (
                /* Tab 3: SKILL.md view & raw source editor (Figma `04` & `04b`) */
                <>
                  <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-6 py-2.5">
                    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                      <FileText className="size-4 shrink-0" />
                      <span className="font-medium text-foreground">SKILL.md</span>
                      {editingMd ? (
                        mdDirty ? (
                          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                            <span className="size-1.5 rounded-full bg-brand" />
                            {t('skills.unsavedChanges')}
                          </span>
                        ) : null
                      ) : (
                        <span>· Markdown · {formatBytes(mdByteLength, i18n.resolvedLanguage)}</span>
                      )}
                    </div>

                    {editingMd ? (
                      <div className="flex shrink-0 items-center gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={savingMd}
                          onClick={() => {
                            setMdDraft(note.content)
                            setEditingMd(false)
                          }}
                          className="h-8 rounded-sm px-3 text-[13px] font-medium"
                        >
                          {t('common.cancel')}
                        </Button>
                        <Button
                          size="sm"
                          loading={savingMd}
                          disabled={!mdDirty}
                          onClick={() => void handleSaveMarkdown()}
                          className="h-8 rounded-sm px-3.5 text-[13px] font-medium"
                        >
                          {t('skills.save')}
                        </Button>
                      </div>
                    ) : (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            void navigator.clipboard.writeText(uri)
                            toast(t('skills.uriCopied'))
                          }}
                          className="h-8 gap-1.5 rounded-sm px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                        >
                          <CopyIcon className="size-3.5" />
                          {t('skills.copyUri')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void exportSkillMarkdown(note)}
                          className="h-8 gap-1.5 rounded-sm px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                        >
                          <Download className="size-3.5" />
                          {t('viewer.download')}
                        </Button>
                        {!note.readOnly ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setMdDraft(note.content)
                              setEditingMd(true)
                            }}
                            className="h-8 gap-1.5 rounded-sm px-3 text-xs font-medium"
                          >
                            <SquarePen className="size-3.5" />
                            {t('skills.editMarkdown')}
                          </Button>
                        ) : null}
                      </div>
                    )}
                  </div>

                  {issues.length > 0 && !note.readOnly && !editingMd ? (
                    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-brand/5 px-6 py-2">
                      <AlertTriangle className="size-3.5 shrink-0 text-brand" />
                      <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                        {issues.map((iss) => t(`skills.lint.${iss.code}`)).join(' · ')}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2.5 text-xs"
                        loading={fixing}
                        onClick={() => void handleAutoFix()}
                      >
                        <Wrench className="size-3" />
                        {t('skills.autoFix')}
                      </Button>
                    </div>
                  ) : null}

                  <div className="min-h-0 flex-1 overflow-y-auto">
                    {editingMd ? (
                      <div className="flex min-h-full font-mono text-[13px] leading-6">
                        <div
                          aria-hidden="true"
                          className="w-12 shrink-0 select-none py-4 pr-3 text-right text-xs leading-6 text-muted-foreground/60 tabular-nums"
                        >
                          {Array.from({ length: lineCount }, (_, i) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: static line numbers
                            <div key={i}>{i + 1}</div>
                          ))}
                        </div>
                        <textarea
                          autoFocus
                          value={mdDraft}
                          onChange={(e) => setMdDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if ((e.metaKey || e.ctrlKey) && e.key === 's') {
                              e.preventDefault()
                              void handleSaveMarkdown()
                            }
                          }}
                          spellCheck={false}
                          className="min-h-full flex-1 resize-none bg-transparent py-4 pr-6 pl-1 font-mono text-[13px] leading-6 text-foreground outline-none"
                        />
                      </div>
                    ) : (
                      <div className="mx-auto max-w-[680px] px-8 py-6">
                        <SkillMarkdownPreview markdown={parsedBody} />
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteConfirm}
        onOpenChange={setDeleteConfirm}
        title={t('note.deleteTitle', { title: skill?.name ?? '' })}
        description={t('note.deleteBody')}
        confirmLabel={t('skills.deleteSkill')}
        cancelLabel={t('common.cancel')}
        destructive
        focusConfirm
        onConfirm={async () => {
          if (!note) return
          setDeleteConfirm(false)
          onClose()
          await deleteWithUndo(note.id)
        }}
      />

      <FolderProjectDialog folder={ideConnectFolder} onClose={() => setIdeConnectFolder(null)} />
    </>
  )
}

/** Clean Figma-matched Markdown preview for the `SKILL.md` view tab (`1519:103523`). */
function SkillMarkdownPreview({ markdown }: { markdown: string }) {
  const blocks = useMemo(() => parsePreviewBlocks(markdown), [markdown])
  if (!blocks.length) {
    return <p className="text-sm text-muted-foreground">…</p>
  }
  return (
    <div className="space-y-3 text-sm leading-6 text-foreground" data-selectable>
      {blocks.map((b, idx) => {
        if (b.kind === 'h1') {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: parsed preview blocks
            <h1 key={idx} className="text-[26px] font-semibold leading-8 tracking-tight">
              {renderInline(b.text)}
            </h1>
          )
        }
        if (b.kind === 'h2') {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: parsed preview blocks
            <h2 key={idx} className="pt-3 text-lg font-semibold leading-7">
              {renderInline(b.text)}
            </h2>
          )
        }
        if (b.kind === 'h3') {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: parsed preview blocks
            <h3 key={idx} className="pt-2 text-base font-semibold leading-6">
              {renderInline(b.text)}
            </h3>
          )
        }
        if (b.kind === 'code') {
          return (
            <pre
              // biome-ignore lint/suspicious/noArrayIndexKey: parsed preview blocks
              key={idx}
              className="overflow-x-auto rounded-lg bg-muted px-4 py-3 font-mono text-[13px] leading-6 text-foreground"
            >
              <code>{b.text}</code>
            </pre>
          )
        }
        if (b.kind === 'ul') {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: parsed preview blocks
            <ul key={idx} className="list-disc space-y-1.5 pl-5">
              {b.items.map((it, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static list item
                <li key={j}>{renderInline(it)}</li>
              ))}
            </ul>
          )
        }
        if (b.kind === 'ol') {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: parsed preview blocks
            <ol key={idx} className="list-decimal space-y-1.5 pl-5">
              {b.items.map((it, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static list item
                <li key={j}>{renderInline(it)}</li>
              ))}
            </ol>
          )
        }
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: parsed preview blocks
          <p key={idx} className="text-sm leading-6 text-foreground/90">
            {renderInline(b.text)}
          </p>
        )
      })}
    </div>
  )
}

type PreviewBlock =
  | { kind: 'h1' | 'h2' | 'h3' | 'p' | 'code'; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }

function parsePreviewBlocks(markdown: string): PreviewBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const out: PreviewBlock[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    if (!line.trim()) {
      i++
      continue
    }
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = []
      i++
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '')
        i++
      }
      i++
      out.push({ kind: 'code', text: codeLines.join('\n') })
      continue
    }
    if (line.startsWith('# ')) {
      out.push({ kind: 'h1', text: line.slice(2).trim() })
      i++
      continue
    }
    if (line.startsWith('## ')) {
      out.push({ kind: 'h2', text: line.slice(3).trim() })
      i++
      continue
    }
    if (line.startsWith('### ')) {
      out.push({ kind: 'h3', text: line.slice(4).trim() })
      i++
      continue
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(/^\s*[-*+]\s+/, '').trim())
        i++
      }
      out.push({ kind: 'ul', items })
      continue
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(/^\s*\d+\.\s+/, '').trim())
        i++
      }
      out.push({ kind: 'ol', items })
      continue
    }
    const para: string[] = [line.trim()]
    i++
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() &&
      !(lines[i] ?? '').trim().startsWith('#') &&
      !(lines[i] ?? '').trim().startsWith('```') &&
      !/^\s*([-*+]|\d+\.)\s+/.test(lines[i] ?? '')
    ) {
      para.push((lines[i] ?? '').trim())
      i++
    }
    out.push({ kind: 'p', text: para.join(' ') })
  }
  return out
}

function renderInline(text: string): ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
  return parts.map((p, idx) => {
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2) {
      return (
        <code
          // biome-ignore lint/suspicious/noArrayIndexKey: inline token
          key={idx}
          className="rounded px-1 py-0.5 font-mono text-[13px] text-brand"
        >
          {p.slice(1, -1)}
        </code>
      )
    }
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) {
      return (
        // biome-ignore lint/suspicious/noArrayIndexKey: inline token
        <strong key={idx} className="font-semibold text-foreground">
          {p.slice(2, -2)}
        </strong>
      )
    }
    // biome-ignore lint/suspicious/noArrayIndexKey: inline token
    return <span key={idx}>{p}</span>
  })
}
