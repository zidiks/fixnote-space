import {
  type Folder,
  type Note,
  type NoteCursor,
  type NoteFilter,
  type NoteSort,
  type NotesRepo,
  SkillStore,
} from '@fixnote/core'
import { i18n } from '@fixnote/i18n'
import {
  keepPreviousData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useCallback, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useUi } from '../app/store'
import { FAST_SYNC_DELAY, requestSync, scheduleLaterSync, sharedContext } from './account/account'
import { track } from './analytics'
import {
  findSimilar,
  findSimilarLinks,
  invalidateIndexerNote,
  notifyNotesChanged,
  useAssistant,
} from './assistant/assistant'
import { useCommentAlerts } from './comments/store'
import { useDb, useRepo } from './db'
import { clearFoldedPositions } from './folded-storage'
import { navBack } from './nav-history'
import { cacheSavedNote } from './saved-note'

export const keys = {
  notes: ['notes'] as const,
  list: (filter: NoteFilter) => ['notes', 'list', filter] as const,
  note: (id: string) => ['notes', 'one', id] as const,
  search: (q: string, filter?: NoteFilter) => ['notes', 'search', q, filter ?? null] as const,
  similar: (q: string) => ['notes', 'similar', q] as const,
  similarLinks: (q: string) => ['notes', 'similar-links', q] as const,
  navigation: ['navigation'] as const,
}

const PAGE = 30

/**
 * Hover-intent + pointerdown prefetch: sweeping the cursor rapidly across 20 folders/cards fires
 * 0 SQLite queries, pausing ≥75ms warms it silently, and pressing the button (`pointerdown`, ~70ms
 * before `click`) always warms the exact clicked target before navigation starts.
 */
const PREFETCH_HOVER_MS = 75

export function usePrefetchIntent(warm: (() => void) | undefined) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const warmRef = useRef(warm)
  warmRef.current = warm

  useEffect(() => () => clearTimeout(timer.current), [])

  return {
    onPointerEnter: () => {
      if (!warmRef.current) return
      clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        timer.current = undefined
        warmRef.current?.()
      }, PREFETCH_HOVER_MS)
    },
    onPointerLeave: () => {
      clearTimeout(timer.current)
      timer.current = undefined
    },
    onPointerDown: () => {
      clearTimeout(timer.current)
      timer.current = undefined
      warmRef.current?.()
    },
    onFocus: () => {
      warmRef.current?.()
    },
  }
}

/** Warms a folder/section's first page + pinned query on sidebar hover so clicking switches in 0ms. */
export function prefetchNoteList(
  qc: QueryClient,
  repo: NotesRepo,
  filter: NoteFilter,
  sort: NoteSort,
  pinnedFirst = true,
) {
  const listFilter = pinnedFirst ? { ...filter, pinned: false } : filter
  const listKey = [...keys.list(listFilter), sort]
  if (qc.getQueryData(listKey) === undefined) {
    void qc.prefetchInfiniteQuery({
      queryKey: listKey,
      queryFn: ({ pageParam }) =>
        repo.listNotes({ filter: listFilter, sort, cursor: pageParam, limit: PAGE }),
      initialPageParam: null as NoteCursor | null,
      staleTime: 30_000,
    })
  }
  if (pinnedFirst) {
    const pinnedFilter = { ...filter, pinned: true }
    const pinnedKey = [...keys.list(pinnedFilter), sort]
    if (qc.getQueryData(pinnedKey) === undefined) {
      void qc.prefetchQuery({
        queryKey: pinnedKey,
        queryFn: async () =>
          (await repo.listNotes({ filter: pinnedFilter, sort, limit: 200 })).items,
        staleTime: 30_000,
      })
    }
  }
}

export function useNotesInfinite(filter: NoteFilter, sort: NoteSort = 'edited') {
  const repo = useRepo()
  const filterKey = JSON.stringify(filter)
  return useInfiniteQuery({
    queryKey: [...keys.list(filter), sort],
    queryFn: ({ pageParam }) => repo.listNotes({ filter, sort, cursor: pageParam, limit: PAGE }),
    initialPageParam: null as NoteCursor | null,
    getNextPageParam: (last) => last.nextCursor,
    // Keep previous rows only while changing sort on the same filter; never bleed items across tabs/folders.
    placeholderData: (prev, prevQuery) =>
      prevQuery && JSON.stringify(prevQuery.queryKey[2]) === filterKey ? prev : undefined,
  })
}

/** Pinned notes for a list: all of them, they are few. */
export function usePinnedNotes(filter: NoteFilter, enabled = true, sort: NoteSort = 'edited') {
  const repo = useRepo()
  const pinnedFilter = { ...filter, pinned: true }
  const filterKey = JSON.stringify(pinnedFilter)
  return useQuery({
    queryKey: [...keys.list(pinnedFilter), sort],
    queryFn: async () => (await repo.listNotes({ filter: pinnedFilter, sort, limit: 200 })).items,
    enabled,
    placeholderData: (prev, prevQuery) =>
      prevQuery && JSON.stringify(prevQuery.queryKey[2]) === filterKey ? prev : undefined,
  })
}

const NOTE_GC_TIME = 10 * 60_000

/** Warms `keys.note(id)` from SQLite before click/navigation so opening the note hits cache on frame 0. */
export function prefetchNote(qc: QueryClient, repo: NotesRepo, id: string) {
  if (!id || qc.getQueryData(keys.note(id)) !== undefined) return
  void qc.prefetchQuery({
    queryKey: keys.note(id),
    queryFn: () => repo.getNote(id),
    staleTime: 30_000,
    gcTime: NOTE_GC_TIME,
  })
}

export function useNote(id: string, opts: { enabled?: boolean; fresh?: boolean } = {}) {
  const repo = useRepo()
  return useQuery({
    queryKey: keys.note(id),
    queryFn: () => repo.getNote(id),
    enabled: opts.enabled ?? true,
    gcTime: NOTE_GC_TIME,
    // Fresh mode returns any cached note immediately on frame 0 while re-verifying SQLite in the background.
    ...(opts.fresh ? { staleTime: 0, refetchOnMount: 'always' as const } : {}),
  })
}

export function useCounts() {
  const repo = useRepo()
  return useQuery({
    queryKey: keys.navigation,
    queryFn: () => repo.navigation(),
    select: (data) => data.counts,
  })
}

/** Folders that hold saved links, most first: the topics of the Links list. */
export function useLinkFolders() {
  const repo = useRepo()
  return useQuery({ queryKey: [...keys.notes, 'link-folders'], queryFn: () => repo.linkFolders() })
}

/** Personal folders that belong only to the Links module (separate from sidebar folders). */
export function usePersonalLinkFolders() {
  const repo = useRepo()
  return useQuery({
    queryKey: [...keys.notes, 'personal-link-folders'],
    queryFn: () => repo.listLinkFolders(),
  })
}

export function useLinkFolderMutations() {
  const repo = useRepo()
  const invalidate = useInvalidateNotes()
  return {
    create: useMutation({
      mutationFn: (name: string) => repo.createLinkFolder(name),
      onSuccess: invalidate,
    }),
    rename: useMutation({
      mutationFn: ({ id, name }: { id: string; name: string }) => repo.renameLinkFolder(id, name),
      onSuccess: invalidate,
    }),
    reorder: useMutation({
      mutationFn: (orderedIds: string[]) => repo.reorderLinkFolders(orderedIds),
      onSuccess: invalidate,
    }),
    assign: useMutation({
      mutationFn: ({ noteId, linkFolderId }: { noteId: string; linkFolderId: string | null }) =>
        repo.setNoteLinkFolder(noteId, linkFolderId),
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (id: string) => repo.deleteLinkFolder(id),
      onSuccess: invalidate,
    }),
  }
}

/** Counts of notes, links, and skills inside a folder (to show filter chips only when links or skills exist). */
export function useFolderKinds(folderId: string | null) {
  const repo = useRepo()
  return useQuery({
    queryKey: [...keys.notes, 'folder-kinds', folderId],
    queryFn: () => repo.folderKinds(folderId as string),
    enabled: Boolean(folderId),
  })
}

/** Counts of personal vs shared items in the Links or Skills section. */
export function useSectionOwnership(section: 'links' | 'skills' | null, folderId?: string) {
  const repo = useRepo()
  return useQuery({
    queryKey: [...keys.notes, 'section-ownership', section, folderId ?? null],
    queryFn: () => repo.sectionOwnership(section as 'links' | 'skills', folderId),
    enabled: Boolean(section),
  })
}

/** Pending Agent Skill edit proposals in the Outbox. */
export function useSkillProposals(enabled = true) {
  const { driver } = useDb()
  return useQuery({
    queryKey: [...keys.notes, 'skill-proposals'],
    queryFn: () => new SkillStore(driver).listProposals('pending'),
    enabled,
  })
}

/** Number of pending Agent Skill proposals (for the sidebar badge). */
export function usePendingSkillProposalCount() {
  const { driver } = useDb()
  return useQuery({
    queryKey: [...keys.notes, 'skill-proposals-count'],
    queryFn: () => new SkillStore(driver).pendingProposalCount(),
  })
}

/** 28-day MCP usage stats for a skill (reads via get_skill / resources/read). */
export function useSkillUsage(slug: string | null) {
  const { driver } = useDb()
  return useQuery({
    queryKey: [...keys.notes, 'skill-usage', slug],
    queryFn: () => new SkillStore(driver).usageForSlug(slug as string, 28),
    enabled: Boolean(slug),
  })
}

/** Version history snapshots for a Skill note. */
export function useSkillRevisions(noteId: string | null) {
  const { driver } = useDb()
  return useQuery({
    queryKey: [...keys.notes, 'skill-revisions', noteId],
    queryFn: () => new SkillStore(driver).listRevisions(noteId as string),
    enabled: Boolean(noteId),
  })
}

const EMPTY_FOLDER_MAP = new Map<string, Folder>()
const folderMapCache = new WeakMap<readonly Folder[], Map<string, Folder>>()

function indexFolders(folders: readonly Folder[]): Map<string, Folder> {
  const cached = folderMapCache.get(folders)
  if (cached) return cached
  const map = new Map<string, Folder>()
  for (const f of folders) map.set(f.id, f)
  folderMapCache.set(folders, map)
  return map
}

export function useFolders() {
  const repo = useRepo()
  return useQuery({
    queryKey: keys.navigation,
    queryFn: () => repo.navigation(),
    select: (data) => data.folders,
  })
}

/** O(1) folder lookup map cached per folders array reference (avoids linear scans in every NoteCard). */
export function useFolderMap(): Map<string, Folder> {
  const folders = useFolders().data
  return folders ? indexFolders(folders) : EMPTY_FOLDER_MAP
}

/** One search until the field is cleared or dismissed. Only count a settled, visible empty state. */
export function useSearchSession(active: boolean, empty: boolean) {
  const state = useRef<'idle' | 'started' | 'empty'>('idle')
  useEffect(() => {
    if (!active) {
      state.current = 'idle'
      return
    }
    if (state.current === 'idle') {
      state.current = 'started'
      track('search_started')
    }
    if (!empty || state.current === 'empty') return
    const timer = setTimeout(() => {
      state.current = 'empty'
      track('search_empty')
    }, 500)
    return () => clearTimeout(timer)
  }, [active, empty])
}

/** Full-text search; with `filter`, only among those notes (a list of the notes layout). */
export function useSearch(q: string, filter?: NoteFilter, limit = 20) {
  const repo = useRepo()
  const query = q.trim()
  return useQuery({
    queryKey: [...keys.search(query, filter), limit],
    queryFn: () => repo.search(query, { limit, ...(filter ? { filter } : {}) }),
    enabled: query.length > 0,
    placeholderData: keepPreviousData,
  })
}

/** Meaning-based matches for Spotlight, once the assistant's local index is ready. */
export function useSimilar(q: string) {
  const query = q.trim()
  const ready = useAssistant((s) => s.semantic === 'ready')
  return useQuery({
    queryKey: keys.similar(query),
    queryFn: () => findSimilar(query),
    enabled: ready && query.length >= 3,
    placeholderData: keepPreviousData,
  })
}

/** Meaning-based matches among saved links, resolving full summaries for the Links view. */
export function useSimilarLinks(q: string) {
  const repo = useRepo()
  const query = q.trim()
  const ready = useAssistant((s) => s.semantic === 'ready')
  return useQuery({
    queryKey: keys.similarLinks(query),
    queryFn: async () => {
      const hits = await findSimilarLinks(query, 20)
      if (!hits.length) return []
      return repo.getNoteSummaries(hits.map((h) => h.noteId))
    },
    enabled: ready && query.length >= 2,
    placeholderData: keepPreviousData,
  })
}

export function useRecents(limit = 8, enabled = true) {
  const repo = useRepo()
  return useQuery({
    queryKey: [...keys.notes, 'recents', limit],
    queryFn: async () => (await repo.listNotes({ limit })).items,
    enabled,
  })
}

/**
 * Invalidates all note-derived queries (lists, open notes, navigation, conflicts, daily,
 * tidy, audit, comment notifications) without nuking static device/hardware/update/kv caches.
 */
export function invalidateNoteData(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: keys.notes }),
    qc.invalidateQueries({ queryKey: keys.navigation }),
    qc.invalidateQueries({ queryKey: ['conflicts'] }),
    qc.invalidateQueries({ queryKey: ['conflict-notes'] }),
    qc.invalidateQueries({ queryKey: ['daily-adjacent'] }),
    qc.invalidateQueries({ queryKey: ['daily-carry'] }),
    qc.invalidateQueries({ queryKey: ['tidy'] }),
    qc.invalidateQueries({ queryKey: ['audit'] }),
    qc.invalidateQueries({ queryKey: ['comment-note-folders'] }),
    qc.invalidateQueries({ queryKey: ['comment-notif-notes'] }),
    qc.invalidateQueries({ queryKey: ['note-history'] }),
  ])
}

/** After a local change: refresh everything derived from notes and schedule a fast sync. */
export function useInvalidateNotes() {
  const qc = useQueryClient()
  return useCallback(() => {
    requestSync(FAST_SYNC_DELAY)
    notifyNotesChanged()
    return Promise.all([
      qc.invalidateQueries({ queryKey: keys.notes }),
      qc.invalidateQueries({ queryKey: keys.navigation }),
      qc.invalidateQueries({ queryKey: ['comment-note-folders'] }),
      qc.invalidateQueries({ queryKey: ['comment-notif-notes'] }),
    ])
  }, [qc])
}

export function useSavedNote() {
  const qc = useQueryClient()
  return (before: Note, saved: Note, opts?: { fastSync?: boolean }) => {
    cacheSavedNote(qc, before, saved)
    requestSync(opts?.fastSync ? FAST_SYNC_DELAY : undefined)
    notifyNotesChanged()
  }
}

export function useCreateNote() {
  const repo = useRepo()
  const invalidate = useInvalidateNotes()
  return useMutation({
    mutationFn: (input: { content: string; folderId?: string | null }) => repo.createNote(input),
    onSuccess: () => {
      track('note_created')
      return invalidate()
    },
    onError: () => track('note_create_failed'),
  })
}

/**
 * Soft-deletes a note and offers Undo. Everything after the delete goes through the repo and the
 * store, because the component that asked may be gone by the time Undo is pressed.
 */
export function useDeleteWithUndo() {
  const repo = useRepo()
  const invalidate = useInvalidateNotes()
  return async (id: string) => {
    const route = useUi.getState().route
    const before = await repo.getNote(id)
    if ((await deleteShared(repo, id)) === 'done') {
      if (before?.sharedId) useCommentAlerts.getState().markReadLocal(before.sharedId)
      await invalidate()
      if (route.kind === 'note' && route.id === id) useUi.getState().navigate({ kind: 'home' })
      return
    }
    await repo.deleteNote(id)
    clearFoldedPositions(id)
    invalidateIndexerNote(id)
    await invalidate()
    // For notes in a shared folder, schedule a deferred follow-up sync right after the 15 s Undo
    // grace period without delaying other pending syncs.
    if (before?.sharedId) scheduleLaterSync(16_000)
    if (route.kind === 'note' && route.id === id) navBack()
    toast(i18n.t('note.deleted'), {
      action: {
        label: i18n.t('common.undo'),
        onClick: () =>
          void repo
            .restoreNote(id)
            .then(invalidate)
            .then(() => {
              if (route.kind === 'note' && route.id === id) useUi.getState().navigate(route)
            }),
      },
    })
  }
}

/**
 * Deleting a shared note. One shared on its own: its owner stops sharing it and then deletes it as
 * usual; anyone else leaves it ('done'). One in a shared folder: owner and editors delete it as
 * usual (sync deletes it for everyone once its undo has run out); a viewer cannot ('done').
 */
async function deleteShared(repo: NotesRepo, id: string): Promise<'done' | 'delete'> {
  const note = await repo.getNote(id)
  const ctx = note?.sharedId ? sharedContext() : null
  const doc = ctx && note?.sharedId ? await ctx.shared.doc(note.sharedId) : null
  if (!ctx || !doc) return 'delete'
  if (doc.folderSharedId) {
    if (doc.role !== 'view') return 'delete'
    toast(i18n.t('people.viewOnly'))
    return 'done'
  }
  if (doc.role === 'owner') {
    await ctx.shared.unshare(doc.sharedId)
    useCommentAlerts.getState().markReadLocal(doc.sharedId)
    return 'delete'
  }
  await ctx.shared.leave(doc.sharedId)
  useCommentAlerts.getState().markReadLocal(doc.sharedId)
  toast(i18n.t('people.left'))
  return 'done'
}

/**
 * Where a note made while `folderId` is open goes: that folder, or Inbox when it is someone's
 * folder shared with this account to view only (so a drop or dictation is not lost).
 */
export async function writableFolder(repo: NotesRepo, folderId: string | null) {
  try {
    await repo.assertWritableFolder(folderId)
    return folderId
  } catch {
    return null
  }
}

export function useMoveNote() {
  const repo = useRepo()
  const invalidate = useInvalidateNotes()
  return useMutation({
    mutationFn: ({ id, folderId }: { id: string; folderId: string | null }) =>
      repo.moveNote(id, folderId),
    onSuccess: invalidate,
  })
}

/** Sidebar folder attachments (many-to-many) for a skill or link, including connection dates. */
export function useNoteFolders(noteId: string | null) {
  const repo = useRepo()
  return useQuery({
    queryKey: [...keys.notes, 'note-folders', noteId],
    queryFn: () => repo.listNoteFolders(noteId as string),
    enabled: Boolean(noteId),
  })
}

export function useSetNoteFolders() {
  const repo = useRepo()
  const invalidate = useInvalidateNotes()
  return useMutation({
    mutationFn: ({ noteId, folderIds }: { noteId: string; folderIds: string[] }) =>
      repo.setNoteFolders(noteId, folderIds),
    onSuccess: invalidate,
  })
}

export function useSetPinned() {
  const repo = useRepo()
  const invalidate = useInvalidateNotes()
  return useMutation({
    mutationFn: ({ id, pinned }: { id: string; pinned: boolean }) => repo.setPinned(id, pinned),
    onSuccess: invalidate,
  })
}

export function useFolderMutations() {
  const repo = useRepo()
  const qc = useQueryClient()
  const invalidate = useInvalidateNotes()
  return {
    create: useMutation({
      mutationFn: ({ name, parentId }: { name: string; parentId?: string | null }) =>
        repo.createFolder(name, parentId ?? null),
      onSuccess: invalidate,
    }),
    rename: useMutation({
      mutationFn: ({ id, name }: { id: string; name: string }) => repo.renameFolder(id, name),
      onSuccess: invalidate,
    }),
    reorder: useMutation({
      mutationFn: (orderedIds: string[]) => repo.reorderFolders(orderedIds),
      onMutate: async (orderedIds: string[]) => {
        await qc.cancelQueries({ queryKey: keys.navigation })
        const rank = new Map(orderedIds.map((id, i) => [id, i + 1]))
        qc.setQueryData<Awaited<ReturnType<NotesRepo['navigation']>>>(keys.navigation, (prev) => {
          if (!prev) return prev
          const folders = prev.folders
            .map((f) => {
              const sort = rank.get(f.id)
              return sort !== undefined ? { ...f, sort } : f
            })
            .sort(
              (a, b) =>
                a.sort - b.sort || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
            )
          return { ...prev, folders }
        })
      },
      onSuccess: invalidate,
    }),
    move: useMutation({
      mutationFn: ({
        id,
        parentId,
        orderedIds,
      }: {
        id: string
        parentId: string | null
        orderedIds?: string[]
      }) => repo.moveFolder(id, parentId, orderedIds),
      onMutate: async ({
        id,
        parentId,
        orderedIds,
      }: {
        id: string
        parentId: string | null
        orderedIds?: string[]
      }) => {
        await qc.cancelQueries({ queryKey: keys.navigation })
        const rank = orderedIds ? new Map(orderedIds.map((fid, i) => [fid, i + 1])) : null
        qc.setQueryData<Awaited<ReturnType<NotesRepo['navigation']>>>(keys.navigation, (prev) => {
          if (!prev) return prev
          const folders = prev.folders
            .map((f) => {
              const sort = rank?.get(f.id)
              if (f.id === id) {
                return { ...f, parentId, ...(sort !== undefined ? { sort } : {}) }
              }
              return sort !== undefined ? { ...f, sort } : f
            })
            .sort(
              (a, b) =>
                a.sort - b.sort || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
            )
          return { ...prev, folders }
        })
      },
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (id: string) => repo.deleteFolder(id),
      onSuccess: invalidate,
    }),
    removeLinks: useMutation({
      mutationFn: (id: string) => repo.deleteFolderLinks(id),
      onSuccess: invalidate,
    }),
  }
}

/** Local calendar date, `YYYY-MM-DD`. */
export function localDate(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** `date` (YYYY-MM-DD) moved by `days`. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00`)
  d.setDate(d.getDate() + days)
  return localDate(d)
}

export function dailyTemplate(d = new Date()): string {
  const title = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'full' }).format(d)
  const heading = title.charAt(0).toLocaleUpperCase() + title.slice(1)
  return `# ${heading}\n\n## ${i18n.t('daily.tasks')}\n\n- [ ] \n\n## ${i18n.t('daily.notes')}\n\n`
}

export function useOpenDaily() {
  const repo = useRepo()
  const invalidate = useInvalidateNotes()
  return useMutation({
    /** Today's note, or the one of `date` (YYYY-MM-DD), made if it does not exist yet. */
    mutationFn: (date?: string): Promise<Note> =>
      repo.getOrCreateDaily(date ?? localDate(), () =>
        dailyTemplate(date ? new Date(`${date}T12:00:00`) : undefined),
      ),
    onSuccess: invalidate,
  })
}
