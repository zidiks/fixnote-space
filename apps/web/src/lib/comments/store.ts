import type { CommentNotification, Folder, SharedNotes } from '@fixnote/core'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { create } from 'zustand'
import { useUi } from '../../app/store'
import { useDb } from '../db'

export interface CommentCount {
  total: number
  mentions: number
}

function summarize(events: CommentNotification[]): Record<string, CommentCount> {
  const bySharedId: Record<string, CommentCount> = {}
  for (const ev of events) {
    const entry = bySharedId[ev.sharedNoteId] ?? { total: 0, mentions: 0 }
    entry.total++
    if (ev.kind === 'mention') entry.mentions++
    bySharedId[ev.sharedNoteId] = entry
  }
  return bySharedId
}

function eventsEqual(a: CommentNotification[], b: CommentNotification[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (
      !x ||
      !y ||
      x.id !== y.id ||
      x.sharedNoteId !== y.sharedNoteId ||
      x.threadId !== y.threadId ||
      x.actorId !== y.actorId ||
      x.actorEmail !== y.actorEmail ||
      x.kind !== y.kind ||
      x.createdAt !== y.createdAt
    ) {
      return false
    }
  }
  return true
}

/**
 * Tracks optimistic `markCommentsRead` calls while their server RPC is in flight (plus a short
 * grace window) so an overlapping `refreshCommentEvents` response never resurrects badges that
 * were just cleared on screen.
 */
interface PendingRead {
  id: number
  sharedId?: string | undefined
  threadId?: string | undefined
  markedAt: number
  inFlight: boolean
}

let nextReadId = 0
let refreshSeq = 0
const pendingReads: PendingRead[] = []
const READ_SETTLE_MS = 3000

function prunePendingReads(now = Date.now()) {
  for (let i = pendingReads.length - 1; i >= 0; i--) {
    const p = pendingReads[i]
    if (p && !p.inFlight && now - p.markedAt > READ_SETTLE_MS) {
      pendingReads.splice(i, 1)
    }
  }
}

function isSuppressedByPendingRead(ev: CommentNotification): boolean {
  for (const p of pendingReads) {
    if (p.sharedId && ev.sharedNoteId !== p.sharedId) continue
    if (p.threadId && ev.threadId !== p.threadId) continue
    // Suppress events created before (or right around) the read call; a genuinely newer reply
    // created after the read still comes through.
    if (ev.createdAt <= p.markedAt + 1000) return true
  }
  return false
}

interface CommentAlertState {
  events: CommentNotification[]
  bySharedId: Record<string, CommentCount>
  setEvents: (events: CommentNotification[]) => void
  markReadLocal: (sharedId?: string, threadId?: string) => void
  clear: () => void
}

export const useCommentAlerts = create<CommentAlertState>((set) => ({
  events: [],
  bySharedId: {},
  setEvents: (events) =>
    set((s) => {
      if (eventsEqual(s.events, events)) return s
      return { events, bySharedId: summarize(events) }
    }),
  markReadLocal: (sharedId, threadId) =>
    set((s) => {
      const next = s.events.filter((ev) => {
        if (sharedId && ev.sharedNoteId !== sharedId) return true
        if (threadId && ev.threadId !== threadId) return true
        return false
      })
      if (next.length === s.events.length) return s
      return { events: next, bySharedId: summarize(next) }
    }),
  clear: () => set((s) => (s.events.length === 0 ? s : { events: [], bySharedId: {} })),
}))

export async function refreshCommentEvents(shared: SharedNotes | null): Promise<void> {
  const seq = ++refreshSeq
  if (!shared) {
    pendingReads.length = 0
    useCommentAlerts.getState().clear()
    return
  }
  const fetched = await shared.unreadCommentEvents()
  // Drop stale responses if a newer refresh already started.
  if (seq !== refreshSeq) return
  prunePendingReads()
  const filtered = pendingReads.length
    ? fetched.filter((ev) => !isSuppressedByPendingRead(ev))
    : fetched
  useCommentAlerts.getState().setEvents(filtered)
}

export async function markCommentsRead(
  shared: SharedNotes | null,
  sharedId?: string,
  threadId?: string,
): Promise<void> {
  const entry: PendingRead = {
    id: ++nextReadId,
    sharedId,
    threadId,
    markedAt: Date.now(),
    inFlight: Boolean(shared),
  }
  pendingReads.push(entry)
  useCommentAlerts.getState().markReadLocal(sharedId, threadId)
  if (!shared) return
  try {
    await shared.markCommentsRead(sharedId, threadId)
  } catch {
    // Keep local suppression briefly so UI doesn't flicker on transient network blips.
  } finally {
    entry.inFlight = false
    entry.markedAt = Date.now()
  }
}

// ── Opening a specific thread when jumping from a notification ───────────────

const openers = new Map<string, (threadId: string) => void>()
let pendingOpen: { noteId: string; threadId: string } | null = null

export function registerCommentOpener(noteId: string, open: (threadId: string) => void) {
  openers.set(noteId, open)
  return () => {
    if (openers.get(noteId) === open) openers.delete(noteId)
  }
}

export function takeCommentOpenRequest(noteId: string): string | null {
  if (pendingOpen?.noteId !== noteId) return null
  const threadId = pendingOpen.threadId
  pendingOpen = null
  return threadId
}

export function requestOpenComment(noteId: string, threadId: string) {
  pendingOpen = { noteId, threadId }
  useUi.getState().navigate({ kind: 'note', id: noteId })
  const open = openers.get(noteId)
  if (open) {
    pendingOpen = null
    open(threadId)
  }
}

// ── Folder rollup counts (unread comments + mentions across subfolders) ──────

const EMPTY_FOLDER_COUNTS = new Map<string, CommentCount>()

export function useFolderCommentCounts(folders: Folder[]): Map<string, CommentCount> {
  const { driver } = useDb()
  const bySharedId = useCommentAlerts((s) => s.bySharedId)
  const sharedKeys = useMemo(() => Object.keys(bySharedId).sort(), [bySharedId])

  const { data: noteLocations } = useQuery({
    queryKey: ['comment-note-folders', sharedKeys.join(',')],
    enabled: sharedKeys.length > 0,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const placeholders = sharedKeys.map(() => '?').join(',')
      return driver.query<{ shared_id: string; folder_id: string | null }>(
        `SELECT shared_id, folder_id FROM notes WHERE shared_id IN (${placeholders}) AND deleted_at IS NULL`,
        sharedKeys,
      )
    },
  })

  return useMemo(() => {
    if (!sharedKeys.length || !noteLocations?.length) return EMPTY_FOLDER_COUNTS
    const parentById = new Map<string, string | null>()
    for (const f of folders) parentById.set(f.id, f.parentId)

    const result = new Map<string, CommentCount>()
    for (const row of noteLocations) {
      if (!row.folder_id) continue
      const count = bySharedId[row.shared_id]
      if (!count) continue
      let cur: string | null = row.folder_id
      const seen = new Set<string>()
      while (cur && !seen.has(cur)) {
        seen.add(cur)
        const entry = result.get(cur) ?? { total: 0, mentions: 0 }
        entry.total += count.total
        entry.mentions += count.mentions
        result.set(cur, entry)
        cur = parentById.get(cur) ?? null
      }
    }
    return result
  }, [bySharedId, folders, noteLocations, sharedKeys.length])
}
