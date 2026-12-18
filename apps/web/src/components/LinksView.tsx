import {
  cleanUrl,
  type Folder,
  findLinkNote,
  folderTree,
  hasLinkPageText,
  type LinkFolder,
  type LinkPreview,
  linkDescriptionOf,
  linkHost,
  linkMarkdown,
  type NoteSummary,
  normalizeUrl,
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
import { ArrowLeft, ArrowRight, FileText, FolderPlus, Loader2, Sparkles } from 'lucide-react'
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { type Route, useUi } from '../app/store'
import { warmSemantic } from '../lib/assistant/assistant'
import { useLlm } from '../lib/assistant/llm'
import { useDb } from '../lib/db'
import { errorMessage } from '../lib/errors'
import { enrichLinkNoteInBackground, linkFetcher, useLoadPreview } from '../lib/links'
import { useNoteList } from '../lib/note-list'
import { platform } from '../lib/platform'
import {
  useCounts,
  useDeleteWithUndo,
  useFolders,
  useInvalidateNotes,
  useLinkFolderMutations,
  usePersonalLinkFolders,
  useSearch,
  useSimilarLinks,
} from '../lib/queries'
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  CopyIcon,
  FolderIcon,
  GlobeIcon,
  Link2 as Link2Icon,
  PlusIcon,
  Search as SearchIcon,
  SharedFolder,
  SquarePen,
  TrashIcon,
} from './SidebarIcons'

type LinksRoute = Extract<Route, { kind: 'links' }>

const FIELD_CLASS =
  'h-10 w-full rounded-sm border border-input bg-card px-3 text-sm leading-5 text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-ring disabled:opacity-60'

const FIELD_WRAP_CLASS =
  'flex h-10 items-center gap-2 rounded-sm border border-input bg-card px-3 transition-colors focus-within:border-ring'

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

/** Highlights search query matches in SemiBold (`600`), matching Figma `Links · 04 · Search — results` (`1470:158640`). */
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
            // biome-ignore lint/suspicious/noArrayIndexKey: static regex split segments
            key={i}
            className="bg-transparent font-semibold text-foreground"
          >
            {part}
          </mark>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: static regex split segments
          <span key={i}>{part}</span>
        ),
      )}
    </>
  )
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
    return <GlobeIcon className={cn(className, 'shrink-0 text-muted-foreground')} />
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

interface TabDragState {
  id: string
  name: string
  x: number
  y: number
  offsetX: number
  offsetY: number
  dropIndex: number
}

export function LinksView({ route }: { route: LinksRoute }) {
  const { t } = useTranslation()
  const navigate = useUi((s) => s.navigate)
  const reading = useUi((s) => s.fontMode === 'reading')
  const { driver, repo, links } = useDb()
  const invalidate = useInvalidateNotes()

  const sidebarFolders = useFolders().data ?? []
  const personalFoldersQuery = usePersonalLinkFolders()
  const rawLinkFolders = personalFoldersQuery.data ?? []
  const counts = useCounts().data
  const { create, rename, reorder, assign, remove } = useLinkFolderMutations()

  // Optimistic order during / right after drag-and-drop so tabs never snap back for a frame.
  const [optimisticOrder, setOptimisticOrder] = useState<string[] | null>(null)
  const linkFolders = useMemo(() => {
    if (!optimisticOrder) return rawLinkFolders
    const byId = new Map(rawLinkFolders.map((f) => [f.id, f]))
    const ordered: LinkFolder[] = []
    for (const id of optimisticOrder) {
      const f = byId.get(id)
      if (f) {
        ordered.push(f)
        byId.delete(id)
      }
    }
    for (const f of byId.values()) ordered.push(f)
    return ordered
  }, [rawLinkFolders, optimisticOrder])

  useEffect(() => {
    if (!optimisticOrder) return
    const currentIds = rawLinkFolders.map((f) => f.id)
    if (
      currentIds.length === optimisticOrder.length &&
      currentIds.every((id, i) => id === optimisticOrder[i])
    ) {
      setOptimisticOrder(null)
    }
  }, [rawLinkFolders, optimisticOrder])

  const linkFolderById = useMemo(() => new Map(linkFolders.map((f) => [f.id, f])), [linkFolders])
  const sidebarFolderById = useMemo(
    () => new Map(sidebarFolders.map((f) => [f.id, f])),
    [sidebarFolders],
  )

  // Only honor route.folder if it exists as a personal link folder (otherwise default to Personal).
  const activeFolderId =
    route.folder && (personalFoldersQuery.isPending || linkFolderById.has(route.folder))
      ? route.folder
      : undefined
  const activeFolder = activeFolderId ? linkFolderById.get(activeFolderId) : undefined

  const [searchOpen, setSearchOpen] = useState(false)
  const [queryText, setQueryText] = useState('')
  const query = useDeferredValue(queryText).trim()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchWrapRef = useRef<HTMLDivElement>(null)

  const [addOpen, setAddOpen] = useState(false)
  const [newFolderOpen, setNewFolderOpen] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<LinkFolder | null>(null)
  const [recentId, setRecentId] = useState<string | null>(null)

  // Dynamic single-row tab overflow calculation so the toolbar never wraps to 2 lines.
  const tabRowRef = useRef<HTMLDivElement>(null)
  const [tabRowWidth, setTabRowWidth] = useState<number>(680)
  useLayoutEffect(() => {
    const el = tabRowRef.current
    if (!el) return
    const update = () => setTabRowWidth(el.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const { visibleTabs, overflowTabs } = useMemo(() => {
    if (!linkFolders.length)
      return { visibleTabs: [] as LinkFolder[], overflowTabs: [] as LinkFolder[] }
    // Estimate rendered width of each tab (14px Geist Medium ~ 8px/char + 24px horizontal padding + 2px gap).
    const estWidth = (label: string) =>
      Math.min(176, Math.max(54, Math.ceil(label.length * 8.2) + 26))
    const personalW = estWidth(t('links.personalTab')) + 4
    const plusW = 36
    const moreReserve = 104
    const availAll = Math.max(160, tabRowWidth - personalW - plusW)
    const totalAll = linkFolders.reduce((sum, f) => sum + estWidth(f.name) + 2, 0)
    if (totalAll <= availAll) {
      return { visibleTabs: linkFolders, overflowTabs: [] as LinkFolder[] }
    }
    const availWithMore = Math.max(120, availAll - moreReserve)
    const vis: LinkFolder[] = []
    let used = 0
    for (const f of linkFolders) {
      const w = estWidth(f.name) + 2
      if (vis.length > 0 && used + w > availWithMore) break
      vis.push(f)
      used += w
    }
    const visIds = new Set(vis.map((f) => f.id))
    const rest = linkFolders.filter((f) => !visIds.has(f.id))
    if (activeFolderId && rest.some((f) => f.id === activeFolderId)) {
      const active = rest.find((f) => f.id === activeFolderId)
      if (active && vis.length > 0) {
        const swapped = [...vis.slice(0, vis.length - 1), active]
        const swappedIds = new Set(swapped.map((f) => f.id))
        return {
          visibleTabs: swapped,
          overflowTabs: linkFolders.filter((f) => !swappedIds.has(f.id)),
        }
      }
    }
    return { visibleTabs: vis, overflowTabs: rest }
  }, [linkFolders, tabRowWidth, activeFolderId, t])

  // Pointer-based drag-and-drop for reordering personal link folders (Figma 1470:149772).
  const [dragState, setDragState] = useState<TabDragState | null>(null)
  const tabButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const suppressClickRef = useRef(false)

  const commitReorder = useCallback(
    (sourceId: string, insertIndexInVisible: number) => {
      const fullIds = linkFolders.map((f) => f.id)
      const from = fullIds.indexOf(sourceId)
      if (from < 0) return

      // Map visible insertion index back to full list position.
      const targetTab = visibleTabs[insertIndexInVisible]
      const nextIds = [...fullIds]
      nextIds.splice(from, 1)
      let to: number
      if (targetTab) {
        to = nextIds.indexOf(targetTab.id)
        if (to < 0) to = nextIds.length
      } else {
        // Dropped after the last visible tab.
        const lastVis = visibleTabs[visibleTabs.length - 1]
        const lastIdx = lastVis ? nextIds.indexOf(lastVis.id) : -1
        to = lastIdx >= 0 ? lastIdx + 1 : nextIds.length
      }
      nextIds.splice(to, 0, sourceId)

      if (nextIds.every((id, i) => id === fullIds[i])) return
      setOptimisticOrder(nextIds)
      reorder.mutate(nextIds)
    },
    [linkFolders, visibleTabs, reorder],
  )

  const handleTabPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>, folder: LinkFolder) => {
      if (e.button !== 0 || renamingId === folder.id) return
      const startX = e.clientX
      const startY = e.clientY
      const rect = e.currentTarget.getBoundingClientRect()
      const offsetX = startX - rect.left
      const offsetY = startY - rect.top
      let dragging = false
      let latestDrop = Math.max(
        0,
        visibleTabs.findIndex((f) => f.id === folder.id),
      )

      const computeDropIndex = (clientX: number): number => {
        let idx = visibleTabs.length
        for (let i = 0; i < visibleTabs.length; i++) {
          const tab = visibleTabs[i]
          if (!tab) continue
          const el = tabButtonRefs.current.get(tab.id)
          if (!el) continue
          const r = el.getBoundingClientRect()
          if (clientX < r.left + r.width / 2) {
            idx = i
            break
          }
        }
        return idx
      }

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX
        const dy = ev.clientY - startY
        if (!dragging && Math.hypot(dx, dy) < 5) return
        if (!dragging) {
          dragging = true
          suppressClickRef.current = true
        }
        latestDrop = computeDropIndex(ev.clientX)
        setDragState({
          id: folder.id,
          name: folder.name,
          x: ev.clientX,
          y: ev.clientY,
          offsetX,
          offsetY,
          dropIndex: latestDrop,
        })
      }

      const onEnd = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onEnd)
        window.removeEventListener('pointercancel', onEnd)
        if (dragging) {
          setDragState(null)
          commitReorder(folder.id, latestDrop)
          setTimeout(() => {
            suppressClickRef.current = false
          }, 0)
        }
      }

      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onEnd)
      window.addEventListener('pointercancel', onEnd)
    },
    [renamingId, visibleTabs, commitReorder],
  )

  const moveTabBy = useCallback(
    (id: string, delta: -1 | 1) => {
      const ids = linkFolders.map((f) => f.id)
      const idx = ids.indexOf(id)
      const next = idx + delta
      if (idx < 0 || next < 0 || next >= ids.length) return
      const [item] = ids.splice(idx, 1)
      if (!item) return
      ids.splice(next, 0, item)
      setOptimisticOrder(ids)
      reorder.mutate(ids)
    },
    [linkFolders, reorder],
  )

  // Filter links by the active personal link folder (`null` = default Personal tab).
  const filter = useMemo(
    () => ({
      links: true as const,
      linkFolderId: activeFolderId ?? null,
    }),
    [activeFolderId],
  )
  const list = useNoteList(filter, false)

  // Keep previous folder's rows for the ~5ms while SQLite resolves the newly selected folder,
  // eliminating vertical collapse / flash when switching tabs.
  const settledItemsRef = useRef<NoteSummary[]>([])
  if (!list.pending) settledItemsRef.current = list.pickable
  const folderItems = list.pending ? settledItemsRef.current : list.pickable

  // Search across ALL links regardless of active personal folder tab (Figma `Links · 04 — Search`).
  // Combines exact FTS5 + substring matches first, then on-device semantic meaning matches.
  const allLinksFilter = useMemo(() => ({ links: true as const }), [])
  const searchQuery = useSearch(query, allLinksFilter, 100)
  const similarLinksQuery = useSimilarLinks(query)
  const allList = useNoteList(allLinksFilter, false)
  const { searchResults, semanticOnlyIds } = useMemo(() => {
    if (!query) {
      return { searchResults: [] as NoteSummary[], semanticOnlyIds: new Set<string>() }
    }
    const qLower = query.toLocaleLowerCase()
    const byId = new Map<string, NoteSummary>()
    for (const hit of searchQuery.data ?? []) byId.set(hit.note.id, hit.note)
    for (const item of allList.pickable) {
      if (byId.has(item.id)) continue
      const linkFolderName = item.linkFolderId
        ? (linkFolderById.get(item.linkFolderId)?.name ?? '')
        : t('links.personalTab')
      const sidebarFolderNames = (item.folderIds ?? (item.folderId ? [item.folderId] : []))
        .map((id) => sidebarFolderById.get(id)?.name ?? '')
        .filter(Boolean)
        .join(' ')
      if (
        item.title.toLocaleLowerCase().includes(qLower) ||
        item.excerpt.toLocaleLowerCase().includes(qLower) ||
        (item.url ?? '').toLocaleLowerCase().includes(qLower) ||
        linkFolderName.toLocaleLowerCase().includes(qLower) ||
        sidebarFolderNames.toLocaleLowerCase().includes(qLower)
      ) {
        byId.set(item.id, item)
      }
    }
    const semanticOnly = new Set<string>()
    for (const item of similarLinksQuery.data ?? []) {
      if (byId.has(item.id)) continue
      byId.set(item.id, item)
      semanticOnly.add(item.id)
    }
    return { searchResults: [...byId.values()], semanticOnlyIds: semanticOnly }
  }, [
    query,
    searchQuery.data,
    similarLinksQuery.data,
    allList.pickable,
    linkFolderById,
    sidebarFolderById,
    t,
  ])

  const displayedNotes = query ? searchResults : folderItems
  const totalLinksCount = counts?.links ?? allList.pickable.length

  const selectFolder = useCallback(
    (folderId: string | undefined) => {
      navigate(folderId ? { kind: 'links', folder: folderId } : { kind: 'links' }, {
        replace: true,
      })
    },
    [navigate],
  )

  const highlightRecent = useCallback((id: string) => {
    setRecentId(id)
    setTimeout(() => setRecentId((cur) => (cur === id ? null : cur)), 2400)
  }, [])

  // Paste any URL while viewing Links to save directly into the active personal Link Folder.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.closest('[contenteditable="true"]'))
      ) {
        return
      }
      const raw = e.clipboardData?.getData('text/plain') ?? ''
      const url = standaloneUrl(raw)
      if (!url) return
      e.preventDefault()
      void (async () => {
        try {
          const existing = await findLinkNote(driver, url)
          if (existing) {
            const folderLabel = existing.linkFolderId
              ? (linkFolderById.get(existing.linkFolderId)?.name ?? t('links.personalTab'))
              : t('links.personalTab')
            toast(t('links.already', { path: folderLabel }))
            highlightRecent(existing.id)
            return
          }
          const preview = await links.get(url, linkFetcher()).catch(() => null)
          const cleaned = cleanUrl(url)
          const md = linkMarkdown(
            {
              url: cleaned,
              title: preview?.title?.trim() || linkHost(url) || url,
              description: preview?.description?.trim() || undefined,
            },
            { pageText: t('links.pageText') },
          )
          const created = await repo.createNote({ content: md, folderId: null })
          if (activeFolderId) await repo.setNoteLinkFolder(created.id, activeFolderId)
          await invalidate()
          // Pull full page description + readable page info under the hood for semantic & FTS search.
          enrichLinkNoteInBackground({
            noteId: created.id,
            url: cleaned,
            repo,
            links,
            invalidate,
            pageTextLabel: t('links.pageText'),
          })
          highlightRecent(created.id)
          const folderLabel = activeFolder?.name ?? t('links.personalTab')
          toast(t('links.linkAddedTo', { folder: folderLabel }), {
            action: {
              label: t('common.undo'),
              onClick: () => void repo.deleteNote(created.id).then(invalidate),
            },
          })
        } catch (err) {
          toast.error(errorMessage(err))
        }
      })()
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [
    driver,
    repo,
    links,
    activeFolderId,
    activeFolder,
    linkFolderById,
    invalidate,
    highlightRecent,
    t,
  ])

  // Close empty search smoothly when clicking outside.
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
    warmSemantic()
    setTimeout(() => searchInputRef.current?.focus(), 60)
  }

  const closeSearch = () => {
    setQueryText('')
    setSearchOpen(false)
  }

  const showModuleEmpty =
    !query && !activeFolderId && !list.pending && totalLinksCount === 0 && linkFolders.length === 0
  const showFolderEmpty = !query && !list.pending && displayedNotes.length === 0 && !showModuleEmpty
  const showSearchEmpty =
    Boolean(query) &&
    !searchQuery.isPending &&
    !similarLinksQuery.isFetching &&
    displayedNotes.length === 0

  // Domain grouping in folder view (matching Figma `1594:155275`: lead link + "N more v" pill).
  const [expandedDomains, setExpandedDomains] = useState<Set<string>>(() => new Set())
  const folderScopeKey = activeFolderId ?? '__personal__'

  const toggleDomainGroup = useCallback(
    (domain: string) => {
      const k = `${folderScopeKey}:${domain}`
      setExpandedDomains((prev) => {
        const next = new Set(prev)
        if (next.has(k)) next.delete(k)
        else next.add(k)
        return next
      })
    },
    [folderScopeKey],
  )

  const domainGroups = useMemo(() => {
    if (query) return null
    const groups: { key: string; lead: NoteSummary; rest: NoteSummary[] }[] = []
    const byKey = new Map<string, { key: string; lead: NoteSummary; rest: NoteSummary[] }>()
    for (const note of displayedNotes) {
      const host = (linkHost(note.url ?? '') || '').toLowerCase()
      const key = host || note.id
      const existing = byKey.get(key)
      if (existing) {
        existing.rest.push(note)
      } else {
        const g = { key, lead: note, rest: [] }
        byKey.set(key, g)
        groups.push(g)
      }
    }
    return groups
  }, [displayedNotes, query])

  // iOS-style long-press preview ("Peek") state with hover preloading and automatic disposal.
  const loadPreview = useLoadPreview()
  const [peekTarget, setPeekTarget] = useState<{
    note: NoteSummary
    linkFolderName: string
    sidebarFolderNames: string[]
  } | null>(null)
  const [peekOpen, setPeekOpen] = useState(false)
  const [peekReadyUrl, setPeekReadyUrl] = useState<string | null>(null)
  const peekOpenRef = useRef(false)
  const peekCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoverPreloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const disposeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoveredUrlRef = useRef<string | null>(null)
  const preloadedUrlRef = useRef<string | null>(null)

  // Listen for native peek load completion and keep preloaded state synced when the main window blurs/resizes.
  useEffect(() => {
    const api = platform.linkPeek
    if (!api) return
    let unlisten: (() => void) | undefined
    let active = true
    const resetPreload = () => {
      preloadedUrlRef.current = null
      setPeekReadyUrl(null)
    }
    window.addEventListener('blur', resetPreload)
    window.addEventListener('resize', resetPreload)
    void api
      .onReady((readyUrl) => {
        if (active) setPeekReadyUrl(readyUrl)
      })
      .then((fn) => {
        if (active) unlisten = fn
        else fn()
      })
      .catch(() => undefined)
    return () => {
      active = false
      window.removeEventListener('blur', resetPreload)
      window.removeEventListener('resize', resetPreload)
      unlisten?.()
    }
  }, [])

  const scheduleDispose = useCallback(() => {
    if (disposeTimer.current) clearTimeout(disposeTimer.current)
    disposeTimer.current = setTimeout(() => {
      disposeTimer.current = null
      if (!peekOpenRef.current && !hoveredUrlRef.current) {
        preloadedUrlRef.current = null
        setPeekReadyUrl(null)
        void platform.linkPeek?.dispose().catch(() => undefined)
      }
    }, 1500)
  }, [])

  const triggerPreload = useCallback(
    (url: string) => {
      if (!url || !/^https?:\/\//i.test(url)) return
      if (useLlm.getState().localOnly) return
      if (platform.linkPeek) {
        if (preloadedUrlRef.current === url) return
        preloadedUrlRef.current = url
        setPeekReadyUrl((cur) => (cur === url ? cur : null))
        const rect = estimatePeekViewportRect()
        void platform.linkPeek
          .preload(url, rect)
          .then((alreadyReady) => {
            if (alreadyReady) setPeekReadyUrl(url)
          })
          .catch((err) => {
            preloadedUrlRef.current = null
            console.warn('[link-peek] preload failed:', err)
          })
      } else {
        // Web fallback: warm OG metadata + hero image cache on hover.
        void loadPreview(url)
          .then((p) => {
            if (p?.image) {
              const img = new Image()
              img.referrerPolicy = 'no-referrer'
              img.src = p.image
            }
          })
          .catch(() => undefined)
      }
    },
    [loadPreview],
  )

  const handleHoverStart = useCallback(
    (url: string) => {
      if (!url) return
      hoveredUrlRef.current = url
      if (disposeTimer.current) {
        clearTimeout(disposeTimer.current)
        disposeTimer.current = null
      }
      if (hoverPreloadTimer.current) clearTimeout(hoverPreloadTimer.current)
      hoverPreloadTimer.current = setTimeout(() => {
        hoverPreloadTimer.current = null
        if (hoveredUrlRef.current === url && !peekOpenRef.current) {
          triggerPreload(url)
        }
      }, 140)
    },
    [triggerPreload],
  )

  const handleHoverEnd = useCallback(
    (url: string) => {
      if (hoverPreloadTimer.current) {
        clearTimeout(hoverPreloadTimer.current)
        hoverPreloadTimer.current = null
      }
      if (hoveredUrlRef.current === url) hoveredUrlRef.current = null
      if (!peekOpenRef.current && !hoveredUrlRef.current) {
        scheduleDispose()
      }
    },
    [scheduleDispose],
  )

  const handlePressPreload = useCallback(
    (url: string) => {
      if (!url) return
      if (disposeTimer.current) {
        clearTimeout(disposeTimer.current)
        disposeTimer.current = null
      }
      if (hoverPreloadTimer.current) {
        clearTimeout(hoverPreloadTimer.current)
        hoverPreloadTimer.current = null
      }
      triggerPreload(url)
    },
    [triggerPreload],
  )

  const handlePeekStart = useCallback(
    (payload: { note: NoteSummary; linkFolderName: string; sidebarFolderNames: string[] }) => {
      if (peekCloseTimer.current) {
        clearTimeout(peekCloseTimer.current)
        peekCloseTimer.current = null
      }
      if (disposeTimer.current) {
        clearTimeout(disposeTimer.current)
        disposeTimer.current = null
      }
      peekOpenRef.current = true
      setPeekTarget(payload)
      setPeekOpen(true)
    },
    [],
  )

  const handlePeekEnd = useCallback(() => {
    peekOpenRef.current = false
    void platform.linkPeek?.hide().catch(() => undefined)
    setPeekOpen(false)
    if (peekCloseTimer.current) clearTimeout(peekCloseTimer.current)
    peekCloseTimer.current = setTimeout(() => {
      setPeekTarget(null)
      peekCloseTimer.current = null
    }, 160)
    if (!hoveredUrlRef.current) {
      scheduleDispose()
    }
  }, [scheduleDispose])

  useEffect(
    () => () => {
      if (peekCloseTimer.current) clearTimeout(peekCloseTimer.current)
      if (hoverPreloadTimer.current) clearTimeout(hoverPreloadTimer.current)
      if (disposeTimer.current) clearTimeout(disposeTimer.current)
      void platform.linkPeek?.dispose().catch(() => undefined)
    },
    [],
  )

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
          <p className="text-sm font-normal leading-5 text-muted-foreground">
            {t('links.subtitle')}
          </p>
        </div>

        {/* Smoothly expanding search box anchored right */}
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
                  aria-label={t('links.searchPlaceholder')}
                  className={cn(
                    'flex shrink-0 items-center justify-center text-muted-foreground transition-colors',
                    searchOpen ? 'size-4 cursor-default' : 'size-9 hover:text-foreground',
                  )}
                >
                  <SearchIcon className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('links.searchPlaceholder')}</TooltipContent>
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
              placeholder={t('links.searchPlaceholder')}
              aria-label={t('links.searchPlaceholder')}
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
      </header>

      {/* Toolbar: Single-row personal link folder nav + Add link */}
      {!showModuleEmpty ? (
        <div className="mt-7 flex h-8 items-center justify-between gap-4">
          <div ref={tabRowRef} className="flex h-8 min-w-0 flex-1 flex-nowrap items-center gap-0.5">
            <button
              type="button"
              onClick={() => selectFolder(undefined)}
              className={cn(
                'inline-flex h-8 shrink-0 items-center rounded-sm px-3 text-sm font-medium leading-5 whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring',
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
              const isDraggingThis = dragState?.id === f.id
              const showDropBefore =
                dragState !== null &&
                dragState.dropIndex === index &&
                dragState.id !== f.id &&
                visibleTabs[index - 1]?.id !== dragState.id
              const tabIdx = linkFolders.findIndex((x) => x.id === f.id)
              const canLeft = tabIdx > 0
              const canRight = tabIdx >= 0 && tabIdx < linkFolders.length - 1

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
                <div key={f.id} className="relative flex shrink-0 items-center">
                  {showDropBefore ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -left-[2px] top-1 z-10 h-6 w-0.5 rounded-full bg-brand"
                    />
                  ) : null}
                  <ContextMenu>
                    <ContextMenuTrigger asChild>
                      <button
                        ref={(el) => {
                          if (el) tabButtonRefs.current.set(f.id, el)
                          else tabButtonRefs.current.delete(f.id)
                        }}
                        type="button"
                        onPointerDown={(e) => handleTabPointerDown(e, f)}
                        onClick={() => {
                          if (suppressClickRef.current) return
                          selectFolder(f.id)
                        }}
                        onDoubleClick={() => setRenamingId(f.id)}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'inline-flex h-8 max-w-44 shrink-0 cursor-pointer items-center gap-1 rounded-sm px-3 text-sm font-medium leading-5 whitespace-nowrap select-none transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring',
                          active
                            ? 'bg-subtle-hover text-foreground'
                            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                          isDraggingThis && 'opacity-40',
                        )}
                      >
                        <span className="truncate">{f.name}</span>
                      </button>
                    </ContextMenuTrigger>
                    <ContextMenuContent className="w-[220px] rounded-lg p-1 shadow-float">
                      <ContextMenuItem
                        onSelect={() => setTimeout(() => setRenamingId(f.id), 0)}
                        className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
                      >
                        <SquarePen className="size-4 text-muted-foreground" />
                        {t('links.renameFolder')}
                      </ContextMenuItem>
                      <ContextMenuItem
                        disabled={!canLeft}
                        onSelect={() => moveTabBy(f.id, -1)}
                        className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
                      >
                        <ArrowLeft className="size-4 text-muted-foreground" />
                        {t('links.moveLeft')}
                      </ContextMenuItem>
                      <ContextMenuItem
                        disabled={!canRight}
                        onSelect={() => moveTabBy(f.id, 1)}
                        className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
                      >
                        <ArrowRight className="size-4 text-muted-foreground" />
                        {t('links.moveRight')}
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem
                        destructive
                        onSelect={() => setDeleteTarget(f)}
                        className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
                      >
                        <TrashIcon className="size-4" />
                        {t('links.deleteFolder')}
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                </div>
              )
            })}

            {/* Drop indicator at the end of the visible tabs */}
            {dragState !== null &&
            dragState.dropIndex === visibleTabs.length &&
            visibleTabs[visibleTabs.length - 1]?.id !== dragState.id ? (
              <span
                aria-hidden="true"
                className="pointer-events-none h-6 w-0.5 shrink-0 rounded-full bg-brand"
              />
            ) : null}

            {overflowTabs.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-sm px-3 text-sm font-medium leading-5 whitespace-nowrap text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <span>{t('links.moreFolders', { count: overflowTabs.length })}</span>
                    <ChevronDownIcon className="size-4" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="w-[200px] rounded-lg p-1 shadow-float"
                >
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
                const created = await create.mutateAsync(name)
                selectFolder(created.id)
                toast(t('links.folderCreated'))
              }}
            >
              <button
                type="button"
                aria-label={t('links.newFolder')}
                className="flex size-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <PlusIcon className="size-4" />
              </button>
            </NewFolderPopover>
          </div>

          <AddLinkPopover
            open={addOpen}
            onOpenChange={setAddOpen}
            defaultLinkFolderId={activeFolderId ?? null}
            linkFolders={linkFolders}
            sidebarFolders={sidebarFolders}
            onCreateLinkFolder={(name) => create.mutateAsync(name)}
            onAdded={(noteId, linkFolderId) => {
              if ((activeFolderId ?? null) !== linkFolderId) {
                selectFolder(linkFolderId ?? undefined)
              }
              highlightRecent(noteId)
            }}
          >
            <Button
              size="sm"
              className="h-8 shrink-0 gap-1.5 rounded-sm px-3 text-[13px] font-medium"
            >
              <PlusIcon className="size-4" />
              {t('links.addLink')}
            </Button>
          </AddLinkPopover>
        </div>
      ) : null}

      {/* Floating dragged tab pill matching Figma `1470:150863` (-2deg rotation, shadow-float) */}
      {dragState
        ? createPortal(
            <div
              aria-hidden="true"
              style={{
                position: 'fixed',
                left: dragState.x - dragState.offsetX,
                top: dragState.y - dragState.offsetY,
                zIndex: 60,
              }}
              className={cn(
                'pointer-events-none inline-flex h-8 max-w-44 -rotate-2 items-center rounded-sm border border-border bg-card px-3 text-sm font-medium leading-5 text-foreground shadow-float',
                !reading && "font-['Geist_Variable',var(--ui-font)] [font-feature-settings:normal]",
              )}
            >
              <span className="truncate">{dragState.name}</span>
            </div>,
            document.body,
          )
        : null}

      {/* Content area */}
      <div className="mt-6">
        {showModuleEmpty ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Link2Icon className="size-4" />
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
                  const created = await create.mutateAsync(name)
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
                defaultLinkFolderId={null}
                linkFolders={linkFolders}
                sidebarFolders={sidebarFolders}
                onCreateLinkFolder={(name) => create.mutateAsync(name)}
                onAdded={(noteId) => highlightRecent(noteId)}
              >
                <Button size="sm" className="h-8 gap-1.5 rounded-sm px-3 text-[13px] font-medium">
                  <PlusIcon className="size-4" />
                  {t('links.addLink')}
                </Button>
              </AddLinkPopover>
            </div>
          </div>
        ) : showFolderEmpty ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <FolderIcon className="size-4" />
            </div>
            <h2 className="mt-4 text-base font-semibold leading-6 text-foreground">
              {t('links.emptyFolderTitle')}
            </h2>
            <p className="mt-1 max-w-[372px] text-sm leading-5 text-muted-foreground">
              {t('links.emptyFolderDescription', {
                folder: activeFolder?.name ?? t('links.personalTab'),
              })}
            </p>
            <div className="mt-4">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setAddOpen(true)}
                className="h-8 gap-1.5 rounded-sm px-3 text-[13px] font-medium"
              >
                <PlusIcon className="size-4" />
                {t('links.addLink')}
              </Button>
            </div>
          </div>
        ) : showSearchEmpty ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <SearchIcon className="size-4" />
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
                <CloseIcon className="size-4" />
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
              {domainGroups
                ? domainGroups.map((group) => {
                    const expanded = expandedDomains.has(`${folderScopeKey}:${group.key}`)
                    const renderRow = (
                      note: NoteSummary,
                      opts?: { extraCount?: number; nested?: boolean },
                    ) => {
                      const linkFolderName = note.linkFolderId
                        ? (linkFolderById.get(note.linkFolderId)?.name ?? t('links.personalTab'))
                        : t('links.personalTab')
                      const attachedIds = note.folderIds ?? (note.folderId ? [note.folderId] : [])
                      const sidebarFolderNames = attachedIds
                        .map((id) => sidebarFolderById.get(id)?.name)
                        .filter((n): n is string => Boolean(n))
                      return (
                        <BookmarkRow
                          key={note.id}
                          note={note}
                          query={query}
                          linkFolderName={linkFolderName}
                          sidebarFolderNames={sidebarFolderNames}
                          linkFolders={linkFolders}
                          sidebarFolders={sidebarFolders}
                          onCreateLinkFolder={(name) => create.mutateAsync(name)}
                          onAssignLinkFolder={(noteId, lfId) =>
                            assign.mutateAsync({ noteId, linkFolderId: lfId })
                          }
                          highlighted={note.id === recentId}
                          groupCount={opts?.extraCount}
                          groupExpanded={opts?.extraCount ? expanded : undefined}
                          onToggleGroup={
                            opts?.extraCount ? () => toggleDomainGroup(group.key) : undefined
                          }
                          nested={opts?.nested}
                          onPeekStart={() =>
                            handlePeekStart({ note, linkFolderName, sidebarFolderNames })
                          }
                          onPeekEnd={handlePeekEnd}
                          onHoverStart={handleHoverStart}
                          onHoverEnd={handleHoverEnd}
                          onPressPreload={handlePressPreload}
                        />
                      )
                    }

                    return (
                      <li key={group.key} className="list-none">
                        {renderRow(group.lead, { extraCount: group.rest.length })}
                        {group.rest.length > 0 && expanded ? (
                          <ul className="mt-0.5 ml-3 flex flex-col gap-0.5 border-l border-border/70 pl-3">
                            {group.rest.map((child) => (
                              <li key={child.id} className="list-none">
                                {renderRow(child, { nested: true })}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </li>
                    )
                  })
                : displayedNotes.map((note) => {
                    const linkFolderName = note.linkFolderId
                      ? (linkFolderById.get(note.linkFolderId)?.name ?? t('links.personalTab'))
                      : t('links.personalTab')
                    const attachedIds = note.folderIds ?? (note.folderId ? [note.folderId] : [])
                    const sidebarFolderNames = attachedIds
                      .map((id) => sidebarFolderById.get(id)?.name)
                      .filter((n): n is string => Boolean(n))
                    return (
                      <li key={note.id} className="list-none">
                        <BookmarkRow
                          note={note}
                          query={query}
                          linkFolderName={linkFolderName}
                          sidebarFolderNames={sidebarFolderNames}
                          linkFolders={linkFolders}
                          sidebarFolders={sidebarFolders}
                          onCreateLinkFolder={(name) => create.mutateAsync(name)}
                          onAssignLinkFolder={(noteId, lfId) =>
                            assign.mutateAsync({ noteId, linkFolderId: lfId })
                          }
                          highlighted={note.id === recentId}
                          semanticMatch={semanticOnlyIds.has(note.id)}
                          onPeekStart={() =>
                            handlePeekStart({ note, linkFolderName, sidebarFolderNames })
                          }
                          onPeekEnd={handlePeekEnd}
                          onHoverStart={handleHoverStart}
                          onHoverEnd={handleHoverEnd}
                          onPressPreload={handlePressPreload}
                        />
                      </li>
                    )
                  })}
            </ul>
            {!query ? <div ref={list.sentinel} aria-hidden className="h-px" /> : null}
            {peekTarget ? (
              <LinkPeekOverlay
                note={peekTarget.note}
                linkFolderName={peekTarget.linkFolderName}
                sidebarFolderNames={peekTarget.sidebarFolderNames}
                open={peekOpen}
                reading={reading}
                readyUrl={peekReadyUrl}
                onReadyUrl={setPeekReadyUrl}
              />
            ) : null}
          </>
        )}
      </div>

      {/* Delete personal link folder confirm dialog */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={t('links.deleteFolderTitle', { name: deleteTarget?.name ?? '' })}
        description={
          (deleteTarget?.linkCount ?? 0) > 0
            ? t('links.deleteFolderBody', { count: deleteTarget?.linkCount ?? 0 })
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
            await remove.mutateAsync(target.id)
            if (activeFolderId === target.id) selectFolder(undefined)
          } catch (err) {
            toast.error(errorMessage(err))
          }
        }}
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

/**
 * Custom Figma-styled dropdown picker for personal Link Folders (`1470:123807` + `1470:123559`),
 * with inline "+ New folder…" creation.
 */
function PersonalFolderSelect({
  id,
  value,
  folders,
  disabled,
  onChange,
  onCreateFolder,
}: {
  id: string
  value: string | null
  folders: LinkFolder[]
  disabled?: boolean
  onChange: (next: string | null) => void
  onCreateFolder?: (name: string) => Promise<LinkFolder>
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)

  const currentLabel = value
    ? (folders.find((f) => f.id === value)?.name ?? t('links.personalTab'))
    : t('links.personalTab')

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) {
      setCreating(false)
      setNewName('')
    }
  }

  const createAndSelect = async () => {
    const clean = newName.trim()
    if (!clean || !onCreateFolder || busy) return
    setBusy(true)
    try {
      const created = await onCreateFolder(clean)
      onChange(created.id)
      handleOpenChange(false)
      toast(t('links.folderCreated'))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-expanded={open}
          className={cn(
            'flex h-10 w-full items-center justify-between gap-2 rounded-sm border bg-card px-3 text-left text-sm leading-5 text-foreground outline-none transition-colors disabled:opacity-60',
            open ? 'border-ring' : 'border-input focus-visible:border-ring',
          )}
        >
          <span className="truncate">{currentLabel}</span>
          <ChevronDownIcon
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
              open && 'rotate-180',
            )}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        data-select-popover
        className="z-[60] w-[var(--radix-popover-trigger-width)] rounded-lg border border-border bg-popover p-1 shadow-float"
      >
        <div className="max-h-56 overflow-y-auto">
          <button
            type="button"
            onClick={() => {
              onChange(null)
              handleOpenChange(false)
            }}
            className={cn(
              'flex h-[34px] w-full items-center gap-2.5 rounded-sm px-2 text-left text-sm font-medium leading-5 text-foreground transition-colors hover:bg-accent',
              value === null && 'bg-accent',
            )}
          >
            <FolderIcon
              className={cn(
                'size-4 shrink-0',
                value === null ? 'text-foreground' : 'text-muted-foreground',
              )}
            />
            <span className="min-w-0 flex-1 truncate">{t('links.personalTab')}</span>
            {value === null ? <CheckIcon className="size-4 shrink-0 text-foreground" /> : null}
          </button>

          {folders.map((f) => {
            const active = value === f.id
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  onChange(f.id)
                  handleOpenChange(false)
                }}
                className={cn(
                  'flex h-[34px] w-full items-center gap-2.5 rounded-sm px-2 text-left text-sm font-medium leading-5 text-foreground transition-colors hover:bg-accent',
                  active && 'bg-accent',
                )}
              >
                <FolderIcon
                  className={cn(
                    'size-4 shrink-0',
                    active ? 'text-foreground' : 'text-muted-foreground',
                  )}
                />
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                {active ? <CheckIcon className="size-4 shrink-0 text-foreground" /> : null}
              </button>
            )
          })}

          {onCreateFolder ? (
            creating ? (
              <div className="p-1">
                <input
                  // biome-ignore lint/a11y/noAutofocus: explicit inline new folder input
                  autoFocus
                  value={newName}
                  disabled={busy}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      e.stopPropagation()
                      void createAndSelect()
                    }
                    if (e.key === 'Escape') {
                      e.stopPropagation()
                      setCreating(false)
                      setNewName('')
                    }
                  }}
                  placeholder={t('links.folderNamePlaceholder')}
                  className="h-9 w-full rounded-sm border border-ring bg-card px-2.5 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="flex h-[34px] w-full items-center gap-2.5 rounded-sm px-2 text-left text-sm font-medium leading-5 text-foreground transition-colors hover:bg-accent"
              >
                <PlusIcon className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{t('links.newFolderEllipsis')}</span>
              </button>
            )
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * Custom Figma-styled multi-select dropdown picker for attaching a link to one or more sidebar
 * note folders (matches Figma `1519:107141` multi-select picker).
 */
function SidebarFoldersMultiSelect({
  id,
  values,
  folders,
  disabled,
  onChange,
}: {
  id: string
  values: string[]
  folders: Folder[]
  disabled?: boolean
  onChange: (next: string[]) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')

  const writableFolders = useMemo(
    () => folderTree(folders.filter((f) => f.access !== 'view')),
    [folders],
  )
  const filteredFolders = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    if (!q) return writableFolders
    return writableFolders.filter(({ folder: f }) => f.name.toLocaleLowerCase().includes(q))
  }, [writableFolders, search])

  const selectedSet = useMemo(() => new Set(values), [values])
  const selectedNames = useMemo(
    () =>
      values
        .map((fid) => folders.find((f) => f.id === fid)?.name)
        .filter((n): n is string => Boolean(n)),
    [values, folders],
  )
  const currentLabel = selectedNames.length
    ? selectedNames.join(', ')
    : t('links.sidebarFolderNone')

  const toggle = (fid: string) => {
    const next = selectedSet.has(fid) ? values.filter((x) => x !== fid) : [...values, fid]
    onChange(next)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setSearch('')
      }}
    >
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-expanded={open}
          title={currentLabel}
          className={cn(
            'flex h-10 w-full items-center justify-between gap-2 rounded-sm border bg-card px-3 text-left text-sm leading-5 outline-none transition-colors disabled:opacity-60',
            open ? 'border-ring' : 'border-input focus-visible:border-ring',
            selectedNames.length > 0 ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          <span className="truncate">{currentLabel}</span>
          <ChevronDownIcon
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
              open && 'rotate-180',
            )}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        data-select-popover
        className="z-[60] w-[var(--radix-popover-trigger-width)] rounded-lg border border-border bg-popover p-0 shadow-float"
      >
        {writableFolders.length > 5 ? (
          <div className="p-2 pb-1">
            <div className="flex h-9 items-center gap-2 rounded-sm border border-input bg-card px-2.5 transition-colors focus-within:border-ring">
              <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('skills.findProject')}
                className="min-w-0 flex-1 bg-transparent text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground"
              />
            </div>
          </div>
        ) : null}

        <div className="max-h-52 overflow-y-auto p-1">
          {filteredFolders.map(({ folder: f, depth }) => {
            const active = selectedSet.has(f.id)
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => toggle(f.id)}
                style={{ paddingLeft: `${8 + (search.trim() ? 0 : depth * 12)}px` }}
                className={cn(
                  'flex h-[34px] w-full items-center gap-2.5 rounded-sm pr-2 text-left text-sm font-medium leading-5 text-foreground transition-colors hover:bg-accent',
                  active && 'bg-accent/70',
                )}
              >
                <FolderIcon
                  className={cn(
                    'size-4 shrink-0',
                    active ? 'text-foreground' : 'text-muted-foreground',
                  )}
                />
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                {f.shared ? (
                  <SharedFolder className="size-3.5 shrink-0 text-muted-foreground" />
                ) : null}
                {active ? <CheckIcon className="size-4 shrink-0 text-foreground" /> : null}
              </button>
            )
          })}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border px-2.5 py-2 text-xs text-muted-foreground">
          <span>{t('links.multiSelectHint')}</span>
          {values.length > 0 ? (
            <button
              type="button"
              onClick={() => onChange([])}
              className="shrink-0 font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {t('links.sidebarFolderNone')}
            </button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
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
            className={FIELD_CLASS}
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
  defaultLinkFolderId,
  linkFolders,
  sidebarFolders,
  onCreateLinkFolder,
  onAdded,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultLinkFolderId: string | null
  linkFolders: LinkFolder[]
  sidebarFolders: Folder[]
  onCreateLinkFolder: (name: string) => Promise<LinkFolder>
  onAdded: (noteId: string, linkFolderId: string | null) => void
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const { driver, repo, links } = useDb()
  const invalidate = useInvalidateNotes()
  const [urlInput, setUrlInput] = useState('')
  const [titleInput, setTitleInput] = useState('')
  const [titleTouched, setTitleTouched] = useState(false)
  const [linkFolderId, setLinkFolderId] = useState<string | null>(defaultLinkFolderId)
  const [sidebarFolderIds, setSidebarFolderIds] = useState<string[]>([])
  const [descInput, setDescInput] = useState('')
  const [descTouched, setDescTouched] = useState(false)
  const [fetchState, setFetchState] = useState<
    { kind: 'idle' } | { kind: 'fetching' } | { kind: 'done'; url: string; title: string }
  >({ kind: 'idle' })
  const [busy, setBusy] = useState(false)
  const urlRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setUrlInput('')
    setTitleInput('')
    setTitleTouched(false)
    setLinkFolderId(defaultLinkFolderId)
    setSidebarFolderIds([])
    setDescInput('')
    setDescTouched(false)
    setFetchState({ kind: 'idle' })
    requestAnimationFrame(() => urlRef.current?.focus())
  }, [open, defaultLinkFolderId])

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
          if (!descTouched && preview?.description?.trim()) {
            setDescInput(preview.description.trim())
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
  }, [open, urlInput, links, titleTouched, descTouched])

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
        onAdded(existing.id, existing.linkFolderId)
        const existingFolder = existing.linkFolderId
          ? linkFolders.find((f) => f.id === existing.linkFolderId)?.name
          : undefined
        toast(t('links.already', { path: existingFolder ?? t('links.personalTab') }))
        return
      }
      const cleaned = cleanUrl(valid)
      const md = linkMarkdown(
        {
          url: cleaned,
          title: titleInput.trim() || linkHost(valid) || valid,
          description: descInput.trim() || undefined,
        },
        { pageText: t('links.pageText') },
      )
      const created = await repo.createNote({
        content: md,
        folderId: sidebarFolderIds[0] ?? null,
      })
      if (sidebarFolderIds.length > 0) await repo.setNoteFolders(created.id, sidebarFolderIds)
      if (linkFolderId) await repo.setNoteLinkFolder(created.id, linkFolderId)
      await invalidate()
      // Always pull full page description + readable page info under the hood for search & embeddings.
      enrichLinkNoteInBackground({
        noteId: created.id,
        url: cleaned,
        repo,
        links,
        invalidate,
        pageTextLabel: t('links.pageText'),
      })
      onOpenChange(false)
      onAdded(created.id, linkFolderId)
      const folderLabel = linkFolderId
        ? (linkFolders.find((f) => f.id === linkFolderId)?.name ?? t('links.personalTab'))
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
      <PopoverContent
        align="end"
        onInteractOutside={(e) => {
          const target = e.target as Element | null
          if (target?.closest('[data-select-popover]')) e.preventDefault()
        }}
        className="w-[340px] rounded-lg p-0 shadow-float"
      >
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
              <div className={FIELD_WRAP_CLASS}>
                <Link2Icon className="size-4 shrink-0 text-muted-foreground" />
                <input
                  id="add-link-url"
                  ref={urlRef}
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder={t('links.urlPlaceholder')}
                  inputMode="url"
                  className="min-w-0 flex-1 bg-transparent text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground"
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
                <CheckIcon className="size-4 shrink-0 text-success" />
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
                className={FIELD_CLASS}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="add-link-folder"
                className="text-xs font-medium leading-4 text-muted-foreground"
              >
                {t('links.folderLabel')}
              </label>
              <PersonalFolderSelect
                id="add-link-folder"
                value={linkFolderId}
                folders={linkFolders}
                onChange={setLinkFolderId}
                onCreateFolder={onCreateLinkFolder}
              />
            </div>

            {sidebarFolders.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="add-link-sidebar-folder"
                  className="text-xs font-medium leading-4 text-muted-foreground"
                >
                  {t('links.sidebarFolderLabel')}
                </label>
                <SidebarFoldersMultiSelect
                  id="add-link-sidebar-folder"
                  values={sidebarFolderIds}
                  folders={sidebarFolders}
                  onChange={setSidebarFolderIds}
                />
              </div>
            ) : null}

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
                onChange={(e) => {
                  setDescTouched(true)
                  setDescInput(e.target.value)
                }}
                placeholder={t('links.descriptionPlaceholder')}
                className={FIELD_CLASS}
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
  query,
  linkFolderName,
  sidebarFolderNames,
  linkFolders,
  sidebarFolders,
  onCreateLinkFolder,
  onAssignLinkFolder,
  highlighted,
  semanticMatch = false,
  groupCount = 0,
  groupExpanded = false,
  onToggleGroup,
  nested = false,
  onPeekStart,
  onPeekEnd,
  onHoverStart,
  onHoverEnd,
  onPressPreload,
}: {
  note: NoteSummary
  query: string
  linkFolderName: string
  sidebarFolderNames: string[]
  linkFolders: LinkFolder[]
  sidebarFolders: Folder[]
  onCreateLinkFolder: (name: string) => Promise<LinkFolder>
  onAssignLinkFolder: (noteId: string, linkFolderId: string | null) => Promise<void>
  highlighted: boolean
  semanticMatch?: boolean
  groupCount?: number
  groupExpanded?: boolean
  onToggleGroup?: () => void
  nested?: boolean
  onPeekStart: () => void
  onPeekEnd: () => void
  onHoverStart: (url: string) => void
  onHoverEnd: (url: string) => void
  onPressPreload: (url: string) => void
}) {
  const { t } = useTranslation()
  const navigate = useUi((s) => s.navigate)
  const deleteWithUndo = useDeleteWithUndo()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [pressing, setPressing] = useState(false)
  const suppressClickRef = useRef(false)
  const peekCleanupRef = useRef<(() => void) | null>(null)
  const url = note.url ?? ''
  const domain = linkHost(url) || url
  const displayTitle = note.title || domain
  const showInlineDomain =
    Boolean(domain) && displayTitle.trim().toLowerCase() !== domain.trim().toLowerCase()

  useEffect(
    () => () => {
      peekCleanupRef.current?.()
    },
    [],
  )

  const handleRowPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || settingsOpen) return
    peekCleanupRef.current?.()
    // Give the page an immediate 260ms head start even if the user didn't hover first.
    if (url) onPressPreload(url)
    const target = e.currentTarget
    const pointerId = e.pointerId
    const startX = e.clientX
    const startY = e.clientY
    let peeked = false

    const timer = setTimeout(() => {
      peeked = true
      suppressClickRef.current = true
      try {
        target.setPointerCapture(pointerId)
      } catch {
        // Ignore if pointer already ended.
      }
      setPressing(true)
      onPeekStart()
    }, 260)

    const cleanup = () => {
      clearTimeout(timer)
      target.removeEventListener('lostpointercapture', onLostCapture)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      window.removeEventListener('blur', onEnd)
      window.removeEventListener('keydown', onKey)
      peekCleanupRef.current = null
    }

    const onMove = (ev: PointerEvent) => {
      if (peeked) {
        // Safety net: if pointerup was missed by the OS, any pointer motion with no button down closes peek.
        if (ev.buttons === 0) onEnd()
        return
      }
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 8) {
        cleanup()
      }
    }

    const onLostCapture = () => {
      if (peeked) onEnd()
    }

    const onEnd = () => {
      cleanup()
      if (peeked) {
        try {
          if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
        } catch {
          // Ignore.
        }
        setPressing(false)
        onPeekEnd()
        setTimeout(() => {
          suppressClickRef.current = false
        }, 60)
      }
    }

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onEnd()
    }

    target.addEventListener('lostpointercapture', onLostCapture)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
    window.addEventListener('blur', onEnd)
    window.addEventListener('keydown', onKey)
    peekCleanupRef.current = cleanup
  }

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
    <ContextMenu>
      <Popover
        open={settingsOpen}
        onOpenChange={(next) => {
          if (next && suppressClickRef.current) return
          setSettingsOpen(next)
        }}
      >
        <ContextMenuTrigger asChild>
          <div
            className={cn(
              'group flex w-full items-center gap-3 rounded-sm py-2 pr-2 pl-2.5 transition-[background-color,transform] duration-150 hover:bg-accent active:bg-subtle-hover has-[:focus-visible]:bg-accent has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-ring',
              note.excerpt ? 'items-start' : 'min-h-[48px] items-center',
              (settingsOpen || highlighted) && 'bg-accent',
              highlighted && 'ring-1 ring-ring',
              pressing && 'scale-[0.992] bg-subtle-hover',
              nested && 'py-1.5',
            )}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                onPointerEnter={() => {
                  if (url && !settingsOpen) onHoverStart(url)
                }}
                onPointerLeave={() => {
                  if (url) onHoverEnd(url)
                }}
                onPointerDown={handleRowPointerDown}
                onClick={(e) => {
                  if (suppressClickRef.current) {
                    e.preventDefault()
                    e.stopPropagation()
                    return
                  }
                  if (e.metaKey || e.ctrlKey) {
                    e.preventDefault()
                    if (url) void platform.openExternal(url)
                  }
                }}
                onDoubleClick={() => {
                  if (url) void platform.openExternal(url)
                }}
                className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 text-left outline-none select-none"
              >
                {/* Favicon slot (16x24, Figma `1594:155277`) */}
                <span className="flex h-6 w-4 shrink-0 items-center justify-center">
                  <BookmarkFavicon url={url} className="size-4" />
                </span>

                {/* Identity: Title + inline domain, optional full-width description below */}
                <span className="min-w-0 flex-1 py-0.5">
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="min-w-0 truncate text-sm font-normal leading-5 text-foreground">
                      <HighlightMatch text={displayTitle} query={query} />
                    </span>
                    {showInlineDomain ? (
                      <span
                        className="shrink-0 text-sm font-normal leading-5 text-muted-foreground"
                        title={url}
                      >
                        <HighlightMatch text={domain} query={query} />
                      </span>
                    ) : null}
                  </span>
                  {note.excerpt ? (
                    <span className="mt-0.5 block truncate text-[13px] font-normal leading-5 text-muted-foreground">
                      <HighlightMatch text={note.excerpt} query={query} />
                    </span>
                  ) : null}
                </span>
              </button>
            </PopoverTrigger>

            {/* Right controls: optional semantic badge & folder chip in search, "N more v" domain group pill, hover Copy */}
            <div className="flex shrink-0 items-center gap-1.5 self-center">
              {semanticMatch ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      role="img"
                      aria-label={t('links.semanticMatch')}
                      className="inline-flex size-6 items-center justify-center rounded-xs text-muted-foreground"
                    >
                      <Sparkles className="size-3.5" aria-hidden="true" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{t('links.semanticMatch')}</TooltipContent>
                </Tooltip>
              ) : null}
              {query ? (
                <span
                  title={
                    sidebarFolderNames.length
                      ? t('links.attachedToSidebar', { folder: sidebarFolderNames.join(', ') })
                      : linkFolderName
                  }
                  className="hidden max-w-[140px] items-center gap-1.5 rounded-sm px-2 py-1 text-xs font-normal leading-4 text-muted-foreground sm:inline-flex"
                >
                  <FolderIcon className="size-3.5 shrink-0" />
                  <span className="truncate">
                    <HighlightMatch text={linkFolderName} query={query} />
                  </span>
                </span>
              ) : null}

              {groupCount > 0 && onToggleGroup ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onToggleGroup()
                  }}
                  aria-expanded={groupExpanded}
                  className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-sm bg-subtle-hover px-3 text-[13px] font-normal leading-5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <span>{t('links.moreFolders', { count: groupCount })}</span>
                  <ChevronDownIcon
                    className={cn(
                      'size-4 shrink-0 transition-transform duration-150',
                      groupExpanded && 'rotate-180',
                    )}
                  />
                </button>
              ) : null}

              <div className="flex size-6 shrink-0 items-center justify-center">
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
                      {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{t('links.copyLink')}</TooltipContent>
                </Tooltip>
              </div>
            </div>
          </div>
        </ContextMenuTrigger>

        <BookmarkSettingsPopover
          note={note}
          linkFolders={linkFolders}
          sidebarFolders={sidebarFolders}
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          onCopy={() => void copyUrl()}
          onCreateLinkFolder={onCreateLinkFolder}
          onAssignLinkFolder={onAssignLinkFolder}
        />
      </Popover>

      <ContextMenuContent className="w-[200px] rounded-lg p-1 shadow-float">
        <ContextMenuItem
          onSelect={() => {
            if (url) void platform.openExternal(url)
          }}
          className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
        >
          <ArrowUpRightIcon className="size-4 text-muted-foreground" />
          {t('links.openWebsite')}
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() => void copyUrl()}
          className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
        >
          <CopyIcon className="size-4 text-muted-foreground" />
          {t('links.copyLink')}
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() => navigate({ kind: 'note', id: note.id })}
          className="h-[34px] gap-2.5 rounded-sm px-2 text-sm font-medium"
        >
          <FileText className="size-4 text-muted-foreground" />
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
              <TrashIcon className="size-4" />
              {t('common.delete')}
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  )
}

/**
 * Estimates the exact CSS viewport rectangle that `LinkPeekOverlay` will occupy on desktop so
 * hover-preloaded pages lay out at the exact final dimensions before reveal (zero reflow jump).
 */
function estimatePeekViewportRect(): { x: number; y: number; width: number; height: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 820
  const cardW = Math.min(920, Math.max(280, vw - 48))
  const cardH = Math.min(640, Math.max(260, vh - 72))
  const headerH = 44
  const footerH = 38
  return {
    x: Math.round((vw - cardW) / 2 + 1),
    y: Math.round((vh - cardH) / 2 + headerH + 1),
    width: Math.max(240, Math.round(cardW - 2)),
    height: Math.max(180, Math.round(cardH - headerH - footerH - 2)),
  }
}

/**
 * Extracts readable page text stored inside a link note's `<details>` block (or body text)
 * so the iOS-style long-press Peek card can preview articles and posts immediately.
 */
function extractSavedPageExcerpt(content: string): string {
  const detailsMatch = content.match(/<details\b[^>]*>[\s\S]*?<\/summary>([\s\S]*?)<\/details>/i)
  const raw = detailsMatch?.[1] ?? ''
  if (!raw) return ''
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200)
}

/**
 * iOS Photos / Safari style long-press Peek overlay.
 *
 * On desktop, reveals a preloaded parented native `WebviewWindow` aligned to the viewport box so
 * any site renders live (bypassing `X-Frame-Options` / `frame-ancestors`), forwards wheel &
 * trackpad scrolling while holding LMB, and hides immediately on release. On the web, falls back
 * to a scrollable OG preview + saved page excerpt card.
 */
function LinkPeekOverlay({
  note,
  linkFolderName,
  sidebarFolderNames,
  open,
  reading,
  readyUrl,
  onReadyUrl,
}: {
  note: NoteSummary
  linkFolderName: string
  sidebarFolderNames: string[]
  open: boolean
  reading: boolean
  readyUrl: string | null
  onReadyUrl: (url: string) => void
}) {
  const { t } = useTranslation()
  const { repo } = useDb()
  const loadPreview = useLoadPreview()
  const url = note.url ?? ''
  const domain = linkHost(url) || url
  const hasNativePeek = Boolean(platform.linkPeek)
  const viewportRef = useRef<HTMLDivElement>(null)
  const webScrollRef = useRef<HTMLDivElement>(null)

  const [mounted, setMounted] = useState(false)
  const [preview, setPreview] = useState<LinkPreview | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [imageBroken, setImageBroken] = useState(false)
  const [pageExcerpt, setPageExcerpt] = useState('')
  const pageReady = Boolean(url && readyUrl === url)

  useEffect(() => {
    const raf = requestAnimationFrame(() => setMounted(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  // Desktop: align and immediately reveal the preloaded (or fresh) parented WebView2 / WKWebView.
  useEffect(() => {
    if (!hasNativePeek || !url) return
    if (!open) {
      void platform.linkPeek?.hide().catch(() => undefined)
      return
    }
    let alive = true
    const raf = requestAnimationFrame(() => {
      const rect = viewportRef.current?.getBoundingClientRect()
      if (!rect || rect.width < 40 || rect.height < 40) return
      void platform.linkPeek
        ?.show(url, {
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        })
        .then((loaded) => {
          if (alive && loaded) onReadyUrl(url)
        })
        .catch((err) => {
          console.warn('[link-peek] show failed:', err)
        })
    })
    return () => {
      alive = false
      cancelAnimationFrame(raf)
      void platform.linkPeek?.hide().catch(() => undefined)
    }
  }, [hasNativePeek, open, url, onReadyUrl])

  // Forward wheel, trackpad, and keyboard scrolling into the preview while LMB is still held.
  useEffect(() => {
    if (!open) return
    let rafId = 0
    let accX = 0
    let accY = 0
    let useSmooth = false

    const flush = () => {
      rafId = 0
      const dx = accX
      const dy = accY
      const smooth = useSmooth
      accX = 0
      accY = 0
      useSmooth = false
      if (dx === 0 && dy === 0) return
      if (hasNativePeek) {
        void platform.linkPeek?.scroll(dx, dy, smooth).catch(() => undefined)
      } else {
        webScrollRef.current?.scrollBy({
          left: dx,
          top: dy,
          behavior: smooth ? 'smooth' : 'auto',
        })
      }
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const linePx = 36
      const pagePx = (viewportRef.current?.clientHeight ?? window.innerHeight * 0.6) * 0.85
      const scale = e.deltaMode === 1 ? linePx : e.deltaMode === 2 ? pagePx : 1
      const dx = e.deltaX * scale
      const dy = e.deltaY * scale
      // Discrete mouse wheel notches use smooth interpolation; trackpad gestures stay 1:1 immediate.
      const discrete =
        e.deltaMode !== 0 ||
        (Math.abs(e.deltaY) >= 60 && Number.isInteger(e.deltaY) && e.deltaX === 0)
      accX += dx
      accY += dy
      if (discrete) useSmooth = true
      if (!rafId) rafId = requestAnimationFrame(flush)
    }

    const onKeyDown = (e: KeyboardEvent) => {
      const pagePx = (viewportRef.current?.clientHeight ?? window.innerHeight * 0.6) * 0.8
      let dy = 0
      if (e.key === 'ArrowDown') dy = 120
      else if (e.key === 'ArrowUp') dy = -120
      else if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) dy = pagePx
      else if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) dy = -pagePx
      if (!dy) return
      e.preventDefault()
      e.stopPropagation()
      accY += dy
      useSmooth = true
      if (!rafId) rafId = requestAnimationFrame(flush)
    }

    window.addEventListener('wheel', onWheel, { passive: false, capture: true })
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      window.removeEventListener('wheel', onWheel, { capture: true })
      window.removeEventListener('keydown', onKeyDown, { capture: true })
    }
  }, [open, hasNativePeek])

  // Web fallback: fetch OG metadata + saved page excerpt when there is no native live webview.
  useEffect(() => {
    if (hasNativePeek) return
    let alive = true
    setPreview(null)
    setImageBroken(false)
    setPageExcerpt('')
    setLoadingPreview(Boolean(url))
    if (url) {
      void loadPreview(url)
        .then((p) => {
          if (alive && p) setPreview(p)
        })
        .catch(() => undefined)
        .finally(() => {
          if (alive) setLoadingPreview(false)
        })
    }
    void repo
      .getNote(note.id)
      .then((full) => {
        if (!alive || !full) return
        setPageExcerpt(extractSavedPageExcerpt(full.content))
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [hasNativePeek, note.id, url, loadPreview, repo])

  const shown = open && mounted
  const title = preview?.title?.trim() || note.title || domain
  const description = note.excerpt || preview?.description?.trim() || ''
  const heroImage = !imageBroken && preview?.image ? preview.image : null

  return createPortal(
    <div
      aria-hidden={!open}
      className={cn(
        'pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-6 transition-[opacity,background-color,backdrop-filter] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]',
        shown
          ? 'bg-background/45 opacity-100 backdrop-blur-[6px]'
          : 'bg-background/0 opacity-0 backdrop-blur-none',
        !reading && "font-['Geist_Variable',var(--ui-font)] [font-feature-settings:normal]",
      )}
    >
      <div
        className={cn(
          'flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl',
          hasNativePeek
            ? 'h-[min(640px,calc(100vh-4.5rem))] w-[min(920px,calc(100vw-3rem))] transition-opacity duration-120 ease-[cubic-bezier(0.22,1,0.36,1)]'
            : 'max-h-[calc(100vh-4.5rem)] w-[min(560px,calc(100vw-2.5rem))] transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]',
          shown ? 'opacity-100 scale-100' : hasNativePeek ? 'opacity-0' : 'opacity-0 scale-[0.97]',
        )}
      >
        {/* Top bar */}
        <div className="relative flex h-11 shrink-0 items-center gap-2.5 border-b border-border/80 bg-card px-4">
          <BookmarkFavicon url={url} className="size-4 shrink-0" />
          <span className="min-w-0 truncate text-xs font-medium text-foreground">
            {preview?.site || domain}
          </span>
          {(hasNativePeek && !pageReady) || (!hasNativePeek && loadingPreview) ? (
            <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />
          ) : null}
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-sm bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              <FolderIcon className="size-3" />
              {linkFolderName}
            </span>
            {sidebarFolderNames.length > 0 ? (
              <span className="hidden items-center gap-1 rounded-sm bg-brand/10 px-2 py-0.5 text-[11px] font-medium text-brand sm:inline-flex">
                {sidebarFolderNames.length === 1
                  ? sidebarFolderNames[0]
                  : `${sidebarFolderNames[0]} +${sidebarFolderNames.length - 1}`}
              </span>
            ) : null}
          </div>
          {hasNativePeek ? (
            <div
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden transition-opacity duration-200',
                pageReady ? 'opacity-0' : 'opacity-100',
              )}
            >
              <div className="h-full w-1/2 animate-pulse rounded-full bg-brand/60" />
            </div>
          ) : null}
        </div>

        {hasNativePeek ? (
          /* Desktop live WebView2 / WKWebView mounts right over this viewport box */
          <div
            ref={viewportRef}
            className="relative flex flex-1 items-center justify-center bg-background"
          >
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              <span>{domain}</span>
            </div>
          </div>
        ) : (
          <div ref={webScrollRef} className="min-h-0 flex-1 overflow-y-auto">
            {/* Hero preview image when available (web fallback) */}
            {heroImage ? (
              <div className="max-h-[260px] w-full shrink-0 overflow-hidden border-b border-border/70 bg-muted">
                <img
                  src={heroImage}
                  alt=""
                  onError={() => setImageBroken(true)}
                  className="max-h-[260px] w-full object-cover"
                />
              </div>
            ) : null}

            {/* Content (web fallback) */}
            <div className="space-y-2.5 px-5 py-4">
              <h3 className="text-base font-semibold leading-6 text-foreground">{title}</h3>
              {description ? (
                <p className="text-sm leading-5 text-muted-foreground">{description}</p>
              ) : null}
              {pageExcerpt && pageExcerpt !== description ? (
                <p className="rounded-lg bg-muted/50 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">
                  {pageExcerpt}
                </p>
              ) : null}
            </div>
          </div>
        )}

        {/* Footer URL + scroll & release hint */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border/70 bg-muted/30 px-4 py-2.5 text-[11px] text-muted-foreground">
          <span className="min-w-0 flex-1 truncate font-mono">{url}</span>
          <span className="shrink-0 font-medium">{t('links.peekHint')}</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function BookmarkSettingsPopover({
  note,
  linkFolders,
  sidebarFolders,
  open,
  onClose,
  onCopy,
  onCreateLinkFolder,
  onAssignLinkFolder,
}: {
  note: NoteSummary
  linkFolders: LinkFolder[]
  sidebarFolders: Folder[]
  open: boolean
  onClose: () => void
  onCopy: () => void
  onCreateLinkFolder: (name: string) => Promise<LinkFolder>
  onAssignLinkFolder: (noteId: string, linkFolderId: string | null) => Promise<void>
}) {
  const { t } = useTranslation()
  const { repo, links } = useDb()
  const invalidate = useInvalidateNotes()
  const deleteWithUndo = useDeleteWithUndo()

  const initialSidebarIds = useMemo(
    () => note.folderIds ?? (note.folderId ? [note.folderId] : []),
    [note.folderIds, note.folderId],
  )
  const [title, setTitle] = useState(note.title)
  const [url, setUrl] = useState(note.url ?? '')
  const [linkFolderId, setLinkFolderId] = useState<string | null>(note.linkFolderId ?? null)
  const [sidebarFolderIds, setSidebarFolderIds] = useState<string[]>(initialSidebarIds)
  const [description, setDescription] = useState(note.excerpt)
  const loadedContentRef = useRef<string | null>(null)
  const initialUrlRef = useRef(note.url ?? '')
  const initialTitleRef = useRef(note.title)
  const initialDescriptionRef = useRef(note.excerpt)
  const dirtyRef = useRef(false)

  useEffect(() => {
    if (!open) return
    setTitle(note.title)
    setUrl(note.url ?? '')
    setLinkFolderId(note.linkFolderId ?? null)
    setSidebarFolderIds(initialSidebarIds)
    setDescription(note.excerpt)
    initialUrlRef.current = note.url ?? ''
    initialTitleRef.current = note.title
    initialDescriptionRef.current = note.excerpt
    dirtyRef.current = false
    let cancelled = false
    void repo.getNote(note.id).then((full) => {
      if (cancelled || !full) return
      loadedContentRef.current = full.content
      const desc = linkDescriptionOf(full.content)
      initialDescriptionRef.current = desc
      setDescription(desc)
    })
    return () => {
      cancelled = true
    }
  }, [
    open,
    note.id,
    note.title,
    note.url,
    initialSidebarIds,
    note.linkFolderId,
    note.excerpt,
    repo,
  ])

  const persist = useCallback(
    async (override?: { linkFolderId?: string | null; sidebarFolderIds?: string[] }) => {
      const targetLinkFolder =
        override && 'linkFolderId' in override ? (override.linkFolderId ?? null) : linkFolderId
      const targetSidebarFolders =
        override && 'sidebarFolderIds' in override
          ? (override.sidebarFolderIds ?? [])
          : sidebarFolderIds

      if (!dirtyRef.current && !override) return
      dirtyRef.current = false

      try {
        // Personal link folder is always writable by the current user (even for shared view-only links).
        if (targetLinkFolder !== (note.linkFolderId ?? null)) {
          await onAssignLinkFolder(note.id, targetLinkFolder)
        }

        let enrichArgs:
          | {
              url: string
              urlChanged: boolean
              previousTitle: string
              previousDescription: string
            }
          | undefined

        if (!note.readOnly) {
          const valid = coerceUrl(url)
          if (valid) {
            const full = await repo.getNote(note.id)
            const base = full?.content ?? loadedContentRef.current ?? ''
            const prevUrl = initialUrlRef.current
            const urlChanged = Boolean(prevUrl && normalizeUrl(valid) !== normalizeUrl(prevUrl))
            const nextMd = updateLinkMarkdown(base, {
              title: title.trim() || linkHost(valid) || valid,
              url: valid,
              description,
              dropDetails: urlChanged,
            })
            if (nextMd !== base) {
              await repo.updateContent(note.id, nextMd, { base })
              loadedContentRef.current = nextMd
            }
            if (urlChanged || !hasLinkPageText(nextMd)) {
              enrichArgs = {
                url: cleanUrl(valid),
                urlChanged,
                previousTitle: initialTitleRef.current,
                previousDescription: initialDescriptionRef.current,
              }
            }
            if (urlChanged) {
              initialUrlRef.current = valid
            }
          }
          const sameFolders =
            targetSidebarFolders.length === initialSidebarIds.length &&
            targetSidebarFolders.every((id) => initialSidebarIds.includes(id))
          if (!sameFolders) {
            await repo.setNoteFolders(note.id, targetSidebarFolders)
          }
        }
        await invalidate()
        if (enrichArgs) {
          enrichLinkNoteInBackground({
            noteId: note.id,
            url: enrichArgs.url,
            repo,
            links,
            invalidate,
            pageTextLabel: t('links.pageText'),
            urlChanged: enrichArgs.urlChanged,
            previousTitle: enrichArgs.previousTitle,
            previousDescription: enrichArgs.previousDescription,
          })
        }
      } catch (err) {
        toast.error(errorMessage(err))
      }
    },
    [
      note.id,
      initialSidebarIds,
      note.linkFolderId,
      note.readOnly,
      url,
      title,
      description,
      linkFolderId,
      sidebarFolderIds,
      repo,
      links,
      onAssignLinkFolder,
      invalidate,
      t,
    ],
  )

  const domain = linkHost(url) || url

  return (
    <PopoverContent
      align="start"
      sideOffset={4}
      onInteractOutside={(e) => {
        const target = e.target as Element | null
        if (target?.closest('[data-select-popover]')) {
          e.preventDefault()
          return
        }
        void persist()
      }}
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
            className={FIELD_CLASS}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`bm-url-${note.id}`}
            className="text-xs font-medium leading-4 text-muted-foreground"
          >
            {t('links.urlLabel')}
          </label>
          <div className={FIELD_WRAP_CLASS}>
            <Link2Icon className="size-4 shrink-0 text-muted-foreground" />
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
              className="min-w-0 flex-1 bg-transparent text-sm leading-5 text-foreground outline-none disabled:opacity-60"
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
          <PersonalFolderSelect
            id={`bm-folder-${note.id}`}
            value={linkFolderId}
            folders={linkFolders}
            onChange={(next) => {
              setLinkFolderId(next)
              void persist({ linkFolderId: next })
            }}
            onCreateFolder={onCreateLinkFolder}
          />
        </div>

        {sidebarFolders.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={`bm-sidebar-folder-${note.id}`}
              className="text-xs font-medium leading-4 text-muted-foreground"
            >
              {t('links.sidebarFolderLabel')}
            </label>
            <SidebarFoldersMultiSelect
              id={`bm-sidebar-folder-${note.id}`}
              values={sidebarFolderIds}
              folders={sidebarFolders}
              disabled={note.readOnly}
              onChange={(next) => {
                setSidebarFolderIds(next)
                void persist({ sidebarFolderIds: next })
              }}
            />
          </div>
        ) : null}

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
            className="min-h-16 w-full resize-none rounded-sm border border-input bg-card px-3 py-2.5 text-sm leading-5 text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-ring disabled:opacity-60"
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
            <TrashIcon className="size-4" />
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
              <CopyIcon className="size-4" />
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
          <ArrowUpRightIcon className="size-4" />
        </Button>
      </div>
    </PopoverContent>
  )
}
