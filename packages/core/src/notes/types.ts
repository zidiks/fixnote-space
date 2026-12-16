import type { SkillMeta } from '../skills'

export type NoteType = 'text' | 'daily'

export type NoteKindFilter = 'all' | 'notes' | 'links' | 'skills'
export type OwnershipFilter = 'personal' | 'shared'

export interface SectionOwnershipCounts {
  personal: number
  shared: number
}

export interface NoteSummary {
  id: string
  folderId: string | null
  /** All attached sidebar folder IDs (includes primary `folderId` plus extra many-to-many links). */
  folderIds?: string[]
  type: NoteType
  /** Local date `YYYY-MM-DD` for daily notes. */
  dailyDate: string | null
  /** Derived from the first line; empty for a blank note. */
  title: string
  excerpt: string
  tasks: { done: number; total: number } | null
  /** First image of the note (attachment:<id> or a web URL), shown on its card. */
  cover: string | null
  /** When the note was pinned; pinned notes stay on top of Home and their folder. */
  pinnedAt: number | null
  /** Shared with other people (see `SharedNotes`): synced as a shared note, not a personal one. */
  sharedId: string | null
  /** Shared with this account to view only: nothing may change it (see ReadOnlyError). */
  readOnly: boolean
  createdAt: number
  updatedAt: number
  /** A saved link (`links/note.ts`): its address. */
  url?: string
  /** Personal folder inside the Links module (`null` or omitted = default Personal tab). */
  linkFolderId?: string | null
  /** An Agent Skill (`skills/index.ts`): parsed YAML frontmatter metadata. */
  skill?: SkillMeta
}

export interface Note extends NoteSummary {
  content: string
}

export interface NoteFilter {
  /** `inbox` = notes without a folder. */
  scope?: 'all' | 'inbox'
  /** The folder and its subfolders, at any depth. */
  folderId?: string
  type?: NoteType
  /** Only notes updated at or after this timestamp (ms). */
  updatedSince?: number
  /** true: only pinned notes; false: only notes that are not pinned. */
  pinned?: boolean
  /** Only saved links (`links/note.ts`). */
  links?: boolean
  /**
   * Personal link folder filter inside the Links module:
   * - `string`: links assigned to that personal link folder
   * - `null`: links in the default Personal tab (not assigned to any custom link folder)
   * - `undefined`: links across all personal link folders
   */
  linkFolderId?: string | null
  /** Only Agent Skills (`skills/index.ts`). */
  skills?: boolean
  /** Filter a folder or list by item kind (`all` includes notes, links, and skills). */
  kind?: NoteKindFilter
  /** Filter by ownership: `personal` (`shared_id IS NULL`) or `shared` (`shared_id IS NOT NULL`). */
  ownership?: OwnershipFilter
}

/** How a list of notes is ordered: last edited or created first, or by title (A to Z). */
export type NoteSort = 'edited' | 'created' | 'title'

/** Where the next page starts: the last note's sort value and id (the tie-breaker). */
export interface NoteCursor {
  key: number | string
  id: string
}

export interface NotePage {
  items: NoteSummary[]
  nextCursor: NoteCursor | null
}

/** A note edited in the same place on two devices: sync kept one version, the other is a copy. */
export interface SyncConflict {
  noteId: string
  copyId: string
  createdAt: number
}

/** How a conflict is settled: which text the note keeps; the copy goes away except with `both`. */
export type ConflictChoice = 'note' | 'copy' | 'combined' | 'both'

export interface Folder {
  id: string
  parentId: string | null
  name: string
  sort: number
  noteCount: number
  /** Shared with other people: this account's role in it (the owner's too). */
  shared: 'owner' | 'admin' | 'edit' | 'view' | null
  /** The role of the shared folder it is in (itself or a parent), for its subfolders too. */
  access: 'owner' | 'admin' | 'edit' | 'view' | null
}

/** A personal folder that exists only inside the Links module (separate from sidebar folders). */
export interface LinkFolder {
  id: string
  name: string
  sort: number
  linkCount: number
}

/** A sidebar folder attachment for a skill or link (many-to-many `note_folders`). */
export interface NoteFolderLink {
  folderId: string
  createdAt: number
}

export interface Counts {
  all: number
  inbox: number
  daily: number
  links: number
  skills: number
}

export interface FolderKindCounts {
  notes: number
  links: number
  skills: number
}

/** Snippet highlight markers: private-use characters, safe to split on without HTML parsing. */
export const MARK_START = '\uE000'
export const MARK_END = '\uE001'

export interface SearchHit {
  note: NoteSummary
  /** Content excerpt around the match, matches wrapped in MARK_START / MARK_END. */
  snippet: string
}
