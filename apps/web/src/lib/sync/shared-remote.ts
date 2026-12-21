import type {
  CommentEventKind,
  CommentNotification,
  FolderNote,
  NoteRevisionSource,
  RemoteSharedRevision,
  SaveResult,
  SharedFolderMembership,
  SharedMember,
  SharedRemote,
  SharedRole,
} from '@fixnote/core'
import type { SupabaseClient } from '@supabase/supabase-js'
import { toError } from '../errors'

type MemberRow = {
  user_id: string
  email: string
  role: SharedRole
  accepted: boolean
  invited_at: string
}

const toMember = (r: MemberRow): SharedMember => ({
  userId: r.user_id,
  email: r.email,
  role: r.role,
  accepted: r.accepted,
  invitedAt: Date.parse(r.invited_at),
})

/** When a shared note was last saved (`shared_notes.updated_at`): the time of its text. */
const savedAt = (v: unknown): number | null => {
  const ms = Date.parse(String(v))
  return Number.isFinite(ms) ? ms : null
}

/**
 * Shared notes and folders on Supabase (supabase/migrations/*_shared_notes.sql,
 * *_shared_invites.sql, *_shared_folders.sql): tables read, RPCs write.
 */
export function supabaseSharedRemote(client: SupabaseClient, userId: string): SharedRemote {
  const rpc = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await client.rpc(name, args)
    if (error) throw toError(error)
    return data as T
  }
  const members = async (table: string, key: string, id: string) => {
    const { data, error } = await client
      .from(table)
      .select('user_id, email, role, accepted, invited_at')
      .eq(key, id)
      .order('created_at')
    if (error) throw toError(error)
    return ((data ?? []) as MemberRow[]).map(toMember)
  }
  return {
    async memberships() {
      const { data, error } = await client
        .from('shared_note_members')
        .select(
          'note_id, role, wrapped_key, accepted, invited_at, shared_notes!inner(origin_note_id, owner_id, deleted_at)',
        )
        .eq('user_id', userId)
        .is('shared_notes.deleted_at', null)
      if (error) throw toError(error)
      type Row = {
        note_id: string
        role: SharedRole
        wrapped_key: string
        accepted: boolean
        invited_at: string
        shared_notes: { origin_note_id: string; owner_id: string }
      }
      return ((data ?? []) as unknown as Row[]).map((r) => ({
        sharedId: r.note_id,
        role: r.role,
        wrappedKey: r.wrapped_key,
        originNoteId: r.shared_notes.origin_note_id,
        ownerId: r.shared_notes.owner_id,
        accepted: r.accepted,
        invitedAt: Date.parse(r.invited_at),
      }))
    },
    async state(id) {
      const { data, error } = await client
        .from('shared_notes')
        .select('state, version, updated_at')
        .eq('id', id)
        .maybeSingle()
      if (error) throw toError(error)
      if (!data) return null
      return {
        state: data.state as string | null,
        version: Number(data.version),
        updatedAt: savedAt(data.updated_at),
      }
    },
    async versions(ids) {
      if (!ids.length) return []
      const { data, error } = await client
        .from('shared_notes')
        .select('id, version, updated_at')
        .in('id', ids)
      if (error) throw toError(error)
      return ((data ?? []) as { id: string; version: number; updated_at: string }[]).map((r) => ({
        sharedId: r.id,
        version: Number(r.version),
        updatedAt: savedAt(r.updated_at),
      }))
    },
    share: (origin, wrappedKey) =>
      rpc<string>('share_note', { p_origin: origin, p_wrapped_key: wrappedKey, p_state: null }),
    accept: (id) => rpc('accept_shared_note', { p_note: id }),
    saveState: (id, state, base) =>
      rpc<SaveResult>('save_shared_state', { p_note: id, p_state: state, p_base_version: base }),
    async findUser(email) {
      const rows = await rpc<{ user_id: string; public_key: string }[]>('find_user_key', {
        p_email: email,
      })
      const row = rows?.[0]
      return row ? { userId: row.user_id, publicKey: row.public_key } : null
    },
    addMember: (id, user, role, wrappedKey) =>
      rpc('add_shared_member', {
        p_note: id,
        p_user: user,
        p_role: role,
        p_wrapped_key: wrappedKey,
      }),
    setRole: (id, user, role) => rpc('set_shared_role', { p_note: id, p_user: user, p_role: role }),
    removeMember: (id, user) => rpc('remove_shared_member', { p_note: id, p_user: user }),
    unshare: (id) => rpc('unshare_note', { p_note: id }),
    members: (id) => members('shared_note_members', 'note_id', id),

    async folderMemberships() {
      const { data, error } = await client
        .from('shared_folder_members')
        .select(
          'folder_id, role, wrapped_key, accepted, invited_at, shared_folders!inner(origin_folder_id, owner_id, name, layout_version)',
        )
        .eq('user_id', userId)
      if (error) throw toError(error)
      type Row = {
        folder_id: string
        role: SharedRole
        wrapped_key: string
        accepted: boolean
        invited_at: string
        shared_folders: {
          origin_folder_id: string
          owner_id: string
          name: string
          layout_version: number
        }
      }
      return ((data ?? []) as unknown as Row[]).map(
        (r): SharedFolderMembership => ({
          folderId: r.folder_id,
          role: r.role,
          wrappedKey: r.wrapped_key,
          originFolderId: r.shared_folders.origin_folder_id,
          ownerId: r.shared_folders.owner_id,
          accepted: r.accepted,
          invitedAt: Date.parse(r.invited_at),
          name: r.shared_folders.name,
          layoutVersion: Number(r.shared_folders.layout_version),
        }),
      )
    },
    async folderLayout(id) {
      const { data, error } = await client
        .from('shared_folders')
        .select('layout, layout_version')
        .eq('id', id)
        .maybeSingle()
      if (error) throw toError(error)
      return data
        ? { state: data.layout as string | null, version: Number(data.layout_version) }
        : null
    },
    async folderNotes(folderIds) {
      if (!folderIds.length) return []
      const { data, error } = await client
        .from('shared_notes')
        .select('id, folder_id, folder_key, origin_note_id, created_by, deleted_at')
        .in('folder_id', folderIds)
      if (error) throw toError(error)
      type Row = {
        id: string
        folder_id: string
        folder_key: string | null
        origin_note_id: string
        created_by: string | null
        deleted_at: string | null
      }
      return ((data ?? []) as Row[]).map(
        (r): FolderNote => ({
          sharedId: r.id,
          folderId: r.folder_id,
          folderKey: r.folder_key ?? '',
          originNoteId: r.origin_note_id,
          createdBy: r.created_by,
          deleted: r.deleted_at !== null,
        }),
      )
    },
    shareFolder: (origin, wrappedKey, name) =>
      rpc<string>('share_folder', { p_origin: origin, p_wrapped_key: wrappedKey, p_name: name }),
    renameFolder: (id, name) => rpc('rename_shared_folder', { p_folder: id, p_name: name }),
    saveFolderLayout: (id, layout, base) =>
      rpc<SaveResult>('save_folder_layout', {
        p_folder: id,
        p_layout: layout,
        p_base_version: base,
      }),
    acceptFolder: (id) => rpc('accept_shared_folder', { p_folder: id }),
    addFolderMember: (id, user, role, wrappedKey) =>
      rpc('add_folder_member', {
        p_folder: id,
        p_user: user,
        p_role: role,
        p_wrapped_key: wrappedKey,
      }),
    setFolderRole: (id, user, role) =>
      rpc('set_folder_role', { p_folder: id, p_user: user, p_role: role }),
    removeFolderMember: (id, user) => rpc('remove_folder_member', { p_folder: id, p_user: user }),
    unshareFolder: (id) => rpc('unshare_folder', { p_folder: id }),
    folderMembers: (id) => members('shared_folder_members', 'folder_id', id),
    shareInFolder: (folderId, origin, folderKey) =>
      rpc<string>('share_note_in_folder', {
        p_folder: folderId,
        p_origin: origin,
        p_folder_key: folderKey,
      }),
    attachToFolder: (id, folderId, folderKey) =>
      rpc('attach_note_to_folder', { p_note: id, p_folder: folderId, p_folder_key: folderKey }),
    removeFromFolder: (id) => rpc('remove_note_from_folder', { p_note: id }),
    deleteFolderNote: (id) => rpc('delete_folder_note', { p_note: id }),
    // Files of a shared note: `shared/<note>/<file>` in the attachments bucket (*_shared_files.sql).
    async putFile(id, fileId, sealed) {
      const { error } = await client.storage
        .from('attachments')
        .upload(`shared/${id}/${fileId}`, sealed, {
          contentType: 'application/octet-stream',
          upsert: true,
        })
      if (error) throw new Error(error.message)
    },
    async getFile(id, fileId) {
      const { data, error } = await client.storage
        .from('attachments')
        .download(`shared/${id}/${fileId}`)
      if (error) return null
      return new Uint8Array(await data.arrayBuffer())
    },
    async commentEvents(): Promise<CommentNotification[]> {
      const { data, error } = await client
        .from('comment_events')
        .select('id, shared_note_id, thread_id, actor_id, actor_email, kind, created_at')
        .is('read_at', null)
        .order('created_at', { ascending: false })
        .limit(100)
      if (error) {
        // Older server without comment_events table yet: fail softly so sync stays healthy.
        if (error.code === '42P01' || error.code === 'PGRST205') return []
        throw toError(error)
      }
      type Row = {
        id: string
        shared_note_id: string
        thread_id: string
        actor_id: string
        actor_email: string
        kind: CommentEventKind
        created_at: string
      }
      return ((data ?? []) as Row[]).map((r) => ({
        id: r.id,
        sharedNoteId: r.shared_note_id,
        threadId: r.thread_id,
        actorId: r.actor_id,
        actorEmail: r.actor_email,
        kind: r.kind,
        createdAt: Date.parse(r.created_at),
      }))
    },
    async notifyComment(sharedId, threadId, mentions, isReply) {
      const { error } = await client.rpc('notify_comment', {
        p_note: sharedId,
        p_thread: threadId,
        p_mentions: mentions,
        p_is_reply: isReply,
      })
      if (error && error.code !== '42883' && error.code !== 'PGRST202') throw toError(error)
    },
    async markCommentsRead(sharedId, threadId) {
      const { error } = await client.rpc('mark_comments_read', {
        p_note: sharedId ?? null,
        p_thread: threadId ?? null,
      })
      if (error && error.code !== '42883' && error.code !== 'PGRST202') throw toError(error)
    },
    async knownEmails() {
      const [noteRows, folderRows] = await Promise.all([
        client
          .from('shared_note_members')
          .select('email, invited_at')
          .neq('user_id', userId)
          .order('invited_at', { ascending: false })
          .limit(200),
        client
          .from('shared_folder_members')
          .select('email, invited_at')
          .neq('user_id', userId)
          .order('invited_at', { ascending: false })
          .limit(200),
      ])
      type Row = { email: string; invited_at: string }
      const rows: Row[] = [
        ...((noteRows.error ? [] : (noteRows.data ?? [])) as Row[]),
        ...((folderRows.error ? [] : (folderRows.data ?? [])) as Row[]),
      ]
      rows.sort((a, b) => Date.parse(b.invited_at) - Date.parse(a.invited_at))
      const seen = new Set<string>()
      const out: string[] = []
      for (const r of rows) {
        const email = r.email?.trim()
        if (!email) continue
        const key = email.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push(email)
      }
      return out
    },
    async notifyInvite(kind, sharedId, recipientUserId) {
      try {
        await client.functions.invoke('notify-invite', {
          body: { kind, sharedId, recipientUserId },
        })
      } catch {
        // Best-effort email notification: never fail the invite itself.
      }
    },
    async pushSharedRevision(row) {
      const { error } = await client.rpc('push_shared_revision', {
        p_id: row.id,
        p_shared: row.sharedId,
        p_ciphertext: row.ciphertext,
        p_source: row.source,
        p_created_at: row.createdAt,
      })
      if (error && error.code !== '42883' && error.code !== 'PGRST202') throw toError(error)
    },
    async redactSharedRevision(sharedId, revisionId, ciphertext) {
      const { error } = await client.rpc('redact_shared_revision', {
        p_shared: sharedId,
        p_id: revisionId,
        p_ciphertext: ciphertext,
      })
      if (error && error.code !== '42883' && error.code !== 'PGRST202') throw toError(error)
    },
    async sharedRevisions(sharedId, limit = 50): Promise<RemoteSharedRevision[]> {
      const { data, error } = await client
        .from('shared_note_revisions')
        .select('id, shared_id, ciphertext, source, author_id, author_email, created_at')
        .eq('shared_id', sharedId)
        .order('created_at', { ascending: false })
        .limit(limit)
      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') return []
        throw toError(error)
      }
      type Row = {
        id: string
        shared_id: string
        ciphertext: string
        source: NoteRevisionSource
        author_id: string
        author_email: string
        created_at: number | string
      }
      return ((data ?? []) as Row[]).map((r) => ({
        id: r.id,
        sharedId: r.shared_id,
        ciphertext: r.ciphertext,
        source: r.source,
        authorId: r.author_id,
        authorEmail: r.author_email ?? '',
        createdAt: Number(r.created_at),
      }))
    },
  }
}
