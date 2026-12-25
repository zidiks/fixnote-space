import type { NoteRevisionSource } from '../notes/history'
import type { NoteType } from '../notes/types'

/** A note as the server stores it: metadata in the clear, content sealed. */
export interface RemoteNote {
  id: string
  folderId: string | null
  type: NoteType
  dailyDate: string | null
  wrappedKey: string
  ciphertext: string
  createdAt: number
  updatedAt: number
  /**
   * When the text last changed (`updatedAt` moves with any change: a move, a delete). Null from an
   * older app or server, which only knew `updatedAt`.
   */
  editedAt?: number | null
  deletedAt: number | null
  /** When the note was pinned (null = not pinned) and when that last changed. */
  pinnedAt: number | null
  pinUpdatedAt: number | null
  /** Bumped by the server on every accepted write. */
  version: number
  /** Server-wide monotonic counter; pulls ask for everything after the last one seen. */
  seq: number
}

export interface RemoteFolder {
  id: string
  parentId: string | null
  nameSealed: string
  sort: number
  createdAt: number
  updatedAt: number
  deletedAt: number | null
  version: number
  seq: number
}

export interface RemoteNoteRevision {
  id: string
  noteId: string
  wrappedKey: string
  ciphertext: string
  source: NoteRevisionSource
  author: string
  createdAt: number
}

export interface RemoteLinkFolder {
  id: string
  nameSealed: string
  sort: number
  createdAt: number
  updatedAt: number
  deletedAt: number | null
  version: number
  seq: number
}

export interface RemoteLinkFolderItem {
  /** Canonical link key: personal note.id, or shared_id for shared link notes. */
  noteId: string
  /** Personal link folder id, or null when unassigned back to the default Personal tab. */
  linkFolderId: string | null
  updatedAt: number
  version: number
  seq: number
}

export interface RemoteFolderOrder {
  /** Canonical folder key: `shared_id` for root shared folders, `folder.id` for personal folders and shared subfolders. */
  folderKey: string
  sort: number
  updatedAt: number
  version: number
  seq: number
}

export type RemoteNoteWrite = Omit<RemoteNote, 'version' | 'seq'>
export type RemoteFolderWrite = Omit<RemoteFolder, 'version' | 'seq'>
export type RemoteLinkFolderWrite = Omit<RemoteLinkFolder, 'version' | 'seq'>
export type RemoteLinkFolderItemWrite = Omit<RemoteLinkFolderItem, 'version' | 'seq'>
export type RemoteFolderOrderWrite = Omit<RemoteFolderOrder, 'version' | 'seq'>

export type PushResult<T> = { ok: true; version: number; seq: number } | { ok: false; current: T }

/**
 * The server side of sync. Writes use optimistic concurrency: a push names the version it was based
 * on (0 for a new row) and is rejected with the current row if someone else wrote in between.
 */
export interface SyncRemote {
  pullFolders(afterSeq: number, limit: number): Promise<RemoteFolder[]>
  pullNotes(afterSeq: number, limit: number): Promise<RemoteNote[]>
  pushFolder(row: RemoteFolderWrite, baseVersion: number): Promise<PushResult<RemoteFolder>>
  pushNote(row: RemoteNoteWrite, baseVersion: number): Promise<PushResult<RemoteNote>>
  /** Account-wide E2EE personal link folders (optional for older backends/tests). */
  pullLinkFolders?(afterSeq: number, limit: number): Promise<RemoteLinkFolder[]>
  pushLinkFolder?(
    row: RemoteLinkFolderWrite,
    baseVersion: number,
  ): Promise<PushResult<RemoteLinkFolder> | null>
  pullLinkFolderItems?(afterSeq: number, limit: number): Promise<RemoteLinkFolderItem[]>
  pushLinkFolderItem?(
    row: RemoteLinkFolderItemWrite,
    baseVersion: number,
  ): Promise<PushResult<RemoteLinkFolderItem> | null>
  /** Per-account personal sidebar folder ordering (optional for older backends/tests). */
  pullFolderOrder?(afterSeq: number, limit: number): Promise<RemoteFolderOrder[]>
  pushFolderOrder?(
    row: RemoteFolderOrderWrite,
    baseVersion: number,
  ): Promise<PushResult<RemoteFolderOrder> | null>
  /** Cloud E2EE note revision snapshots (optional for older backends/tests). */
  pushRevision?(row: RemoteNoteRevision): Promise<void>
  pullRevisions?(noteId: string, limit?: number): Promise<RemoteNoteRevision[]>
}

export interface SyncReport {
  pulled: number
  pushed: number
  merged: number
  conflictCopies: number
  /** Two daily notes for one date (made offline on two devices) joined into one. */
  dailiesMerged: number
}
