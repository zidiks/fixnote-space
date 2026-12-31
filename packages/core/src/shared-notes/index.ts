import * as Y from 'yjs'
import { type AttachmentSource, type Attachments, attachmentIds } from '../attachments'
import { type CommentNotification, scrubYComments } from '../comments'
import {
  type AccountKeys,
  DecryptionError,
  decryptSharedAttachment,
  encryptSharedAttachment,
  newNoteKey,
  openFolderShareName,
  openKeyFromFolder,
  openOwnerOrBoxKey,
  openSealedBox,
  openSharedRevision,
  openSharedState,
  sealFolderShareName,
  sealKeyForFolder,
  sealOwnerKey,
  sealSharedRevision,
  sealSharedState,
  sealToPublicKey,
} from '../crypto'
import {
  MAX_REVISIONS_PER_NOTE,
  NoteHistory,
  type NoteRevisionSource,
  REVISION_FREEZE_IDLE_MS,
  REVISION_FREEZE_SPAN_MS,
} from '../notes/history'
import { deriveTitle } from '../notes/markdown'
import type { NotesRepo } from '../notes/repo'
import type { SqlDriver, SqlRow } from '../platform'
import {
  containsProtectedReference,
  type ProtectedReference,
  parseProtectedReference,
  protectedReferenceMatches,
} from '../privacy/reference'
import { type ProtectionChange, receivedProtection } from '../privacy/scrub'
import {
  applyLayout,
  EMPTY_LAYOUT,
  type Layout,
  readLayout,
  readReality,
  recordLocalChanges,
} from './layout'

/**
 * Notes and folders shared with other people. A shared note is a Yjs document; the server keeps it
 * sealed with the note's own key, and each member gets that key sealed to their public key. A
 * shared folder has a key of its own, sealed to each member the same way; the key of every note in
 * it is sealed with the folder key, so the folder's members read all of them. Every member's
 * device keeps a local note linked to each shared note (`notes.shared_id`) whose Markdown is
 * written from the document, so search, the assistant and MCP work as for any note; a member's
 * copy of a folder is a local folder (`folders.shared_id`). Both stay out of the personal sync.
 * Live editing (CollabSession) runs on the same document and key.
 */

export type SharedRole = 'owner' | 'admin' | 'edit' | 'view'
export type FolderRole = 'admin' | 'edit' | 'view'

/** An invitation not answered in this many days can no longer be accepted. */
export const INVITE_DAYS = 30
const INVITE_MS = INVITE_DAYS * 24 * 60 * 60 * 1000
/** A note deleted in a shared folder is deleted for everyone once its undo has run out. */
const DELETE_GRACE_MS = 15_000

/** This account in one shared note, as the server lists it. */
export interface SharedMembership {
  sharedId: string
  role: SharedRole
  /** The note key sealed to this account's public key. */
  wrappedKey: string
  /** The owner's note it was shared from. */
  originNoteId: string
  ownerId: string
  /** False while it is an invitation: the note joins this account's notes once accepted. */
  accepted: boolean
  /** When the invitation was (last) sent, ms. */
  invitedAt: number
}

/** This account in one shared folder, as the server lists it. */
export interface SharedFolderMembership {
  folderId: string
  role: SharedRole
  /** The folder key sealed to this account's public key. */
  wrappedKey: string
  /** The owner's folder it was shared from. */
  originFolderId: string
  ownerId: string
  accepted: boolean
  invitedAt: number
  /** The folder's name, sealed with the folder key. */
  name: string
  /** The version of its layout (`folderLayout`); the layout itself is fetched when newer. */
  layoutVersion: number
}

/** A note in a shared folder, as the server lists it. */
export interface FolderNote {
  sharedId: string
  folderId: string
  /** The note key sealed with the folder key. */
  folderKey: string
  originNoteId: string
  /** Who put it in the folder (their devices link their own note instead of copying it). */
  createdBy: string | null
  /** Deleted for everyone: devices delete their copy. */
  deleted: boolean
}

export interface SharedMember {
  userId: string
  email: string
  role: SharedRole
  /** False while invited and not yet accepted. */
  accepted: boolean
  invitedAt: number
}

/** A note or folder someone invited this account to, not accepted yet (and not expired). */
export interface SharedInvite {
  kind: 'note' | 'folder'
  /** The shared note's or shared folder's id. */
  sharedId: string
  /** Who invites (the owner). */
  from: string
  role: SharedRole
  /** The note's title or the folder's name. */
  title: string
}

export type SaveResult =
  | { ok: true; version: number }
  | { ok: false; version: number; state: string | null }

/** One revision of a shared note stored on the server, sealed with the note key. */
export interface RemoteSharedRevision {
  id: string
  sharedId: string
  ciphertext: string
  source: NoteRevisionSource
  authorId: string
  authorEmail: string
  createdAt: number
}

/** The server side (Supabase in the app, a fake in dev and tests). */
export interface SharedRemote {
  memberships(): Promise<SharedMembership[]>
  /**
   * The note's document. `updatedAt` (ms): when it was last saved, which is when its text last
   * changed as far as a device that takes it in can tell (null from an older fake).
   */
  state(
    sharedId: string,
  ): Promise<{ state: string | null; version: number; updatedAt?: number | null } | null>
  /**
   * The versions of these shared notes, without their documents: a sync fetches a document only
   * when its version moved (documents keep their whole history and grow). `updatedAt` as in
   * `state`.
   */
  versions(
    sharedIds: string[],
  ): Promise<{ sharedId: string; version: number; updatedAt?: number | null }[]>
  /** Shares a note (or returns the id it already has); the caller is its owner. */
  share(originNoteId: string, wrappedKey: string): Promise<string>
  /** The invited account accepts; declining is removeMember on oneself. */
  accept(sharedId: string): Promise<void>
  saveState(sharedId: string, state: string, baseVersion: number): Promise<SaveResult>
  findUser(email: string): Promise<{ userId: string; publicKey: string } | null>
  addMember(sharedId: string, userId: string, role: SharedRole, wrappedKey: string): Promise<void>
  setRole(sharedId: string, userId: string, role: SharedRole): Promise<void>
  removeMember(sharedId: string, userId: string): Promise<void>
  unshare(sharedId: string): Promise<void>
  members(sharedId: string): Promise<SharedMember[]>

  folderMemberships(): Promise<SharedFolderMembership[]>
  /** A shared folder's layout: its subfolders and where each note is, sealed with the folder key. */
  folderLayout(folderId: string): Promise<{ state: string | null; version: number } | null>
  /** The notes of shared folders this account is in (deleted ones as tombstones). */
  folderNotes(folderIds: string[]): Promise<FolderNote[]>
  /** Shares a folder (or returns the id it already has); the caller is its owner. */
  shareFolder(originFolderId: string, wrappedKey: string, name: string): Promise<string>
  renameFolder(folderId: string, name: string): Promise<void>
  acceptFolder(folderId: string): Promise<void>
  addFolderMember(
    folderId: string,
    userId: string,
    role: SharedRole,
    wrappedKey: string,
  ): Promise<void>
  setFolderRole(folderId: string, userId: string, role: SharedRole): Promise<void>
  /** Owner: removes someone. Anyone: leaves (or declines) with their own id. */
  removeFolderMember(folderId: string, userId: string): Promise<void>
  unshareFolder(folderId: string): Promise<void>
  folderMembers(folderId: string): Promise<SharedMember[]>
  /** Owner and editors: a note joins the folder. */
  shareInFolder(folderId: string, originNoteId: string, folderKey: string): Promise<string>
  /** The owner of both: a note already shared on its own joins the folder. */
  attachToFolder(sharedId: string, folderId: string, folderKey: string): Promise<void>
  /** Owner and editors: stores the folder's layout if nobody saved since `baseVersion`. */
  saveFolderLayout(folderId: string, layout: string, baseVersion: number): Promise<SaveResult>
  /** The folder's owner: a note leaves the folder. */
  removeFromFolder(sharedId: string): Promise<void>
  /** Owner and editors: a note of the folder is deleted for everyone. */
  deleteFolderNote(sharedId: string): Promise<void>

  /** Owner and editors: a file of the note, sealed with its key, for every member. */
  putFile(sharedId: string, fileId: string, sealed: Uint8Array): Promise<void>
  /** Members: a file of the note; null when the server has none. */
  getFile(sharedId: string, fileId: string): Promise<Uint8Array | null>

  /** Unread comment & @mention notifications for the signed-in account. */
  commentEvents?(): Promise<CommentNotification[]>
  /** Owner and editors: notify other accepted members of a new comment or reply. */
  notifyComment?(
    sharedId: string,
    threadId: string,
    mentions: string[],
    isReply: boolean,
  ): Promise<void>
  /** Mark unread comment notifications as read (all, per note, or per thread). */
  markCommentsRead?(sharedId?: string, threadId?: string): Promise<void>
  /** Emails of people this account already shares notes or folders with (either direction). */
  knownEmails?(): Promise<string[]>
  /** Best-effort email notification to an invited user (zero-knowledge: no titles or content). */
  notifyInvite?(kind: 'note' | 'folder', sharedId: string, recipientUserId: string): Promise<void>
  /** Owner/admin/editors: upload an E2EE revision snapshot of a shared note. */
  pushSharedRevision?(row: {
    id: string
    sharedId: string
    ciphertext: string
    source: NoteRevisionSource
    createdAt: number
  }): Promise<void>
  /** Accepted members: list cloud E2EE revision snapshots of a shared note (newest first). */
  sharedRevisions?(sharedId: string, limit?: number): Promise<RemoteSharedRevision[]>
  /** Owner/admin/editors: overwrite a shared revision's ciphertext after scrubbing a secret. */
  redactSharedRevision?(sharedId: string, revisionId: string, ciphertext: string): Promise<void>
}

/** Markdown ⇄ the editor's Yjs document. Needs the editor schema, so the app provides it. */
export interface DocProjector {
  toMarkdown(state: Uint8Array): string
  /** The document changed (as little as possible) to read `markdown`; a new one from null. */
  fromMarkdown(state: Uint8Array | null, markdown: string): Uint8Array
}

export interface SharedDoc {
  sharedId: string
  noteId: string
  role: SharedRole
  noteKey: string
  state: Uint8Array | null
  serverVersion: number
  dirty: boolean
  /** The shared folder it came through, if any. */
  folderSharedId: string | null
}

/** A shared folder on this device. */
export interface SharedFolder {
  sharedId: string
  /** The local folder (the owner's own, or a member's copy). */
  folderId: string
  role: SharedRole
  owner: boolean
}

export interface SharedSyncReport {
  /** Notes that joined this account's notes (accepted on another device, or its own shares). */
  added: { noteId: string; title: string }[]
  /** Shared notes no longer shared with this account; the owner keeps the note, others lose it. */
  removed: { sharedId: string; kept: boolean }[]
  /** Local folders that were someone's shared folder and are gone (access lost). */
  removedFolders: string[]
  /** Shared folders made, renamed or forgotten here (the folder list needs a refresh). */
  folders: number
  /** Shared notes where this account's role changed. */
  roles: { sharedId: string; role: SharedRole }[]
  /** Invitations waiting for an answer (note and folder ids). */
  invites: string[]
  /** Shared notes whose stored document changed (the server's edits, or edits made outside). */
  pulled: number
  /** The `sharedId`s of notes pulled in this sync, so only open editors of those notes refresh. */
  pulledIds: string[]
  /** Local notes newly linked to a shared folder in this sync. */
  linked: number
  pushed: number
  /** True when editable shared docs or folder layouts remain dirty (e.g. contention retries). */
  hasPending: boolean
  /**
   * Shared notes that could not be opened with any key this account has (sealed with another
   * key by a device that went wrong). The rest of the sync goes on; the owner's devices repair it.
   */
  unreadable: string[]
}

/** No account with that email (or it has not set up its keys yet). */
export class PersonNotFoundError extends Error {
  constructor(readonly email: string) {
    super(`No Fixnote account for ${email}`)
    this.name = 'PersonNotFoundError'
  }
}

interface DocRow extends SqlRow {
  shared_id: string
  note_id: string
  role: string
  note_key: string
  state: Uint8Array | null
  server_version: number
  dirty: number
  projected: string | null
  folder_shared_id: string | null
}

interface FolderRow extends SqlRow {
  shared_id: string
  folder_id: string
  role: string
  folder_key: string
  owner_id: string
  name: string | null
  layout: Uint8Array | null
  layout_version: number
  layout_dirty: number
  layout_projected: string | null
}

/** A shared note this account has now, directly or through a folder. */
interface Access {
  sharedId: string
  role: SharedRole
  noteKey: () => string
  /** True when the key was authenticated with the owner's symmetric account wrapKey. */
  authenticKey?: boolean
  originNoteId: string
  /** This account made it: its own note is linked, not copied. */
  own: boolean
  createdBy: string | null
  folderSharedId: string | null
}

const MAX_SAVE_ATTEMPTS = 3
export const canEdit = (role: SharedRole) => role === 'owner' || role === 'admin' || role === 'edit'
export const canEditSkills = (role: SharedRole) => role === 'owner' || role === 'admin'
const RANK: Record<SharedRole, number> = { owner: 0, admin: 1, edit: 2, view: 3 }
const stronger = (a: SharedRole, b: SharedRole) => (RANK[a] <= RANK[b] ? a : b)
const merge = (a: Uint8Array | null, b: Uint8Array) => (a ? Y.mergeUpdates([a, b]) : b)

function compactProtectedState(
  state: Uint8Array,
  markdown: string,
  values?: readonly string[],
): Uint8Array {
  const hasValues = Boolean(values?.some(Boolean))
  if (!containsProtectedReference(markdown) && !hasValues) return state
  // mergeUpdates retains deleted structs. Applying to a fresh GC-enabled doc removes
  // their content while keeping the clock and delete set that live peers need.
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, state)
    if (values?.length && scrubYComments(doc, values)) {
      const compacted = new Y.Doc()
      try {
        Y.applyUpdate(compacted, Y.encodeStateAsUpdate(doc))
        return Y.encodeStateAsUpdate(compacted)
      } finally {
        compacted.destroy()
      }
    }
    return Y.encodeStateAsUpdate(doc)
  } finally {
    doc.destroy()
  }
}

export class SharedNotes {
  private readonly db: SqlDriver
  private readonly repo: NotesRepo
  private readonly keys: AccountKeys
  private readonly remote: SharedRemote
  private readonly projector: DocProjector
  private readonly userId: string
  private readonly now: () => number
  private readonly detachProtected?: (
    sharedId: string,
    content: string,
  ) => Promise<Record<string, string>>
  private readonly readProtectedValues?: (ref: ProtectedReference) => Promise<readonly string[]>
  /** State writes one at a time (the editor and sync both merge into the same row). */
  private queue: Promise<unknown> = Promise.resolve()
  /** One sync at a time (accepting runs one too); a second one waits for the first. */
  private syncing: Promise<unknown> = Promise.resolve()

  constructor(opts: {
    db: SqlDriver
    repo: NotesRepo
    keys: AccountKeys
    remote: SharedRemote
    projector: DocProjector
    userId: string
    now?: () => number
    detachProtected?: (sharedId: string, content: string) => Promise<Record<string, string>>
    readProtectedValues?: (ref: ProtectedReference) => Promise<readonly string[]>
  }) {
    this.db = opts.db
    this.repo = opts.repo
    this.keys = opts.keys
    this.remote = opts.remote
    this.projector = opts.projector
    this.userId = opts.userId
    this.now = opts.now ?? Date.now
    this.detachProtected = opts.detachProtected
    this.readProtectedValues = opts.readProtectedValues
  }

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => undefined)
    return run
  }

  private expired(invitedAt: number): boolean {
    return invitedAt < this.now() - INVITE_MS
  }

  /** Whether an invitation sent at `invitedAt` can no longer be accepted. */
  isExpired(member: { accepted: boolean; invitedAt: number }): boolean {
    return !member.accepted && this.expired(member.invitedAt)
  }

  /**
   * Uploads the files that the shared notes this account may edit use and that are not under the
   * note on the server yet, sealed with the note key, so every member can open them. Files this
   * device does not have are someone else's to upload. Returns how many went up.
   */
  async pushFiles(attachments: Attachments): Promise<number> {
    const rows = await this.db.query<{ shared_id: string; note_key: string; content: string }>(
      `SELECT d.shared_id, d.note_key, n.content FROM shared_docs d
         JOIN notes n ON n.shared_id = d.shared_id AND n.deleted_at IS NULL
        WHERE d.role IN ('owner', 'admin', 'edit')`,
    )
    let sent = 0
    for (const row of rows) {
      const done = new Set(
        (
          await this.db.query<{ attachment_id: string }>(
            'SELECT attachment_id FROM shared_files WHERE shared_id = ?',
            [row.shared_id],
          )
        ).map((r) => r.attachment_id),
      )
      for (const id of attachmentIds(row.content)) {
        if (done.has(id)) continue
        const file = await attachments.local(id)
        if (!file) continue
        const sealed = encryptSharedAttachment(
          row.note_key,
          row.shared_id,
          id,
          file.mime,
          file.bytes,
        )
        try {
          await this.remote.putFile(row.shared_id, id, sealed)
        } catch {
          // Not allowed or offline: tried again with the next sync.
          continue
        }
        await this.markFile(row.shared_id, id)
        sent++
      }
    }
    return sent
  }

  /** Files of shared notes: tried under each shared note that uses the file, with its key. */
  fileSource(): AttachmentSource {
    return {
      fetch: async (id) => {
        const rows = await this.db.query<{ shared_id: string; note_key: string }>(
          `SELECT d.shared_id, d.note_key FROM shared_docs d
             JOIN notes n ON n.shared_id = d.shared_id
            WHERE n.content LIKE ?`,
          [`%attachment:${id}%`],
        )
        for (const row of rows) {
          const sealed = await this.remote.getFile(row.shared_id, id).catch(() => null)
          if (!sealed) continue
          const file = decryptSharedAttachment(row.note_key, row.shared_id, id, sealed)
          await this.markFile(row.shared_id, id)
          return file
        }
        return null
      },
    }
  }

  private async markFile(sharedId: string, fileId: string) {
    await this.db.execute(
      'INSERT OR IGNORE INTO shared_files (shared_id, attachment_id) VALUES (?, ?)',
      [sharedId, fileId],
    )
  }

  async doc(sharedId: string): Promise<SharedDoc | null> {
    const [row] = await this.db.query<DocRow>('SELECT * FROM shared_docs WHERE shared_id = ?', [
      sharedId,
    ])
    return row ? toDoc(row) : null
  }

  async putProtectedFragment(sharedId: string, fragmentId: string, ciphertext: Uint8Array) {
    const doc = await this.doc(sharedId)
    if (!doc || !canEdit(doc.role)) throw new Error('Cannot edit this shared note')
    await this.remote.putFile(sharedId, fragmentId, ciphertext)
  }

  async getProtectedFragment(sharedId: string, fragmentId: string) {
    return (await this.doc(sharedId)) ? this.remote.getFile(sharedId, fragmentId) : null
  }

  /** Uploads dirty local revision snapshots of editable shared notes, sealed with each note key. */
  private async pushRevisions(sharedId?: string) {
    if (!this.remote.pushSharedRevision) return
    const rows = await this.db.query<{
      id: string
      content: string
      source: string
      created_at: number
      started_at: number | null
      local_rev: number
      shared_id: string
      note_key: string
    }>(
      sharedId
        ? `SELECT r.id, r.content, r.source, r.created_at, r.started_at, r.local_rev, d.shared_id, d.note_key
             FROM note_revisions r
             JOIN shared_docs d ON d.note_id = r.note_id
            WHERE r.dirty = 1 AND d.shared_id = ? AND d.role IN ('owner', 'admin', 'edit')
            ORDER BY r.created_at ASC LIMIT 50`
        : `SELECT r.id, r.content, r.source, r.created_at, r.started_at, r.local_rev, d.shared_id, d.note_key
             FROM note_revisions r
             JOIN shared_docs d ON d.note_id = r.note_id
            WHERE r.dirty = 1 AND d.role IN ('owner', 'admin', 'edit')
            ORDER BY r.created_at ASC LIMIT 50`,
      sharedId ? [sharedId] : [],
    )
    const now = this.now()
    for (const r of rows) {
      // Freeze-before-push: wait until an active local edit bucket closes before uploading in background sync.
      if (!sharedId && r.source === 'edit') {
        const createdAt = Number(r.created_at)
        const startedAt = Number(r.started_at ?? createdAt)
        if (
          now - createdAt < REVISION_FREEZE_IDLE_MS &&
          now - startedAt < REVISION_FREEZE_SPAN_MS
        ) {
          continue
        }
      }
      const ciphertext = sealSharedRevision(r.note_key, r.shared_id, r.id, r.content)
      try {
        await this.remote.pushSharedRevision({
          id: r.id,
          sharedId: r.shared_id,
          ciphertext,
          source: r.source as NoteRevisionSource,
          createdAt: Number(r.created_at),
        })
      } catch {
        // If another author originally created this revision and we scrubbed a secret from it,
        // try the dedicated redaction RPC before giving up for this sync pass.
        if (this.remote.redactSharedRevision) {
          try {
            await this.remote.redactSharedRevision(r.shared_id, r.id, ciphertext)
          } catch {
            continue
          }
        } else {
          continue
        }
      }
      await this.db.execute('UPDATE note_revisions SET dirty = 0 WHERE id = ? AND local_rev = ?', [
        r.id,
        Number(r.local_rev),
      ])
    }
  }

  /**
   * Pulls a shared note's cloud E2EE revision history on demand (with server-stamped author
   * emails) and caches it in local SQLite. Uploads this device's dirty revisions for the note
   * first if editable.
   */
  async fetchRevisions(sharedId: string): Promise<number> {
    const doc = await this.doc(sharedId)
    if (!doc) return 0
    if (canEdit(doc.role)) await this.pushRevisions(sharedId).catch(() => undefined)
    if (!this.remote.sharedRevisions) return 0
    const remote = await this.remote.sharedRevisions(sharedId, MAX_REVISIONS_PER_NOTE)
    // Load any protected fragment values currently referenced by this note so pulled revisions
    // from before protection never re-expose plaintext secrets locally.
    const scrubs: { reference: string; values: readonly string[] }[] = []
    if (this.readProtectedValues) {
      const note = await this.repo.getNote(doc.noteId)
      if (note && containsProtectedReference(note.content)) {
        const seen = new Set<string>()
        for (const match of protectedReferenceMatches(note.content)) {
          const reference = match[0]
          if (seen.has(reference)) continue
          seen.add(reference)
          const ref = parseProtectedReference(reference)
          if (!ref) continue
          const values = await this.readProtectedValues(ref).catch(() => [])
          if (values.length) scrubs.push({ reference, values })
        }
      }
    }
    const decrypted: {
      id: string
      content: string
      source: NoteRevisionSource
      author: string
      createdAt: number
    }[] = []
    for (const r of remote) {
      try {
        let content = openSharedRevision(doc.noteKey, sharedId, r.id, r.ciphertext)
        for (const s of scrubs) {
          for (const v of s.values) {
            if (v) content = content.replaceAll(v, s.reference)
          }
        }
        decrypted.push({
          id: r.id,
          content,
          source: r.source,
          author: r.authorEmail,
          createdAt: r.createdAt,
        })
      } catch {
        // Skip unreadable revisions without breaking the rest of the history list.
      }
    }
    await new NoteHistory(this.db).mergeRemote(doc.noteId, decrypted)
    return decrypted.length
  }

  /** The shared folder behind a local folder, if it is one. */
  async folder(localFolderId: string): Promise<SharedFolder | null> {
    const [row] = await this.db.query<FolderRow>(
      'SELECT * FROM shared_folders WHERE folder_id = ?',
      [localFolderId],
    )
    return row ? toFolder(row, this.userId) : null
  }

  /**
   * The shared folder a local folder is in (itself or a parent), for its notes: what this account
   * may do there. Null when not in a shared folder.
   */
  async folderOf(localFolderId: string | null): Promise<SharedFolder | null> {
    if (!localFolderId) return null
    const [row] = await this.db.query<FolderRow>(
      `WITH RECURSIVE up(id, parent_id) AS (
          SELECT id, parent_id FROM folders WHERE id = ?
          UNION SELECT f.id, f.parent_id FROM folders f JOIN up ON f.id = up.parent_id)
        SELECT s.* FROM shared_folders s JOIN up ON s.folder_id = up.id LIMIT 1`,
      [localFolderId],
    )
    return row ? toFolder(row, this.userId) : null
  }

  // ── Sharing notes ──────────────────────────────────────────────────────────

  /** Shares one of this account's notes; returns the shared note's id. */
  async share(noteId: string): Promise<string> {
    const note = await this.repo.getNote(noteId)
    if (!note) throw new Error(`Note ${noteId} not found`)
    if (note.sharedId) return note.sharedId
    const wrapped = sealOwnerKey(this.keys, noteId, newNoteKey())
    // The server's copy is filled by the first push (it merges with one another device may have made).
    const sharedId = await this.remote.share(noteId, wrapped)
    // The server may have had it already (shared from another device, or an earlier answer was
    // lost): its key is the note's, not the one made here.
    const mine = (await this.remote.memberships()).find((m) => m.sharedId === sharedId)
    const noteKey = openOwnerOrBoxKey(this.keys, noteId, mine?.wrappedKey ?? wrapped).key
    // If another device already created the shared row, reuse its canonical key and remote Yjs doc
    // instead of creating a second independent Yjs doc (which would duplicate the text on merge).
    const raced = Boolean(mine && mine.wrappedKey !== wrapped)
    const existingRemote = raced ? await this.remote.state(sharedId) : null
    let shouldPush = false
    await this.locked(async () => {
      const latest = (await this.repo.getNote(noteId)) ?? note
      let state: Uint8Array | null = null
      let version = 0
      let dirty = 0
      if (existingRemote?.state) {
        const remoteState = openSharedState(noteKey, sharedId, existingRemote.state)
        state = this.projector.fromMarkdown(remoteState, latest.content)
        version = existingRemote.version
        dirty = state === remoteState ? 0 : 1
      } else if (!raced) {
        state = this.projector.fromMarkdown(null, latest.content)
        dirty = 1
      }
      shouldPush = dirty === 1 && state !== null
      await this.db.execute(
        `INSERT OR REPLACE INTO shared_docs
           (shared_id, note_id, role, note_key, state, server_version, dirty, projected, created_by)
         VALUES (?, ?, 'owner', ?, ?, ?, ?, ?, ?)`,
        [sharedId, noteId, noteKey, state, version, dirty, latest.content, this.userId],
      )
      await this.db.execute('UPDATE notes SET shared_id = ? WHERE id = ?', [sharedId, noteId])
      await this.migrateLinkFolderItem(noteId, sharedId)
    })
    if (shouldPush) await this.push(sharedId)
    return sharedId
  }

  /** Invites a person by email. Throws PersonNotFoundError if they have no account. */
  async invite(sharedId: string, email: string, role: 'edit' | 'view'): Promise<void> {
    const doc = await this.doc(sharedId)
    if (!doc) throw new Error('Not a shared note')
    const person = await this.findPerson(email)
    await this.remote.addMember(
      sharedId,
      person.userId,
      role,
      sealToPublicKey(person.publicKey, doc.noteKey),
    )
    void this.remote.notifyInvite?.('note', sharedId, person.userId).catch(() => undefined)
  }

  /** Known collaborator emails from notes and folders shared in either direction. */
  async knownEmails(): Promise<string[]> {
    if (!this.remote.knownEmails) return []
    return this.remote.knownEmails()
  }

  private async findPerson(email: string) {
    const person = await this.remote.findUser(email)
    if (!person) throw new PersonNotFoundError(email)
    return person
  }

  members(sharedId: string): Promise<SharedMember[]> {
    return this.remote.members(sharedId)
  }

  /**
   * Accepted collaborators on a shared note, merging direct note members and the parent shared
   * folder's members (if any), deduplicated by userId with the stronger role kept.
   */
  async collaborators(sharedId: string): Promise<SharedMember[]> {
    const doc = await this.doc(sharedId)
    const [noteMembers, folderMembers] = await Promise.all([
      this.remote.members(sharedId).catch(() => [] as SharedMember[]),
      doc?.folderSharedId
        ? this.remote.folderMembers(doc.folderSharedId).catch(() => [] as SharedMember[])
        : Promise.resolve([] as SharedMember[]),
    ])
    const byId = new Map<string, SharedMember>()
    for (const m of [...noteMembers, ...folderMembers]) {
      if (!m.accepted) continue
      const existing = byId.get(m.userId)
      if (!existing || RANK[m.role] < RANK[existing.role]) {
        byId.set(m.userId, m)
      }
    }
    return [...byId.values()]
  }

  /** Unread comment & @mention notifications for this account. */
  async unreadCommentEvents(): Promise<CommentNotification[]> {
    if (!this.remote.commentEvents) return []
    return this.remote.commentEvents()
  }

  /** Notify other members of a shared note about a new comment or reply. */
  async notifyComment(
    sharedId: string,
    threadId: string,
    mentions: string[] = [],
    isReply = false,
  ): Promise<void> {
    if (!this.remote.notifyComment) return
    await this.remote.notifyComment(sharedId, threadId, mentions, isReply)
  }

  /** Mark unread comment notifications as read (all, per note, or per thread). */
  async markCommentsRead(sharedId?: string, threadId?: string): Promise<void> {
    if (!this.remote.markCommentsRead) return
    await this.remote.markCommentsRead(sharedId, threadId)
  }

  setRole(sharedId: string, userId: string, role: 'edit' | 'view'): Promise<void> {
    return this.remote.setRole(sharedId, userId, role)
  }

  removeMember(sharedId: string, userId: string): Promise<void> {
    return this.remote.removeMember(sharedId, userId)
  }

  /** A member leaves: the note disappears from their devices. */
  async leave(sharedId: string): Promise<void> {
    await this.remote.removeMember(sharedId, this.userId)
    await this.drop(sharedId, 'delete')
  }

  /** The owner stops sharing: the others lose the note, the owner keeps it as a personal note. */
  async unshare(sharedId: string): Promise<void> {
    await this.prepareProtectedDetach(sharedId)
    await this.remote.unshare(sharedId)
    await this.drop(sharedId, 'keep')
  }

  // ── Invitations ────────────────────────────────────────────────────────────

  /** Invitations waiting for an answer, with who sent them and the note's title or folder's name. */
  async invites(): Promise<SharedInvite[]> {
    const [notes, folders] = await Promise.all([
      this.remote.memberships(),
      this.remote.folderMemberships(),
    ])
    const noteInvites = notes
      .filter((m) => !m.accepted && !this.expired(m.invitedAt))
      .map(async (m): Promise<SharedInvite> => {
        const [remote, members] = await Promise.all([
          this.remote.state(m.sharedId),
          this.remote.members(m.sharedId),
        ])
        let title = ''
        try {
          if (remote?.state) {
            const key = openSealedBox(this.keys, m.wrappedKey)
            title = deriveTitle(
              this.projector.toMarkdown(openSharedState(key, m.sharedId, remote.state)),
            )
          }
        } catch {
          // A title that cannot be read is left out; the invitation still shows who sent it.
        }
        return { kind: 'note', sharedId: m.sharedId, from: ownerOf(members), role: m.role, title }
      })
    const folderInvites = folders
      .filter((m) => !m.accepted && !this.expired(m.invitedAt))
      .map(async (m): Promise<SharedInvite> => {
        const members = await this.remote.folderMembers(m.folderId)
        return {
          kind: 'folder',
          sharedId: m.folderId,
          from: ownerOf(members),
          role: m.role,
          title: this.folderName(m) ?? '',
        }
      })
    return Promise.all([...folderInvites, ...noteInvites])
  }

  /** Accepts an invitation to a note: it joins this account's notes. Returns its local id. */
  async accept(sharedId: string): Promise<string> {
    await this.remote.accept(sharedId)
    await this.sync()
    const doc = await this.doc(sharedId)
    if (!doc) throw new Error('Not invited')
    return doc.noteId
  }

  /** Declines an invitation to a note. */
  decline(sharedId: string): Promise<void> {
    return this.remote.removeMember(sharedId, this.userId)
  }

  /** Accepts an invitation to a folder: it and its notes join. Returns the local folder id. */
  async acceptFolder(folderId: string): Promise<string> {
    await this.remote.acceptFolder(folderId)
    await this.sync()
    const [row] = await this.db.query<FolderRow>(
      'SELECT * FROM shared_folders WHERE shared_id = ?',
      [folderId],
    )
    if (!row) throw new Error('Not invited')
    return row.folder_id
  }

  declineFolder(folderId: string): Promise<void> {
    return this.remote.removeFolderMember(folderId, this.userId)
  }

  // ── Sharing folders ────────────────────────────────────────────────────────

  /** Shares one of this account's folders (with its notes); returns the shared folder's id. */
  async shareFolder(localFolderId: string): Promise<string> {
    const existing = await this.folder(localFolderId)
    if (existing) return existing.sharedId
    const [folder] = await this.db.query<{ name: string }>(
      'SELECT name FROM folders WHERE id = ? AND deleted_at IS NULL',
      [localFolderId],
    )
    if (!folder) throw new Error(`Folder ${localFolderId} not found`)
    const folderKey = newNoteKey()
    const sharedId = await this.remote.shareFolder(
      localFolderId,
      sealOwnerKey(this.keys, localFolderId, folderKey),
      sealFolderShareName(folderKey, localFolderId, folder.name),
    )
    await this.db.execute(
      `INSERT OR REPLACE INTO shared_folders (shared_id, folder_id, role, folder_key, owner_id, name)
       VALUES (?, ?, 'owner', ?, ?, ?)`,
      [sharedId, localFolderId, folderKey, this.userId, folder.name],
    )
    await this.migrateFolderOrder(localFolderId, sharedId, true)
    // Its notes go up now, so people invited next find them there.
    await this.sync()
    return sharedId
  }

  async inviteToFolder(folderId: string, email: string, role: FolderRole): Promise<void> {
    const [row] = await this.db.query<FolderRow>(
      'SELECT * FROM shared_folders WHERE shared_id = ?',
      [folderId],
    )
    if (!row) throw new Error('Not a shared folder')
    const person = await this.findPerson(email)
    await this.remote.addFolderMember(
      folderId,
      person.userId,
      role,
      sealToPublicKey(person.publicKey, row.folder_key),
    )
    void this.remote.notifyInvite?.('folder', folderId, person.userId).catch(() => undefined)
  }

  folderMembers(folderId: string): Promise<SharedMember[]> {
    return this.remote.folderMembers(folderId)
  }

  setFolderRole(folderId: string, userId: string, role: FolderRole): Promise<void> {
    return this.remote.setFolderRole(folderId, userId, role)
  }

  removeFolderMember(folderId: string, userId: string): Promise<void> {
    return this.remote.removeFolderMember(folderId, userId)
  }

  /** A member leaves a folder: it and its notes disappear from their devices. */
  async leaveFolder(folderId: string): Promise<void> {
    await this.remote.removeFolderMember(folderId, this.userId)
    await this.sync()
  }

  /** The owner stops sharing a folder: the others lose it, the owner keeps folder and notes. */
  async unshareFolder(folderId: string): Promise<void> {
    await this.prepareFolderProtectedDetach(folderId)
    await this.remote.unshareFolder(folderId)
    await this.sync()
  }

  // ── Editing ────────────────────────────────────────────────────────────────

  /**
   * The editor saves a shared note: its document, and its Markdown into the note, in one step, so
   * sync never sees one without the other. An edit made to the note outside the editor since the
   * last save (MCP, Telegram) is taken into the document first; then the merged state is returned
   * for the editor to take in, else null. `taken`: the editor already shows the note's current
   * text (the assistant's change typed in), so there is nothing to take in.
   */
  async saveDoc(
    sharedId: string,
    update: Uint8Array,
    markdown: string,
    opts: {
      taken?: boolean
      onlyIfOutside?: boolean
      protect?: ProtectionChange
      base?: string
      historySource?: NoteRevisionSource
      historyAuthor?: string
    } = {},
  ): Promise<Uint8Array | null> {
    return this.locked(async () => {
      const doc = await this.doc(sharedId)
      // A viewer's copy comes from the server only (sync pulls it). That also keeps out edits an
      // editor made just before losing the right to edit, which were dropped then.
      if (!doc || !canEdit(doc.role)) {
        if (opts.protect) throw new Error('Cannot edit this shared note')
        return null
      }
      const outside = opts.taken ? null : await this.absorbOutsideEdits(doc, markdown)
      if (opts.onlyIfOutside && !outside) return null
      const combined = merge(outside ?? doc.state, update)
      const text = outside ? this.projector.toMarkdown(combined) : markdown
      const state = compactProtectedState(combined, text, opts.protect?.values)
      await this.repo.updateContent(doc.noteId, text, {
        ...(opts.historySource ? { historySource: opts.historySource } : {}),
        ...(opts.historyAuthor ? { historyAuthor: opts.historyAuthor } : {}),
        ...(opts.protect
          ? { protect: opts.protect, base: opts.base, protectedSharedState: { sharedId, state } }
          : {}),
      })
      if (!opts.protect) {
        await this.db.execute(
          'UPDATE shared_docs SET state = ?, projected = ?, dirty = 1 WHERE shared_id = ?',
          [state, text, sharedId],
        )
      }
      return outside ? state : null
    })
  }

  // ── Sync ───────────────────────────────────────────────────────────────────

  /** Brings shared notes and folders up to date both ways. */
  sync(): Promise<SharedSyncReport> {
    const run = this.syncing.then(
      () => this.syncOnce(),
      () => this.syncOnce(),
    )
    this.syncing = run.catch(() => undefined)
    return run
  }

  private async syncOnce(): Promise<SharedSyncReport> {
    const report: SharedSyncReport = {
      added: [],
      removed: [],
      removedFolders: [],
      folders: 0,
      roles: [],
      invites: [],
      pulled: 0,
      pulledIds: [],
      linked: 0,
      pushed: 0,
      hasPending: false,
      unreadable: [],
    }
    const [notes, allFolders] = await Promise.all([
      this.remote.memberships(),
      this.remote.folderMemberships(),
    ])
    const waiting = (m: { accepted: boolean; invitedAt: number }) =>
      !m.accepted && !this.expired(m.invitedAt)
    report.invites = [
      ...allFolders.filter(waiting).map((m) => m.folderId),
      ...notes.filter(waiting).map((m) => m.sharedId),
    ]

    // Folders first: this device's copies of them.
    const folders: SharedFolderMembership[] = []
    const settled: SharedFolderMembership[] = []
    for (const f of allFolders.filter((m) => m.accepted)) {
      const linked = await this.linkFolder(f, report)
      if (linked === 'gone') continue
      folders.push(f)
      if (linked === 'ok') settled.push(f)
    }

    // Every note this account has, directly or through a folder.
    const access = new Map<string, Access>()
    for (const m of notes.filter((n) => n.accepted)) {
      const isOwner = m.ownerId === this.userId
      access.set(m.sharedId, {
        sharedId: m.sharedId,
        role: m.role,
        noteKey: () =>
          isOwner
            ? openOwnerOrBoxKey(this.keys, m.originNoteId, m.wrappedKey).key
            : openSealedBox(this.keys, m.wrappedKey),
        authenticKey: isOwner && m.wrappedKey.startsWith('v1.'),
        originNoteId: m.originNoteId,
        own: isOwner,
        createdBy: m.ownerId,
        folderSharedId: null,
      })
    }
    const tombstones = new Set<string>()
    if (folders.length) {
      const byId = new Map(folders.map((f) => [f.folderId, f]))
      const keys = new Map<string, string>()
      for (const [id, f] of byId) {
        keys.set(
          id,
          f.ownerId === this.userId
            ? openOwnerOrBoxKey(this.keys, f.originFolderId, f.wrappedKey).key
            : openSealedBox(this.keys, f.wrappedKey),
        )
      }
      for (const n of await this.remote.folderNotes([...byId.keys()])) {
        const f = byId.get(n.folderId)
        const folderKey = keys.get(n.folderId)
        if (!f || !folderKey) continue
        if (n.deleted) {
          tombstones.add(n.sharedId)
          continue
        }
        const direct = access.get(n.sharedId)
        access.set(n.sharedId, {
          sharedId: n.sharedId,
          role: direct ? stronger(direct.role, f.role) : f.role,
          noteKey:
            direct?.noteKey ??
            (() => openKeyFromFolder(folderKey, n.folderId, n.folderKey, n.originNoteId)),
          originNoteId: n.originNoteId,
          own: direct?.own || n.createdBy === this.userId,
          createdBy: n.createdBy ?? direct?.createdBy ?? null,
          folderSharedId: n.folderId,
        })
      }
    }

    for (const a of access.values()) {
      try {
        const before = await this.doc(a.sharedId)
        if (before) await this.checkKey(a, before)
        const added = await this.link(a)
        if (added) report.added.push(added)
        if (before && before.role !== a.role)
          report.roles.push({ sharedId: a.sharedId, role: a.role })
      } catch (err) {
        // One note that cannot be opened does not stop the others.
        if (!(err instanceof DecryptionError)) throw err
        report.unreadable.push(a.sharedId)
      }
    }
    for (const row of await this.db.query<DocRow>('SELECT shared_id, role FROM shared_docs')) {
      if (access.has(row.shared_id)) continue
      // Deleted for everyone, unshared by the owner, or we were removed: the owner keeps the
      // note (unless it was deleted), others lose it.
      const kept = row.role === 'owner' && !tombstones.has(row.shared_id)
      await this.drop(row.shared_id, kept ? 'keep' : 'delete')
      report.removed.push({ sharedId: row.shared_id, kept })
    }
    const ids = new Set(folders.map((f) => f.folderId))
    for (const row of await this.db.query<FolderRow>('SELECT * FROM shared_folders')) {
      if (ids.has(row.shared_id)) continue
      await this.dropFolder(row)
      report.folders++
      if (row.owner_id !== this.userId) report.removedFolders.push(row.folder_id)
    }
    // Then what changed in the folders here (after linking what the server has, so a note another
    // device already put in a folder is linked, not put in again). Run removals/deletions across
    // all folders before additions so moving a note from one shared folder to another finishes in
    // a single sync.
    for (const f of settled) {
      await this.sendFolderRemovals(f, report)
    }
    const deferredSeed = new Set<string>()
    for (const f of settled) {
      await this.sendFolderAdditions(f, report, deferredSeed)
      await this.syncLayout(f, report)
    }

    // Versions first: a document is fetched only when someone saved it since.
    const docs = await this.db.query<DocRow>('SELECT shared_id FROM shared_docs')
    const versions = new Map(
      (await this.remote.versions(docs.map((d) => d.shared_id))).map((v) => [v.sharedId, v]),
    )
    for (const { shared_id } of docs) {
      if (report.unreadable.includes(shared_id)) continue
      try {
        const server = versions.get(shared_id)
        if (
          await this.pull(shared_id, server?.version ?? 0, {
            allowSeed: !deferredSeed.has(shared_id),
          })
        ) {
          report.pulled++
          report.pulledIds.push(shared_id)
        }
        const pushRes = await this.push(shared_id)
        if (pushRes.merged && !report.pulledIds.includes(shared_id)) {
          report.pulled++
          report.pulledIds.push(shared_id)
        }
        if (pushRes.pushed) report.pushed++
        else if (server?.updatedAt) await this.settleTime(shared_id, server.updatedAt)
      } catch (err) {
        if (!(err instanceof DecryptionError)) throw err
        report.unreadable.push(shared_id)
      }
    }
    await this.pushRevisions()
    const [pending] = await this.db.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM shared_docs WHERE dirty = 1 AND role IN ('owner', 'admin', 'edit'))
            + (SELECT count(*) FROM shared_folders WHERE layout_dirty = 1 AND role IN ('owner', 'admin', 'edit')) AS n`,
    )
    let waitingOnPeerSeed = false
    for (const id of deferredSeed) {
      const d = await this.doc(id)
      if (d && !d.state) {
        waitingOnPeerSeed = true
        break
      }
    }
    report.hasPending = Number(pending?.n ?? 0) > 0 || waitingOnPeerSeed
    return report
  }

  /**
   * A shared note's text is never newer than its last save on the server unless this device has
   * an edit not saved yet. A time after that save is the time the text was taken in here (older
   * versions of the app gave a pulled shared note the time of the sync): it goes back to the save.
   * A minute of slack keeps the clocks of device and server apart.
   */
  private async settleTime(sharedId: string, savedAt: number) {
    await this.locked(() =>
      this.db.execute(
        `UPDATE notes SET edited_at = ?, created_at = min(created_at, ?)
          WHERE shared_id = ? AND deleted_at IS NULL AND edited_at > ?
            AND EXISTS (SELECT 1 FROM shared_docs d WHERE d.shared_id = notes.shared_id
                          AND d.dirty = 0 AND d.projected IS notes.content)`,
        [savedAt, savedAt, sharedId, savedAt + 60_000],
      ),
    )
  }

  /**
   * Brings a shared folder's subfolders up to date both ways: what changed here goes into its
   * layout (owner and editors), the merged layout is applied here, and saved if it changed here.
   */
  private async syncLayout(f: SharedFolderMembership, report: SharedSyncReport) {
    const own = f.ownerId === this.userId
    const id = `layout:${f.folderId}`
    const [stored] = await this.db.query<FolderRow>(
      'SELECT layout_version FROM shared_folders WHERE shared_id = ?',
      [f.folderId],
    )
    // Fetched only when someone saved it since this device last did.
    const fresh =
      stored && f.layoutVersion > Number(stored.layout_version)
        ? await this.remote.folderLayout(f.folderId)
        : null
    let server = fresh?.state ? { state: fresh.state, version: fresh.version } : null
    for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
      const [row] = await this.db.query<FolderRow>(
        'SELECT * FROM shared_folders WHERE shared_id = ?',
        [f.folderId],
      )
      if (!row) return
      let version = Number(row.layout_version)
      let dirty = Number(row.layout_dirty) === 1
      let state: Uint8Array
      const doc = new Y.Doc()
      try {
        if (row.layout) Y.applyUpdate(doc, new Uint8Array(row.layout))
        if (server && server.version > version) {
          Y.applyUpdate(doc, openSharedState(row.folder_key, id, server.state))
          version = server.version
        }
        const projected: Layout | null = row.layout_projected
          ? JSON.parse(row.layout_projected)
          : null
        // The owner's first time: the folder as it is becomes the layout.
        if (canEdit(f.role) && (projected || own)) {
          const real = await readReality(this.db, row.folder_id, f.folderId)
          if (recordLocalChanges(doc, real, projected ?? EMPTY_LAYOUT)) dirty = true
        }
        const applied = await applyLayout(this.db, readLayout(doc), {
          rootId: row.folder_id,
          folderSharedId: f.folderId,
          member: !own,
          now: this.now(),
        })
        if (applied) report.folders++
        state = Y.encodeStateAsUpdate(doc)
      } finally {
        doc.destroy()
      }
      const after = (await readReality(this.db, row.folder_id, f.folderId)).layout
      await this.db.execute(
        `UPDATE shared_folders SET layout = ?, layout_version = ?, layout_dirty = ?,
                layout_projected = ?
          WHERE shared_id = ?`,
        [state, version, dirty ? 1 : 0, JSON.stringify(after), f.folderId],
      )
      if (!dirty || !canEdit(f.role)) return
      const res = await this.remote.saveFolderLayout(
        f.folderId,
        sealSharedState(row.folder_key, id, state),
        version,
      )
      if (res.ok) {
        await this.db.execute(
          'UPDATE shared_folders SET layout_version = ?, layout_dirty = 0 WHERE shared_id = ?',
          [res.version, f.folderId],
        )
        return
      }
      // Someone saved first: take in theirs and go again.
      server = res.state ? { state: res.state, version: res.version } : null
      if (!server)
        await this.db.execute('UPDATE shared_folders SET layout_version = ? WHERE shared_id = ?', [
          res.version,
          f.folderId,
        ])
    }
  }

  private folderName(f: SharedFolderMembership): string | null {
    try {
      const key =
        f.ownerId === this.userId
          ? openOwnerOrBoxKey(this.keys, f.originFolderId, f.wrappedKey).key
          : openSealedBox(this.keys, f.wrappedKey)
      return openFolderShareName(key, f.originFolderId, f.name)
    } catch {
      return null
    }
  }

  /**
   * Makes sure a shared folder has its folder here: the owner's own, or a member's copy (made
   * now). Keeps the name the same on both sides. 'gone' when this device just left it (its copy
   * was deleted here) or stopped sharing it; 'paused' while that deletion can still be undone.
   */
  private async linkFolder(
    f: SharedFolderMembership,
    report: SharedSyncReport,
  ): Promise<'ok' | 'paused' | 'gone'> {
    const own = f.ownerId === this.userId
    const serverName = this.folderName(f)
    let [row] = await this.db.query<FolderRow>('SELECT * FROM shared_folders WHERE shared_id = ?', [
      f.folderId,
    ])
    if (!row) {
      const folderKey = own
        ? openOwnerOrBoxKey(this.keys, f.originFolderId, f.wrappedKey).key
        : openSealedBox(this.keys, f.wrappedKey)
      const [origin] = own
        ? await this.db.query<{ id: string }>(
            'SELECT id FROM folders WHERE id = ? AND deleted_at IS NULL',
            [f.originFolderId],
          )
        : []
      let folderId = origin?.id
      if (!folderId) {
        folderId = (await this.repo.createFolder(serverName || '…')).id
        // Someone else's folder: not part of this account's own folders.
        await this.db.execute('UPDATE folders SET shared_id = ?, dirty = 0 WHERE id = ?', [
          f.folderId,
          folderId,
        ])
      }
      await this.db.execute(
        `INSERT INTO shared_folders (shared_id, folder_id, role, folder_key, owner_id, name)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [f.folderId, folderId, f.role, folderKey, f.ownerId, serverName],
      )
      if (own) await this.migrateFolderOrder(folderId, f.folderId, false)
      report.folders++
      row = {
        shared_id: f.folderId,
        folder_id: folderId,
        role: f.role,
        folder_key: folderKey,
        owner_id: f.ownerId,
        name: serverName,
        layout: null,
        layout_version: 0,
        layout_dirty: 0,
        layout_projected: null,
      }
    } else if (row.role !== f.role) {
      await this.db.execute('UPDATE shared_folders SET role = ? WHERE shared_id = ?', [
        f.role,
        f.folderId,
      ])
    }

    const [local] = await this.db.query<{ name: string; deleted_at: number | null }>(
      'SELECT name, deleted_at FROM folders WHERE id = ?',
      [row.folder_id],
    )
    // Deleted here (and its undo has run out): the owner stops sharing it, a member leaves.
    if (!local || (local.deleted_at !== null && local.deleted_at <= this.now() - DELETE_GRACE_MS)) {
      if (own) {
        await this.prepareFolderProtectedDetach(f.folderId)
        await this.remote.unshareFolder(f.folderId)
      } else await this.remote.removeFolderMember(f.folderId, this.userId)
      await this.dropFolder(row)
      report.folders++
      return 'gone'
    }
    if (local.deleted_at !== null) return 'paused'
    if (own && local.name !== row.name) {
      // Renamed here: the others get the new name.
      await this.remote.renameFolder(
        f.folderId,
        sealFolderShareName(row.folder_key, f.originFolderId, local.name),
      )
      await this.db.execute('UPDATE shared_folders SET name = ? WHERE shared_id = ?', [
        local.name,
        f.folderId,
      ])
    } else if (!own && serverName && serverName !== local.name) {
      report.folders++
      await this.db.execute('UPDATE folders SET name = ? WHERE id = ?', [serverName, row.folder_id])
      await this.db.execute('UPDATE shared_folders SET name = ? WHERE shared_id = ?', [
        serverName,
        f.folderId,
      ])
    }
    return 'ok'
  }

  /**
   * Sends deletions and owner move-outs for a shared folder before any additions run, so moving a
   * note from one shared folder into another finishes in a single sync cycle.
   */
  private async sendFolderRemovals(
    f: SharedFolderMembership,
    report: SharedSyncReport,
  ): Promise<void> {
    const [row] = await this.db.query<FolderRow>(
      'SELECT * FROM shared_folders WHERE shared_id = ?',
      [f.folderId],
    )
    if (!row || !canEdit(f.role)) return
    const own = f.ownerId === this.userId
    const subtree = new Set(await this.repo.folderSubtree(row.folder_id))
    const docs = await this.db.query<
      DocRow & { folder_id: string | null; deleted_at: number | null }
    >(
      `SELECT d.*, n.folder_id, n.deleted_at FROM shared_docs d
         LEFT JOIN notes n ON n.id = d.note_id
        WHERE d.folder_shared_id = ?`,
      [f.folderId],
    )
    for (const d of docs) {
      if (d.deleted_at !== null) {
        if (d.deleted_at > this.now() - DELETE_GRACE_MS) continue
        await this.remote.deleteFolderNote(d.shared_id)
        await this.drop(d.shared_id, 'delete')
        report.removed.push({ sharedId: d.shared_id, kept: false })
      } else if (!d.folder_id || !subtree.has(d.folder_id)) {
        // Moved out by the owner: members lose it. (An editor cannot take a note out.)
        if (!own) continue
        await this.prepareProtectedDetach(d.shared_id)
        await this.remote.removeFromFolder(d.shared_id)
        await this.drop(d.shared_id, 'keep')
        report.removed.push({ sharedId: d.shared_id, kept: true })
      }
    }
  }

  /** Notes newly placed in a shared folder (or its subfolders) join it. */
  private async sendFolderAdditions(
    f: SharedFolderMembership,
    report: SharedSyncReport,
    deferredSeed: Set<string>,
  ): Promise<void> {
    const [row] = await this.db.query<FolderRow>(
      'SELECT * FROM shared_folders WHERE shared_id = ?',
      [f.folderId],
    )
    if (!row || !canEdit(f.role)) return
    const own = f.ownerId === this.userId
    const subtree = new Set(await this.repo.folderSubtree(row.folder_id))
    const candidates = await this.db.query<{
      id: string
      content: string
      shared_id: string | null
    }>(
      `SELECT id, content, shared_id FROM notes
        WHERE deleted_at IS NULL AND folder_id IN (${[...subtree].map(() => '?').join(',')})`,
      [...subtree],
    )
    for (const n of candidates) {
      if (!n.shared_id) {
        // An empty new note may still be thrown away; it joins once something is written.
        if (!n.content.trim()) continue
        try {
          const res = await this.shareIntoFolder(row, n.id, n.content)
          report.linked++
          if (res.pushed) report.pushed++
          if (res.deferredSeed) deferredSeed.add(res.sharedId)
        } catch (err) {
          // Still shared with people on its own: it stays out of the folder rather than stopping
          // the sync of everything else.
          if (!/already shared/.test(err instanceof Error ? err.message : String(err))) throw err
        }
        continue
      }
      const doc = await this.doc(n.shared_id)
      // A note this account shared on its own joins its folder too.
      if (own && doc && !doc.folderSharedId && doc.role === 'owner') {
        await this.remote.attachToFolder(
          n.shared_id,
          f.folderId,
          sealKeyForFolder(row.folder_key, f.folderId, doc.noteKey, n.id),
        )
        await this.db.execute('UPDATE shared_docs SET folder_shared_id = ? WHERE shared_id = ?', [
          f.folderId,
          n.shared_id,
        ])
      }
    }
  }

  private async shareIntoFolder(
    folder: FolderRow,
    noteId: string,
    content: string,
  ): Promise<{ sharedId: string; pushed: boolean; deferredSeed: boolean }> {
    const freshKey = newNoteKey()
    const sealedKey = sealKeyForFolder(folder.folder_key, folder.shared_id, freshKey, noteId)
    const sharedId = await this.remote.shareInFolder(folder.shared_id, noteId, sealedKey)
    // Another device may have already shared this note into the folder: the server keeps the
    // first device's folderKey, so reuse its canonical key and remote Yjs doc instead of creating
    // a second independent Yjs doc (which would duplicate the note's text when merged).
    const serverNote = (await this.remote.folderNotes([folder.shared_id])).find(
      (n) => n.sharedId === sharedId,
    )
    const raced = Boolean(serverNote && serverNote.folderKey !== sealedKey)
    const noteKey =
      raced && serverNote
        ? openKeyFromFolder(folder.folder_key, folder.shared_id, serverNote.folderKey, noteId)
        : freshKey
    const existingRemote = raced ? await this.remote.state(sharedId) : null
    let shouldPush = false
    let deferredSeed = false
    await this.locked(async () => {
      // Another sync/device may have already linked this shared note while the RPC was in flight.
      const existing = await this.doc(sharedId)
      if (existing) {
        await this.db.execute('UPDATE notes SET shared_id = ? WHERE id = ?', [sharedId, noteId])
        await this.migrateLinkFolderItem(noteId, sharedId)
        return
      }
      // Re-read the latest note content inside the lock so typing that happened while the
      // `shareInFolder` RPC was in flight is included in the initial Yjs doc and `projected`.
      const latestContent = (await this.repo.getNote(noteId))?.content ?? content
      let state: Uint8Array | null = null
      let version = 0
      let dirty = 0
      if (existingRemote?.state) {
        const remoteState = openSharedState(noteKey, sharedId, existingRemote.state)
        state = this.projector.fromMarkdown(remoteState, latestContent)
        version = existingRemote.version
        dirty = state === remoteState ? 0 : 1
      } else if (!raced) {
        state = this.projector.fromMarkdown(null, latestContent)
        dirty = 1
      } else {
        // Another device won `shareInFolder` and has not finished pushing its initial state yet;
        // wait for its state rather than seeding a second independent Yjs doc here.
        deferredSeed = true
      }
      shouldPush = dirty === 1 && state !== null
      await this.db.execute(
        `INSERT OR REPLACE INTO shared_docs
           (shared_id, note_id, role, note_key, state, server_version, dirty, projected,
            folder_shared_id, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          sharedId,
          noteId,
          folder.owner_id === this.userId ? 'owner' : folder.role,
          noteKey,
          state,
          version,
          dirty,
          latestContent,
          folder.shared_id,
          this.userId,
        ],
      )
      await this.db.execute('UPDATE notes SET shared_id = ? WHERE id = ?', [sharedId, noteId])
      await this.migrateLinkFolderItem(noteId, sharedId)
    })
    const pushRes = shouldPush ? await this.push(sharedId) : { pushed: false, merged: false }
    return { sharedId, pushed: pushRes.pushed, deferredSeed }
  }

  /** Copies any personal link-folder assignment to the shared note's canonical sync key. */
  private async migrateLinkFolderItem(fromKey: string, toKey: string) {
    const ts = this.now()
    await this.db.execute(
      `INSERT INTO link_folder_items (note_id, link_folder_id, updated_at, sync_version, dirty, local_rev)
       SELECT ?, link_folder_id, ?, 0, 1, 1
         FROM link_folder_items
        WHERE note_id = ? AND link_folder_id IS NOT NULL
       ON CONFLICT (note_id) DO UPDATE SET
         link_folder_id = excluded.link_folder_id,
         updated_at = excluded.updated_at,
         dirty = 1,
         local_rev = link_folder_items.local_rev + 1`,
      [toKey, ts, fromKey],
    )
  }

  /** Copies any personal folder-order entry to the new canonical key when sharing/unsharing. */
  private async migrateFolderOrder(fromKey: string, toKey: string, overwrite: boolean) {
    if (fromKey === toKey) return
    const ts = this.now()
    const conflictClause = overwrite
      ? `ON CONFLICT (folder_key) DO UPDATE SET
           sort = excluded.sort,
           updated_at = excluded.updated_at,
           dirty = 1,
           local_rev = folder_order.local_rev + 1`
      : 'ON CONFLICT (folder_key) DO NOTHING'
    await this.db.execute(
      `INSERT INTO folder_order (folder_key, sort, updated_at, sync_version, dirty, local_rev)
       SELECT ?, sort, ?, 0, 1, 1
         FROM folder_order
        WHERE folder_key = ?
       ${conflictClause}`,
      [toKey, ts, fromKey],
    )
  }

  /** Forgets a shared folder here: a member's copy is deleted, the owner's folder stays. */
  private async dropFolder(row: FolderRow) {
    await this.db.execute('DELETE FROM shared_folders WHERE shared_id = ?', [row.shared_id])
    if (row.owner_id === this.userId) {
      await this.migrateFolderOrder(row.shared_id, row.folder_id, true)
      return
    }
    const [local] = await this.db.query<{ shared_id: string | null }>(
      'SELECT shared_id FROM folders WHERE id = ?',
      [row.folder_id],
    )
    if (local?.shared_id) await this.repo.deleteFolder(row.folder_id, { fromSharing: true })
  }

  /** Makes sure a shared note has its local document and note. Returns the note if it is new. */
  private async link(a: Access): Promise<{ noteId: string; title: string } | null> {
    const existing = await this.doc(a.sharedId)
    if (existing) {
      if (existing.folderSharedId !== a.folderSharedId)
        await this.db.execute('UPDATE shared_docs SET folder_shared_id = ? WHERE shared_id = ?', [
          a.folderSharedId,
          a.sharedId,
        ])
      if (existing.role === a.role) return null
      await this.locked(() =>
        // No longer allowed to edit: edits not saved yet are dropped, the server's text is the
        // note's (the next pull fills the state back in from it).
        canEdit(existing.role) && !canEdit(a.role)
          ? this.db.execute(
              `UPDATE shared_docs SET role = ?, state = NULL, server_version = 0, dirty = 0
                WHERE shared_id = ?`,
              [a.role, a.sharedId],
            )
          : this.db.execute('UPDATE shared_docs SET role = ? WHERE shared_id = ?', [
              a.role,
              a.sharedId,
            ]),
      )
      return null
    }
    let noteKey: string
    try {
      noteKey = a.noteKey()
    } catch {
      return null
    }
    // The folder it goes in here: its shared folder's copy (or the owner's folder).
    const [folder] = a.folderSharedId
      ? await this.db.query<FolderRow>('SELECT * FROM shared_folders WHERE shared_id = ?', [
          a.folderSharedId,
        ])
      : []
    // This account's own note (from another of its devices) is linked, not copied.
    const own = a.own ? await this.repo.getNote(a.originNoteId) : null
    const noteId =
      own?.id ??
      (
        await this.repo.createNote({
          content: '',
          folderId: folder?.folder_id ?? null,
          fromSharing: true,
        })
      ).id
    await this.locked(async () => {
      await this.db.execute(
        `INSERT INTO shared_docs (shared_id, note_id, role, note_key, state, server_version, dirty,
                                  projected, folder_shared_id, created_by)
         VALUES (?, ?, ?, ?, NULL, 0, 0, ?, ?, ?)`,
        [
          a.sharedId,
          noteId,
          a.role,
          noteKey,
          own ? own.content : null,
          a.folderSharedId,
          a.createdBy,
        ],
      )
      await this.db.execute(
        `UPDATE notes SET shared_id = ?, dirty = CASE WHEN ? THEN dirty ELSE 0 END WHERE id = ?`,
        [a.sharedId, own ? 1 : 0, noteId],
      )
      // Brought here by the personal sync, possibly into a folder this device does not have.
      if (own && folder) {
        const inside = await this.repo.folderSubtree(folder.folder_id)
        if (!own.folderId || !inside.includes(own.folderId))
          await this.db.execute('UPDATE notes SET folder_id = ? WHERE id = ?', [
            folder.folder_id,
            noteId,
          ])
      }
    })
    if (own) return null
    await this.pull(a.sharedId)
    return { noteId, title: (await this.repo.getNote(noteId))?.title ?? '' }
  }

  /** Forgets a shared note locally: keeps its note as a personal one, or deletes it. */
  private async prepareProtectedDetach(sharedId: string) {
    if (!this.detachProtected) return
    const doc = await this.doc(sharedId)
    const note = doc ? await this.repo.getNote(doc.noteId) : null
    if (!note?.content.includes('⟦fixnote-private:v1:members:')) return
    const refs = await this.detachProtected(sharedId, note.content)
    await this.db.execute(
      'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      [`privacy.detach.${sharedId}`, JSON.stringify(refs)],
    )
  }

  private async prepareFolderProtectedDetach(folderId: string) {
    const docs = await this.db.query<{ shared_id: string }>(
      "SELECT shared_id FROM shared_docs WHERE folder_shared_id = ? AND role = 'owner'",
      [folderId],
    )
    for (const doc of docs) await this.prepareProtectedDetach(doc.shared_id)
  }

  private async drop(sharedId: string, note: 'keep' | 'delete') {
    await this.locked(async () => {
      const doc = await this.doc(sharedId)
      if (!doc) return
      if (note === 'keep') {
        const key = `privacy.detach.${sharedId}`
        const [handoff] = await this.db.query<{ value: string }>(
          'SELECT value FROM kv WHERE key = ?',
          [key],
        )
        if (handoff) {
          const own = await this.repo.getNote(doc.noteId)
          if (own) {
            let content = own.content
            for (const [from, to] of Object.entries(
              JSON.parse(handoff.value) as Record<string, string>,
            )) {
              content = content.replaceAll(from, to)
            }
            await this.repo.updateContent(doc.noteId, content, {
              base: own.content,
              fromSharing: true,
            })
          }
          await this.db.execute('DELETE FROM kv WHERE key = ?', [key])
        }
      }
      await this.db.execute('DELETE FROM shared_docs WHERE shared_id = ?', [sharedId])
      if (note === 'keep') {
        // Back in the personal sync, with the text it has now.
        await this.db.execute(
          'UPDATE notes SET shared_id = NULL, dirty = 1, local_rev = local_rev + 1 WHERE id = ?',
          [doc.noteId],
        )
      } else {
        await this.repo.deleteNote(doc.noteId, { fromSharing: true })
        // Never in the personal sync: nothing to tell the server about it.
        await this.db.execute('UPDATE notes SET shared_id = NULL, dirty = 0 WHERE id = ?', [
          doc.noteId,
        ])
      }
    })
  }

  /**
   * Takes in edits made to the note outside the editor, then the server's state. Writes the merged
   * Markdown to the note. Returns whether the stored document changed (the server had something
   * new, or there was an outside edit), so an open editor takes it in.
   */
  private async pull(
    sharedId: string,
    serverVersion?: number,
    opts?: { allowSeed?: boolean },
  ): Promise<boolean> {
    // Known not to have moved (the sync read the versions): only outside edits to take in.
    const known = await this.doc(sharedId)
    const fetch = serverVersion === undefined || !known || serverVersion > known.serverVersion
    const remote = fetch ? await this.remote.state(sharedId) : null
    let unreadable = false
    const pulled = await this.locked(async () => {
      const doc = await this.doc(sharedId)
      if (!doc) return false
      const absorbed = await this.absorbOutsideEdits(doc)
      let state = absorbed ?? doc.state
      let version = doc.serverVersion
      const newer = remote && remote.version > doc.serverVersion && remote.state
      // The note's time when its text changes here: when the server's copy was saved if that came
      // in, else it stays (only the Markdown written from the document differs, or an edit made
      // here outside the editor, which had its time when it was made).
      let editedAt: number | null = null
      if (newer && remote.state) {
        try {
          state = merge(state, openSharedState(doc.noteKey, sharedId, remote.state))
          editedAt = remote.updatedAt ?? this.now()
        } catch (err) {
          // Sealed with a key that is not the note's (a device that went wrong): only the owner
          // may set it right, by saving its copy over it and giving the members the key again.
          if (!(err instanceof DecryptionError) || doc.role !== 'owner') throw err
          unreadable = true
        }
        version = remote.version
      }
      let seeded = false
      if (!state) {
        // A note linked after an interrupted share/shareInFolder before its initial state reached
        // the server: seed the Yjs document from its local Markdown so the first push uploads it.
        if (
          opts?.allowSeed !== false &&
          canEdit(doc.role) &&
          (!remote || (!remote.state && remote.version === 0))
        ) {
          const localNote = await this.repo.getNote(doc.noteId)
          if (localNote?.content.trim()) {
            state = this.projector.fromMarkdown(null, localNote.content)
            seeded = true
          }
        }
        if (!state) return false
      }
      const { markdown, protectedValues } = await this.writeNote(
        doc.noteId,
        state,
        editedAt,
        Boolean(absorbed),
      )
      state = compactProtectedState(state, markdown, protectedValues)
      await this.db.execute(
        `UPDATE shared_docs SET state = ?, server_version = ?, projected = ?,
                dirty = CASE WHEN ? THEN 1 ELSE dirty END
          WHERE shared_id = ?`,
        // Only this device's own changes make it dirty: taking in the server's state does not (or
        // two devices would keep sending each other the same edits).
        [state, version, markdown, absorbed || unreadable || seeded ? 1 : 0, sharedId],
      )
      return Boolean(newer) || Boolean(absorbed)
    })
    if (unreadable) await this.rewrap(sharedId)
    return pulled
  }

  /**
   * A device that shared a note the server already had (another device of the account shared it
   * first, or the answer to sharing was lost and it asked again) kept a key of its own and sealed
   * the note with it, which nobody else can open. The key the server gives this account is the
   * note's: this device takes it, keeps what it wrote, and saves the note sealed with it. The
   * owner also gives every member the key again (some may have been given the wrong one).
   */
  private async checkKey(a: Access, doc: SharedDoc) {
    let key: string
    try {
      key = a.noteKey()
    } catch {
      return
    }
    if (key === doc.noteKey) return
    if (doc.role === 'owner' && a.folderSharedId !== doc.folderSharedId) {
      throw new DecryptionError('Refusing unexpected key swap across folders')
    }
    const remote = await this.remote.state(a.sharedId)
    if (!remote?.state) {
      throw new DecryptionError('Refusing key swap without verifiable remote state')
    }
    let remoteWithNewKey: Uint8Array | null = null
    try {
      remoteWithNewKey = openSharedState(key, a.sharedId, remote.state)
    } catch {
      remoteWithNewKey = null
    }
    // Never accept an unauthenticated key swap unless remote.state actually decrypts with `key`.
    // For owner keys authenticated by the account's symmetric wrapKey, allow recovering from a
    // garbled remote.state (which opens with neither key), while still refusing to swap away from
    // a working local key.
    if (!remoteWithNewKey) {
      let opensWithCurrent = false
      try {
        openSharedState(doc.noteKey, a.sharedId, remote.state)
        opensWithCurrent = true
      } catch {
        opensWithCurrent = false
      }
      if (!a.authenticKey || doc.role !== 'owner' || opensWithCurrent) {
        throw new DecryptionError(
          'Refusing unverified key swap: remote state does not decrypt with new key',
        )
      }
    }
    await this.locked(async () => {
      const now = await this.doc(a.sharedId)
      if (!now) return
      const state = remoteWithNewKey ? merge(now.state, remoteWithNewKey) : now.state
      await this.db.execute(
        `UPDATE shared_docs SET note_key = ?, state = ?, server_version = ?, dirty = ?
          WHERE shared_id = ?`,
        [key, state, remote.version, doc.role === 'owner' || now.dirty ? 1 : 0, a.sharedId],
      )
    })
    if (doc.role === 'owner') await this.rewrap(a.sharedId)
  }

  /** The owner: every member gets the note's key again, sealed to them. */
  private async rewrap(sharedId: string) {
    const doc = await this.doc(sharedId)
    if (doc?.role !== 'owner') return
    for (const m of await this.remote.members(sharedId)) {
      if (m.role === 'owner') continue
      const person = await this.remote.findUser(m.email)
      if (!person) continue
      await this.remote.addMember(
        sharedId,
        person.userId,
        m.role,
        sealToPublicKey(person.publicKey, doc.noteKey),
      )
    }
  }

  /**
   * The note was changed outside the editor (MCP, AI, Telegram): that change brought into the
   * document, or null when there was none (or this account may not edit).
   * When called from `saveDoc`, skips projection if `note.content` already matches the editor's
   * `incomingMarkdown` so a solo→live handoff or concurrent save never synthesizes duplicate edits.
   */
  private async absorbOutsideEdits(
    doc: SharedDoc,
    incomingMarkdown?: string,
  ): Promise<Uint8Array | null> {
    const [row] = await this.db.query<DocRow>(
      'SELECT projected FROM shared_docs WHERE shared_id = ?',
      [doc.sharedId],
    )
    const projected = row?.projected ?? null
    const note = await this.repo.getNote(doc.noteId)
    if (!note || !canEdit(doc.role) || projected === null || !doc.state) return null
    const norm = (s: string) => s.replace(/\r\n?/g, '\n').trimEnd()
    const normNote = norm(note.content)
    if (norm(projected) === normNote) return null
    if (incomingMarkdown !== undefined && norm(incomingMarkdown) === normNote) return null
    if (doc.state && norm(this.projector.toMarkdown(doc.state)) === normNote) return null
    return this.projector.fromMarkdown(doc.state, note.content)
  }

  /**
   * Writes the document's Markdown to its note (if different); returns the Markdown. The note's
   * time becomes `editedAt`, or stays as it was when null: taking in a text is not writing it.
   * `absorbed`: the text also has an edit made here, so the time does not go back before it.
   */
  private async writeNote(
    noteId: string,
    state: Uint8Array,
    editedAt: number | null,
    absorbed = false,
  ): Promise<{ markdown: string; protectedValues: string[] }> {
    const markdown = this.projector.toMarkdown(state)
    const note = await this.repo.getNote(noteId)
    const protectedValues =
      note && note.content !== markdown && containsProtectedReference(markdown)
        ? receivedProtection(note.content, markdown).flatMap((p) => p.values)
        : []
    if (note && note.content !== markdown)
      await this.repo.updateContent(noteId, markdown, {
        fromSharing: true,
        editedAt:
          editedAt === null
            ? note.updatedAt
            : absorbed
              ? Math.max(editedAt, note.updatedAt)
              : editedAt,
      })
    return { markdown, protectedValues }
  }

  /** Sends this device's state if it has changes; merges and retries if someone saved first. */
  private async push(sharedId: string): Promise<{ pushed: boolean; merged: boolean }> {
    let merged = false
    for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
      const doc = await this.doc(sharedId)
      if (!doc?.dirty || !doc.state || !canEdit(doc.role)) return { pushed: false, merged }
      const res = await this.remote.saveState(
        sharedId,
        sealSharedState(doc.noteKey, sharedId, doc.state),
        doc.serverVersion,
      )
      const done = await this.locked(async () => {
        const now = await this.doc(sharedId)
        if (!now) return true
        if (res.ok) {
          // Edits made while saving stay dirty for the next round.
          await this.db.execute(
            `UPDATE shared_docs SET server_version = ?, dirty = CASE WHEN state = ? THEN 0 ELSE 1 END
              WHERE shared_id = ?`,
            [res.version, doc.state, sharedId],
          )
          return true
        }
        let state = now.state
        if (res.state) state = merge(state, openSharedState(now.noteKey, sharedId, res.state))
        if (!state) return true
        merged = true
        // Someone saved while this device was saving: both edits are recent, theirs just now.
        const { markdown, protectedValues } = await this.writeNote(
          now.noteId,
          state,
          this.now(),
          true,
        )
        state = compactProtectedState(state, markdown, protectedValues)
        await this.db.execute(
          'UPDATE shared_docs SET state = ?, server_version = ?, projected = ?, dirty = 1 WHERE shared_id = ?',
          [state, res.version, markdown, sharedId],
        )
        return false
      })
      if (done) return { pushed: res.ok, merged }
    }
    return { pushed: false, merged }
  }
}

const ownerOf = (members: SharedMember[]) => members.find((m) => m.role === 'owner')?.email ?? ''

function toDoc(row: DocRow): SharedDoc {
  return {
    sharedId: row.shared_id,
    noteId: row.note_id,
    role: row.role as SharedRole,
    noteKey: row.note_key,
    state: row.state ? new Uint8Array(row.state) : null,
    serverVersion: Number(row.server_version),
    dirty: Number(row.dirty) === 1,
    folderSharedId: row.folder_shared_id ?? null,
  }
}

function toFolder(row: FolderRow, userId: string): SharedFolder {
  return {
    sharedId: row.shared_id,
    folderId: row.folder_id,
    role: row.role as SharedRole,
    owner: row.owner_id === userId,
  }
}
