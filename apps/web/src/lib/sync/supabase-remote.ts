import type {
  NoteRevisionSource,
  NoteType,
  PushResult,
  RemoteFolder,
  RemoteFolderOrder,
  RemoteFolderOrderWrite,
  RemoteFolderWrite,
  RemoteLinkFolder,
  RemoteLinkFolderItem,
  RemoteLinkFolderItemWrite,
  RemoteLinkFolderWrite,
  RemoteNote,
  RemoteNoteRevision,
  RemoteNoteWrite,
  SyncRemote,
} from '@fixnote/core'
import type { SupabaseClient } from '@supabase/supabase-js'
import { toError } from '../errors'

interface NoteRow {
  id: string
  folder_id: string | null
  type: string
  daily_date: string | null
  wrapped_key: string
  ciphertext: string
  created_at: number
  updated_at: number
  deleted_at: number | null
  /** Absent until the server has the pinned-notes migration. */
  pinned_at?: number | null
  pin_updated_at?: number | null
  /** Absent until the server has the note-edited-at migration. */
  edited_at?: number | null
  version: number
  seq: number
}

interface FolderRow {
  id: string
  parent_id: string | null
  name_sealed: string
  sort: number
  created_at: number
  updated_at: number
  deleted_at: number | null
  version: number
  seq: number
}

interface LinkFolderRow {
  id: string
  name_sealed: string
  sort: number
  created_at: number
  updated_at: number
  deleted_at: number | null
  version: number
  seq: number
}

interface LinkFolderItemRow {
  note_id: string
  link_folder_id: string | null
  updated_at: number
  version: number
  seq: number
}

interface FolderOrderRow {
  folder_key: string
  sort: number
  updated_at: number
  version: number
  seq: number
}

type PushResponse<Row> = { ok: true; version: number; seq: number } | { ok: false; current: Row }

// All columns: a server without a newer column (pinned_at before its migration) still syncs.
const NOTE_COLUMNS = '*'
const FOLDER_COLUMNS =
  'id, parent_id, name_sealed, sort, created_at, updated_at, deleted_at, version, seq'
const LINK_FOLDER_COLUMNS =
  'id, name_sealed, sort, created_at, updated_at, deleted_at, version, seq'
const LINK_FOLDER_ITEM_COLUMNS = 'note_id, link_folder_id, updated_at, version, seq'
const FOLDER_ORDER_COLUMNS = 'folder_key, sort, updated_at, version, seq'

const n = (v: number | string | null) => (v === null ? null : Number(v))

const toNote = (r: NoteRow): RemoteNote => ({
  id: r.id,
  folderId: r.folder_id,
  type: r.type as NoteType,
  dailyDate: r.daily_date,
  wrappedKey: r.wrapped_key,
  ciphertext: r.ciphertext,
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
  editedAt: n(r.edited_at ?? null),
  deletedAt: n(r.deleted_at),
  pinnedAt: n(r.pinned_at ?? null),
  pinUpdatedAt: n(r.pin_updated_at ?? null),
  version: Number(r.version),
  seq: Number(r.seq),
})

const toFolder = (r: FolderRow): RemoteFolder => ({
  id: r.id,
  parentId: r.parent_id,
  nameSealed: r.name_sealed,
  sort: Number(r.sort),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
  deletedAt: n(r.deleted_at),
  version: Number(r.version),
  seq: Number(r.seq),
})

const toLinkFolder = (r: LinkFolderRow): RemoteLinkFolder => ({
  id: r.id,
  nameSealed: r.name_sealed,
  sort: Number(r.sort),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
  deletedAt: n(r.deleted_at),
  version: Number(r.version),
  seq: Number(r.seq),
})

const toLinkFolderItem = (r: LinkFolderItemRow): RemoteLinkFolderItem => ({
  noteId: r.note_id,
  linkFolderId: r.link_folder_id,
  updatedAt: Number(r.updated_at),
  version: Number(r.version),
  seq: Number(r.seq),
})

const toFolderOrder = (r: FolderOrderRow): RemoteFolderOrder => ({
  folderKey: r.folder_key,
  sort: Number(r.sort),
  updatedAt: Number(r.updated_at),
  version: Number(r.version),
  seq: Number(r.seq),
})

function unwrap<Row, T>(res: PushResponse<Row>, map: (r: Row) => T): PushResult<T> {
  return res.ok
    ? { ok: true, version: Number(res.version), seq: Number(res.seq) }
    : { ok: false, current: map(res.current) }
}

/** SyncRemote over Supabase: reads through RLS-protected tables, writes through the push RPCs. */
export function supabaseRemote(client: SupabaseClient): SyncRemote {
  return {
    async pullNotes(after, limit) {
      const { data, error } = await client
        .from('notes')
        .select(NOTE_COLUMNS)
        .gt('seq', after)
        .order('seq')
        .limit(limit)
      if (error) throw toError(error)
      return (data as NoteRow[]).map(toNote)
    },
    async pullFolders(after, limit) {
      const { data, error } = await client
        .from('folders')
        .select(FOLDER_COLUMNS)
        .gt('seq', after)
        .order('seq')
        .limit(limit)
      if (error) throw toError(error)
      return (data as FolderRow[]).map(toFolder)
    },
    async pushNote(row: RemoteNoteWrite, baseVersion) {
      const { data, error } = await client.rpc('push_note', {
        p_row: {
          id: row.id,
          folder_id: row.folderId,
          type: row.type,
          daily_date: row.dailyDate,
          wrapped_key: row.wrappedKey,
          ciphertext: row.ciphertext,
          created_at: row.createdAt,
          updated_at: row.updatedAt,
          deleted_at: row.deletedAt,
          pinned_at: row.pinnedAt,
          pin_updated_at: row.pinUpdatedAt,
          edited_at: row.editedAt ?? row.updatedAt,
        },
        p_base_version: baseVersion,
      })
      if (error) throw toError(error)
      return unwrap(data as PushResponse<NoteRow>, toNote)
    },
    async pushFolder(row: RemoteFolderWrite, baseVersion) {
      const { data, error } = await client.rpc('push_folder', {
        p_row: {
          id: row.id,
          parent_id: row.parentId,
          name_sealed: row.nameSealed,
          sort: row.sort,
          created_at: row.createdAt,
          updated_at: row.updatedAt,
          deleted_at: row.deletedAt,
        },
        p_base_version: baseVersion,
      })
      if (error) throw toError(error)
      return unwrap(data as PushResponse<FolderRow>, toFolder)
    },
    async pullLinkFolders(after, limit) {
      const { data, error } = await client
        .from('link_folders')
        .select(LINK_FOLDER_COLUMNS)
        .gt('seq', after)
        .order('seq')
        .limit(limit)
      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') return []
        throw toError(error)
      }
      return (data as LinkFolderRow[]).map(toLinkFolder)
    },
    async pushLinkFolder(row: RemoteLinkFolderWrite, baseVersion) {
      const { data, error } = await client.rpc('push_link_folder', {
        p_row: {
          id: row.id,
          name_sealed: row.nameSealed,
          sort: row.sort,
          created_at: row.createdAt,
          updated_at: row.updatedAt,
          deleted_at: row.deletedAt,
        },
        p_base_version: baseVersion,
      })
      if (error) {
        if (error.code === '42883' || error.code === 'PGRST202') return null
        throw toError(error)
      }
      return unwrap(data as PushResponse<LinkFolderRow>, toLinkFolder)
    },
    async pullLinkFolderItems(after, limit) {
      const { data, error } = await client
        .from('link_folder_items')
        .select(LINK_FOLDER_ITEM_COLUMNS)
        .gt('seq', after)
        .order('seq')
        .limit(limit)
      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') return []
        throw toError(error)
      }
      return (data as LinkFolderItemRow[]).map(toLinkFolderItem)
    },
    async pushLinkFolderItem(row: RemoteLinkFolderItemWrite, baseVersion) {
      const { data, error } = await client.rpc('push_link_folder_item', {
        p_row: {
          note_id: row.noteId,
          link_folder_id: row.linkFolderId,
          updated_at: row.updatedAt,
        },
        p_base_version: baseVersion,
      })
      if (error) {
        if (error.code === '42883' || error.code === 'PGRST202') return null
        throw toError(error)
      }
      return unwrap(data as PushResponse<LinkFolderItemRow>, toLinkFolderItem)
    },
    async pullFolderOrder(after, limit) {
      const { data, error } = await client
        .from('folder_order')
        .select(FOLDER_ORDER_COLUMNS)
        .gt('seq', after)
        .order('seq')
        .limit(limit)
      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') return []
        throw toError(error)
      }
      return (data as FolderOrderRow[]).map(toFolderOrder)
    },
    async pushFolderOrder(row: RemoteFolderOrderWrite, baseVersion) {
      const { data, error } = await client.rpc('push_folder_order', {
        p_row: {
          folder_key: row.folderKey,
          sort: row.sort,
          updated_at: row.updatedAt,
        },
        p_base_version: baseVersion,
      })
      if (error) {
        if (error.code === '42883' || error.code === 'PGRST202') return null
        throw toError(error)
      }
      return unwrap(data as PushResponse<FolderOrderRow>, toFolderOrder)
    },
    async pushRevision(row: RemoteNoteRevision) {
      const { error } = await client.rpc('push_note_revision', {
        p_row: {
          id: row.id,
          note_id: row.noteId,
          wrapped_key: row.wrappedKey,
          ciphertext: row.ciphertext,
          source: row.source,
          author: row.author,
          created_at: row.createdAt,
        },
      })
      // Older server without note_revisions migration yet: fail softly so sync stays healthy.
      if (error && error.code !== '42883' && error.code !== 'PGRST202') throw toError(error)
    },
    async pullRevisions(noteId: string, limit = 50): Promise<RemoteNoteRevision[]> {
      const { data, error } = await client
        .from('note_revisions')
        .select('id, note_id, wrapped_key, ciphertext, source, author, created_at')
        .eq('note_id', noteId)
        .order('created_at', { ascending: false })
        .limit(limit)
      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') return []
        throw toError(error)
      }
      type RevRow = {
        id: string
        note_id: string
        wrapped_key: string
        ciphertext: string
        source: NoteRevisionSource
        author: string
        created_at: number | string
      }
      return ((data ?? []) as RevRow[]).map((r) => ({
        id: r.id,
        noteId: r.note_id,
        wrappedKey: r.wrapped_key,
        ciphertext: r.ciphertext,
        source: r.source,
        author: r.author ?? '',
        createdAt: Number(r.created_at),
      }))
    },
  }
}
