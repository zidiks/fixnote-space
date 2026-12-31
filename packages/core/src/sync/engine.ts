import {
  type AccountKeys,
  decryptFolderName,
  decryptLinkFolderName,
  decryptNote,
  decryptNoteRevision,
  encryptFolderName,
  encryptLinkFolderName,
  encryptNote,
  encryptNoteRevision,
} from '../crypto'
import { mergeDailyNotes } from '../notes/daily'
import {
  MAX_REVISIONS_PER_NOTE,
  NoteHistory,
  type NoteRevisionSource,
  REVISION_FREEZE_IDLE_MS,
  REVISION_FREEZE_SPAN_MS,
  recordRevision,
} from '../notes/history'
import { deriveTitle, toPlainText } from '../notes/markdown'
import type { NoteType } from '../notes/types'
import type { SqlDriver, SqlRow } from '../platform'
import {
  type ProtectedReference,
  parseProtectedReference,
  protectedReferenceMatches,
} from '../privacy/reference'
import { scrubProtectedCopies } from '../privacy/scrub'
import { merge3 } from './merge'
import type {
  RemoteFolder,
  RemoteFolderOrder,
  RemoteLinkFolder,
  RemoteLinkFolderItem,
  RemoteNote,
  SyncRemote,
  SyncReport,
} from './types'

type Tx = Pick<SqlDriver, 'execute' | 'query'>

const PAGE = 200
const MAX_PUSH_ATTEMPTS = 3
const CURSOR_NOTES = 'sync.notes.seq'
const CURSOR_FOLDERS = 'sync.folders.seq'
const CURSOR_LINK_FOLDERS = 'sync.link_folders.seq'
const CURSOR_LINK_FOLDER_ITEMS = 'sync.link_folder_items.seq'
const CURSOR_FOLDER_ORDER = 'sync.folder_order.seq'

interface LocalNote extends SqlRow {
  id: string
  folder_id: string | null
  type: string
  daily_date: string | null
  content: string
  base_content: string | null
  created_at: number
  updated_at: number
  edited_at: number | null
  deleted_at: number | null
  pinned_at: number | null
  pin_updated_at: number | null
  sync_version: number
  dirty: number
  local_rev: number
  /** Set when the note is shared with other people: it syncs as a shared note instead. */
  shared_id: string | null
}

/** When a remote note's text last changed; older apps only sent `updatedAt`. */
const editedOf = (r: RemoteNote) => Number(r.editedAt ?? r.updatedAt)

interface LocalFolder extends SqlRow {
  id: string
  parent_id: string | null
  name: string
  sort: number
  created_at: number
  updated_at: number
  deleted_at: number | null
  sync_version: number
  dirty: number
  local_rev: number
}

interface LocalLinkFolder extends SqlRow {
  id: string
  name: string
  sort: number
  created_at: number
  updated_at: number
  deleted_at: number | null
  sync_version: number
  dirty: number
  local_rev: number
}

interface LocalLinkFolderItem extends SqlRow {
  note_id: string
  link_folder_id: string | null
  updated_at: number
  sync_version: number
  dirty: number
  local_rev: number
}

interface LocalFolderOrder extends SqlRow {
  folder_key: string
  sort: number
  updated_at: number
  sync_version: number
  dirty: number
  local_rev: number
}

export interface SyncEngineOptions {
  now?: () => number
  newId?: () => string
  /** First line of a conflict copy, e.g. "Conflict copy · 25 Sep 2026, 10:15". */
  conflictHeading?: (at: number) => string
  readProtectedValues?: (ref: ProtectedReference) => Promise<readonly string[]>
}

async function getCursor(tx: Tx, key: string): Promise<number> {
  const [row] = await tx.query<{ value: string }>('SELECT value FROM kv WHERE key = ?', [key])
  return row ? Number(row.value) : 0
}

async function setCursor(tx: Tx, key: string, seq: number) {
  await tx.execute(
    'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    [key, String(seq)],
  )
}

/**
 * Two-way sync of notes and folders with an end-to-end encrypted remote.
 *
 * Order: pull folders, pull notes, push folders, push notes. Content merges three-way against the
 * last synced text; if both sides touched the same lines, the remote version wins in place and the
 * local one is kept as a separate conflict copy, so nothing anyone wrote is lost. Metadata (folder,
 * deletion) is last-writer-wins by `updated_at`.
 */
export class SyncEngine {
  private running: Promise<SyncReport> | null = null
  private readonly now: () => number
  private readonly newId: () => string
  private readonly conflictHeading: (at: number) => string
  private readonly readProtectedValues: SyncEngineOptions['readProtectedValues']

  constructor(
    private readonly db: SqlDriver,
    private readonly remote: SyncRemote,
    private readonly keys: AccountKeys,
    opts: SyncEngineOptions = {},
  ) {
    this.now = opts.now ?? Date.now
    this.newId = opts.newId ?? (() => crypto.randomUUID())
    this.conflictHeading =
      opts.conflictHeading ?? ((at) => `Conflict copy · ${new Date(at).toISOString().slice(0, 16)}`)
    this.readProtectedValues = opts.readProtectedValues
  }

  /**
   * Runs one full sync. Calls made while one is running join it and then run once more. With
   * `push: false` it only downloads (an account without sync keeps getting what is on the server).
   */
  sync(opts: { push?: boolean } = {}): Promise<SyncReport> {
    const previous = this.running
    const next = (async () => {
      if (previous) await previous.catch(() => undefined)
      return this.syncOnce(opts.push ?? true)
    })()
    this.running = next
    // The caller gets the failure from `next`; this cleanup branch must not raise it a second time.
    next
      .finally(() => {
        if (this.running === next) this.running = null
      })
      .catch(() => undefined)
    return next
  }

  private async syncOnce(push: boolean): Promise<SyncReport> {
    const report: SyncReport = {
      pulled: 0,
      pushed: 0,
      merged: 0,
      conflictCopies: 0,
      dailiesMerged: 0,
    }
    await this.pullFolders(report)
    await this.pullNotes(report)
    await this.pullLinkFolders(report)
    await this.pullLinkFolderItems(report)
    await this.pullFolderOrder(report)
    if (push) {
      await this.pushFolders(report)
      await this.pushNotes(report)
      await this.pushLinkFolders(report)
      await this.pushLinkFolderItems(report)
      await this.pushFolderOrder(report)
      await this.pushRevisions()
    }
    return report
  }

  // ── Pull ─────────────────────────────────────────────────────────────────

  private async pullFolders(report: SyncReport) {
    // Folders are few; take them all and apply in one transaction so parents and children can
    // arrive in any order (foreign keys are checked at commit).
    let cursor = await getCursor(this.db, CURSOR_FOLDERS)
    const rows: RemoteFolder[] = []
    for (;;) {
      const page = await this.remote.pullFolders(cursor, PAGE)
      if (!page.length) break
      rows.push(...page)
      cursor = Math.max(cursor, ...page.map((r) => r.seq))
      if (page.length < PAGE) break
    }
    if (!rows.length) return
    await this.db.transaction(async (tx) => {
      await tx.execute('PRAGMA defer_foreign_keys = ON')
      for (const row of rows) if (await this.applyFolder(tx, row)) report.pulled++
      await setCursor(tx, CURSOR_FOLDERS, cursor)
    })
  }

  private async applyFolder(tx: Tx, r: RemoteFolder): Promise<boolean> {
    const [local] = await tx.query<LocalFolder>('SELECT * FROM folders WHERE id = ?', [r.id])
    if (local && r.version <= local.sync_version) return false
    const name = decryptFolderName(this.keys, r.id, r.nameSealed)
    if (local?.dirty && local.updated_at >= r.updatedAt) {
      // Local change is newer: keep it, but rebase onto the server version so the push goes through.
      await tx.execute('UPDATE folders SET sync_version = ? WHERE id = ?', [r.version, r.id])
      return true
    }
    await tx.execute(
      `INSERT INTO folders (id, parent_id, name, sort, created_at, updated_at, deleted_at,
                            sync_version, dirty, local_rev)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1)
       ON CONFLICT (id) DO UPDATE SET parent_id = excluded.parent_id, name = excluded.name,
         sort = excluded.sort, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at,
         sync_version = excluded.sync_version, dirty = 0`,
      [r.id, r.parentId, name, r.sort, r.createdAt, r.updatedAt, r.deletedAt, r.version],
    )
    return true
  }

  private async pullLinkFolders(report: SyncReport) {
    if (!this.remote.pullLinkFolders) return
    let cursor = await getCursor(this.db, CURSOR_LINK_FOLDERS)
    const rows: RemoteLinkFolder[] = []
    for (;;) {
      const page = await this.remote.pullLinkFolders(cursor, PAGE)
      if (!page.length) break
      rows.push(...page)
      cursor = Math.max(cursor, ...page.map((r) => r.seq))
      if (page.length < PAGE) break
    }
    if (!rows.length) return
    await this.db.transaction(async (tx) => {
      for (const row of rows) if (await this.applyLinkFolder(tx, row)) report.pulled++
      await setCursor(tx, CURSOR_LINK_FOLDERS, cursor)
    })
  }

  private async applyLinkFolder(tx: Tx, r: RemoteLinkFolder): Promise<boolean> {
    const [local] = await tx.query<LocalLinkFolder>('SELECT * FROM link_folders WHERE id = ?', [
      r.id,
    ])
    if (local && r.version <= local.sync_version) return false
    const name = decryptLinkFolderName(this.keys, r.id, r.nameSealed)
    if (local?.dirty && local.updated_at >= r.updatedAt) {
      await tx.execute('UPDATE link_folders SET sync_version = ? WHERE id = ?', [r.version, r.id])
      return true
    }
    await tx.execute(
      `INSERT INTO link_folders (id, name, sort, created_at, updated_at, deleted_at,
                                 sync_version, dirty, local_rev)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, sort = excluded.sort,
         updated_at = excluded.updated_at, deleted_at = excluded.deleted_at,
         sync_version = excluded.sync_version, dirty = 0`,
      [r.id, name, r.sort, r.createdAt, r.updatedAt, r.deletedAt, r.version],
    )
    return true
  }

  private async pullLinkFolderItems(report: SyncReport) {
    if (!this.remote.pullLinkFolderItems) return
    let cursor = await getCursor(this.db, CURSOR_LINK_FOLDER_ITEMS)
    const rows: RemoteLinkFolderItem[] = []
    for (;;) {
      const page = await this.remote.pullLinkFolderItems(cursor, PAGE)
      if (!page.length) break
      rows.push(...page)
      cursor = Math.max(cursor, ...page.map((r) => r.seq))
      if (page.length < PAGE) break
    }
    if (!rows.length) return
    await this.db.transaction(async (tx) => {
      for (const row of rows) if (await this.applyLinkFolderItem(tx, row)) report.pulled++
      await setCursor(tx, CURSOR_LINK_FOLDER_ITEMS, cursor)
    })
  }

  private async applyLinkFolderItem(tx: Tx, r: RemoteLinkFolderItem): Promise<boolean> {
    const [local] = await tx.query<LocalLinkFolderItem>(
      'SELECT * FROM link_folder_items WHERE note_id = ?',
      [r.noteId],
    )
    if (local && r.version <= local.sync_version) return false
    if (local?.dirty && local.updated_at >= r.updatedAt) {
      await tx.execute('UPDATE link_folder_items SET sync_version = ? WHERE note_id = ?', [
        r.version,
        r.noteId,
      ])
      return true
    }
    await tx.execute(
      `INSERT INTO link_folder_items (note_id, link_folder_id, updated_at, sync_version, dirty, local_rev)
       VALUES (?, ?, ?, ?, 0, 1)
       ON CONFLICT (note_id) DO UPDATE SET link_folder_id = excluded.link_folder_id,
         updated_at = excluded.updated_at, sync_version = excluded.sync_version, dirty = 0`,
      [r.noteId, r.linkFolderId, r.updatedAt, r.version],
    )
    return true
  }

  private async pullFolderOrder(report: SyncReport) {
    if (!this.remote.pullFolderOrder) return
    let cursor = await getCursor(this.db, CURSOR_FOLDER_ORDER)
    const rows: RemoteFolderOrder[] = []
    for (;;) {
      const page = await this.remote.pullFolderOrder(cursor, PAGE)
      if (!page.length) break
      rows.push(...page)
      cursor = Math.max(cursor, ...page.map((r) => r.seq))
      if (page.length < PAGE) break
    }
    if (!rows.length) return
    await this.db.transaction(async (tx) => {
      for (const row of rows) if (await this.applyFolderOrder(tx, row)) report.pulled++
      await setCursor(tx, CURSOR_FOLDER_ORDER, cursor)
    })
  }

  private async applyFolderOrder(tx: Tx, r: RemoteFolderOrder): Promise<boolean> {
    const [local] = await tx.query<LocalFolderOrder>(
      'SELECT * FROM folder_order WHERE folder_key = ?',
      [r.folderKey],
    )
    if (local && r.version <= local.sync_version) return false
    if (local?.dirty && local.updated_at >= r.updatedAt) {
      await tx.execute('UPDATE folder_order SET sync_version = ? WHERE folder_key = ?', [
        r.version,
        r.folderKey,
      ])
      return true
    }
    await tx.execute(
      `INSERT INTO folder_order (folder_key, sort, updated_at, sync_version, dirty, local_rev)
       VALUES (?, ?, ?, ?, 0, 1)
       ON CONFLICT (folder_key) DO UPDATE SET sort = excluded.sort,
         updated_at = excluded.updated_at, sync_version = excluded.sync_version, dirty = 0`,
      [r.folderKey, r.sort, r.updatedAt, r.version],
    )
    return true
  }

  private async pullNotes(report: SyncReport) {
    let cursor = await getCursor(this.db, CURSOR_NOTES)
    let retriedFolders = false
    for (;;) {
      const page = await this.remote.pullNotes(cursor, PAGE)
      if (!page.length) break
      // If a note references a folder created concurrently after pullFolders ran, pull folders once
      // before applying this page so the note lands in its folder instead of dropping to Inbox.
      if (!retriedFolders) {
        const folderIds = [
          ...new Set(page.map((r) => r.folderId).filter((id): id is string => Boolean(id))),
        ]
        if (folderIds.length) {
          const present = await this.db.query<{ id: string }>(
            `SELECT id FROM folders WHERE id IN (${folderIds.map(() => '?').join(',')})`,
            folderIds,
          )
          if (present.length < folderIds.length) {
            retriedFolders = true
            await this.pullFolders(report)
          }
        }
      }
      cursor = Math.max(cursor, ...page.map((r) => r.seq))
      await this.db.transaction(async (tx) => {
        for (const row of page) await this.applyNote(tx, row, report)
        await setCursor(tx, CURSOR_NOTES, cursor)
      })
      if (page.length < PAGE) break
    }
  }

  /** Brings one remote note into the local database, merging with unpushed local edits. */
  private async applyNote(tx: Tx, r: RemoteNote, report: SyncReport) {
    const [local] = await tx.query<LocalNote>('SELECT * FROM notes WHERE id = ?', [r.id])
    if (local && r.version <= local.sync_version) return
    // A note shared since: its text now lives in the shared note; the personal copy is left as is.
    if (local?.shared_id) return
    const incoming = decryptNote(this.keys, r.id, {
      wrappedKey: r.wrappedKey,
      ciphertext: r.ciphertext,
    })
    const theirs = local ? await this.protectMergedVersions(tx, local, incoming) : incoming
    report.pulled++

    const folderId = await this.existingFolder(tx, r.folderId)

    if (!local) {
      const daily = await this.claimDailyDate(
        tx,
        r.id,
        r.deletedAt ? null : r.dailyDate,
        theirs,
        report,
      )
      const content = daily.content
      const deletedAt = daily.lost ? this.now() : r.deletedAt
      await tx.execute(
        `INSERT INTO notes (id, folder_id, type, daily_date, title, content, search_text,
                            created_at, updated_at, edited_at, deleted_at, pinned_at,
                            pin_updated_at, sync_version, dirty, local_rev, base_content)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          r.id,
          folderId,
          r.type,
          daily.date,
          deriveTitle(content),
          content,
          toPlainText(content),
          r.createdAt,
          daily.lost ? (deletedAt as number) : r.updatedAt,
          // When its text last changed, not when it was last moved or synced.
          content === theirs ? editedOf(r) : this.now(),
          deletedAt,
          r.pinnedAt ?? null,
          r.pinUpdatedAt ?? null,
          r.version,
          // Changed here (merged with, or into, another daily note): push it back.
          content !== theirs || daily.lost ? 1 : 0,
          theirs,
        ],
      )
      return
    }

    const localMetaWins = local.dirty === 1 && local.updated_at > r.updatedAt
    const meta = localMetaWins
      ? { folderId: local.folder_id, deletedAt: local.deleted_at, updatedAt: local.updated_at }
      : { folderId, deletedAt: r.deletedAt, updatedAt: Math.max(r.updatedAt, local.updated_at) }

    let content = theirs
    let dirty = localMetaWins || incoming !== theirs ? 1 : 0
    // The pin is merged on its own: the latest pin change wins, whoever edited the text.
    const localPinWins =
      local.dirty === 1 && Number(local.pin_updated_at ?? 0) > Number(r.pinUpdatedAt ?? 0)
    const pin = localPinWins
      ? { pinnedAt: local.pinned_at, pinUpdatedAt: local.pin_updated_at }
      : { pinnedAt: r.pinnedAt ?? null, pinUpdatedAt: r.pinUpdatedAt ?? null }
    if (localPinWins) dirty = 1
    if (local.dirty === 1 && local.content !== theirs) {
      const merged = merge3(local.content, local.base_content ?? '', theirs)
      if (merged !== null) {
        content = merged
        if (merged !== theirs) {
          dirty = 1
          report.merged++
        }
      } else {
        await this.writeConflictCopy(tx, local)
        report.conflictCopies++
      }
    }

    const daily = await this.claimDailyDate(
      tx,
      r.id,
      meta.deletedAt ? null : r.dailyDate,
      content,
      report,
    )
    const dailyDate = daily.date
    if (daily.content !== content) {
      content = daily.content
      dirty = 1
    }
    if (daily.lost) {
      meta.deletedAt = this.now()
      meta.updatedAt = meta.deletedAt
      dirty = 1
    }

    // The text's time moves only with the text: theirs when their text came in, the later of the
    // two when both texts were joined, unchanged when the text stayed the same.
    const localEdited = Number(local.edited_at ?? local.updated_at)
    const editedAt =
      content === local.content
        ? localEdited
        : content === theirs
          ? editedOf(r)
          : Math.max(localEdited, editedOf(r))

    await tx.execute(
      `UPDATE notes SET folder_id = ?, type = ?, daily_date = ?, title = ?, content = ?, search_text = ?,
              updated_at = ?, edited_at = ?, deleted_at = ?, pinned_at = ?, pin_updated_at = ?,
              sync_version = ?, base_content = ?, dirty = ?
        WHERE id = ?`,
      [
        meta.folderId,
        r.type,
        dailyDate,
        deriveTitle(content),
        content,
        toPlainText(content),
        meta.updatedAt,
        editedAt,
        meta.deletedAt,
        pin.pinnedAt,
        pin.pinUpdatedAt,
        r.version,
        theirs,
        dirty,
        r.id,
      ],
    )
    // The trigger fills in edited_at when a writer leaves it as it was, which a new text whose time
    // happens to equal the old one looks like: set it again after the text.
    if (content !== local.content && editedAt === localEdited)
      await tx.execute('UPDATE notes SET edited_at = ? WHERE id = ?', [editedAt, r.id])
    if (content !== local.content) {
      await recordRevision(tx, {
        noteId: r.id,
        previousContent: local.content,
        previousAt: localEdited,
        content,
        source: 'sync',
        now: editedAt,
        newId: this.newId,
      })
    }
  }

  /** A peer may have edited an old copy while this passage was being protected. */
  private async protectMergedVersions(tx: Tx, local: LocalNote, incoming: string) {
    if (!this.readProtectedValues) return incoming
    const current = new Set(protectedReferenceMatches(local.content).map((match) => match[0]))
    const remote = new Set(protectedReferenceMatches(incoming).map((match) => match[0]))
    for (const reference of new Set([...current, ...remote])) {
      if (current.has(reference) && remote.has(reference)) continue
      const ref = parseProtectedReference(reference)
      if (!ref || ref.audience !== 'personal') continue
      const values = await this.readProtectedValues(ref)
      if (!values.length) continue
      const protect = (source: string) => {
        if (source.includes(reference)) return source
        let result = source
        for (const value of values) if (value) result = result.replaceAll(value, reference)
        return result
      }
      local.content = protect(local.content)
      if (local.base_content !== null) local.base_content = protect(local.base_content)
      incoming = protect(incoming)
      if (!current.has(reference)) {
        await scrubProtectedCopies(tx, local.id, { ...ref, reference, values }, false)
      }
    }
    return incoming
  }

  /** A folder id if it exists locally; otherwise null (the note shows in Inbox until it arrives). */
  private async existingFolder(tx: Tx, id: string | null): Promise<string | null> {
    if (!id) return null
    const [row] = await tx.query('SELECT 1 AS ok FROM folders WHERE id = ?', [id])
    return row ? id : null
  }

  /**
   * One daily note per date. Two devices can each create one offline: the note with the smaller id
   * keeps the date and gets the other's text (each task once), the other one is deleted.
   * Deterministic (the same two texts give the same result), so devices converge without talking.
   * For the incoming note `id` with `content`: the date it keeps, its text, and whether it lost.
   */
  private async claimDailyDate(
    tx: Tx,
    id: string,
    date: string | null,
    content: string,
    report: SyncReport,
  ): Promise<{ date: string | null; content: string; lost: boolean }> {
    if (!date) return { date: null, content, lost: false }
    const [holder] = await tx.query<{ id: string; content: string }>(
      'SELECT id, content FROM notes WHERE daily_date = ? AND deleted_at IS NULL AND id != ?',
      [date, id],
    )
    if (!holder) return { date, content, lost: false }
    report.dailiesMerged++
    const ts = this.now()
    if (holder.id < id) {
      // The note already here keeps the date and takes in the incoming one.
      const merged = mergeDailyNotes(holder.content, content)
      await tx.execute(
        `UPDATE notes SET content = ?, title = ?, search_text = ?, updated_at = ?, dirty = 1,
                local_rev = local_rev + 1
          WHERE id = ?`,
        [merged, deriveTitle(merged), toPlainText(merged), ts, holder.id],
      )
      return { date: null, content, lost: true }
    }
    await tx.execute(
      `UPDATE notes SET daily_date = NULL, deleted_at = ?, updated_at = ?, dirty = 1,
              local_rev = local_rev + 1
        WHERE id = ?`,
      [ts, ts, holder.id],
    )
    return { date, content: mergeDailyNotes(content, holder.content), lost: false }
  }

  private async writeConflictCopy(tx: Tx, local: LocalNote) {
    const id = this.newId()
    const ts = this.now()
    const content = `${this.conflictHeading(ts)}\n\n${local.content}`
    // Remembered here, so the app can offer to compare the two versions.
    await tx.execute(
      'INSERT OR REPLACE INTO sync_conflicts (copy_id, note_id, created_at) VALUES (?, ?, ?)',
      [id, local.id, ts],
    )
    await tx.execute(
      `INSERT INTO notes (id, folder_id, type, daily_date, title, content, search_text,
                          created_at, updated_at, deleted_at, sync_version, dirty, local_rev)
       VALUES (?, ?, 'text', NULL, ?, ?, ?, ?, ?, NULL, 0, 1, 1)`,
      [id, local.folder_id, deriveTitle(content), content, toPlainText(content), ts, ts],
    )
  }

  // ── Push ─────────────────────────────────────────────────────────────────

  private async pushFolders(report: SyncReport) {
    // Someone else's shared folder (its copy here) is theirs, not part of this account's folders.
    const ids = await this.db.query<{ id: string }>(
      'SELECT id FROM folders WHERE dirty = 1 AND shared_id IS NULL',
    )
    for (const { id } of ids) {
      let [local] = await this.db.query<LocalFolder>(
        'SELECT * FROM folders WHERE id = ? AND dirty = 1 AND shared_id IS NULL',
        [id],
      )
      for (let attempt = 0; local && attempt < MAX_PUSH_ATTEMPTS; attempt++) {
        const res = await this.remote.pushFolder(
          {
            id: local.id,
            parentId: local.parent_id,
            nameSealed: encryptFolderName(this.keys, local.id, local.name),
            sort: Number(local.sort),
            createdAt: Number(local.created_at),
            updatedAt: Number(local.updated_at),
            deletedAt: local.deleted_at === null ? null : Number(local.deleted_at),
          },
          Number(local.sync_version),
        )
        if (res.ok) {
          await this.db.execute(
            `UPDATE folders SET sync_version = ?, dirty = CASE WHEN local_rev = ? THEN 0 ELSE 1 END
              WHERE id = ?`,
            [res.version, local.local_rev, local.id],
          )
          report.pushed++
          break
        }
        await this.db.transaction(async (tx) => {
          await tx.execute('PRAGMA defer_foreign_keys = ON')
          await this.applyFolder(tx, res.current)
        })
        ;[local] = await this.db.query<LocalFolder>(
          'SELECT * FROM folders WHERE id = ? AND dirty = 1 AND shared_id IS NULL',
          [id],
        )
      }
    }
  }

  private async pushNotes(report: SyncReport) {
    // Shared notes sync as shared notes (SharedNotes), not as this account's personal ones.
    // Non-empty unshared notes inside a writable shared folder subtree are also skipped here so
    // `SharedNotes.sendFolderAdditions()` promotes them directly into Yjs on the creating device
    // instead of leaking a `shared_id = NULL` copy to other devices (which could otherwise race
    // to create a second independent Yjs doc and duplicate the note's text on merge).
    const ids = await this.db.query<{ id: string }>(
      `WITH RECURSIVE shared_tree(id) AS (
         SELECT folder_id FROM shared_folders WHERE role IN ('owner', 'admin', 'edit')
         UNION
         SELECT f.id FROM folders f JOIN shared_tree st ON f.parent_id = st.id
          WHERE f.deleted_at IS NULL
       )
       SELECT id FROM notes
        WHERE dirty = 1
          AND shared_id IS NULL
          AND (
            deleted_at IS NOT NULL
            OR folder_id IS NULL
            OR trim(content) = ''
            OR NOT EXISTS (SELECT 1 FROM shared_tree st WHERE st.id = notes.folder_id)
          )`,
    )
    for (const { id } of ids) {
      let [local] = await this.db.query<LocalNote>(
        'SELECT * FROM notes WHERE id = ? AND dirty = 1 AND shared_id IS NULL',
        [id],
      )
      for (let attempt = 0; local && attempt < MAX_PUSH_ATTEMPTS; attempt++) {
        const sealed = encryptNote(this.keys, local.id, local.content)
        const res = await this.remote.pushNote(
          {
            id: local.id,
            folderId: local.folder_id,
            type: local.type as NoteType,
            dailyDate: local.daily_date,
            wrappedKey: sealed.wrappedKey,
            ciphertext: sealed.ciphertext,
            createdAt: Number(local.created_at),
            updatedAt: Number(local.updated_at),
            editedAt: Number(local.edited_at ?? local.updated_at),
            deletedAt: local.deleted_at === null ? null : Number(local.deleted_at),
            pinnedAt: local.pinned_at === null ? null : Number(local.pinned_at),
            pinUpdatedAt: local.pin_updated_at === null ? null : Number(local.pin_updated_at),
          },
          Number(local.sync_version),
        )
        if (res.ok) {
          // Clear `dirty` only if nothing was edited while the push was in flight.
          await this.db.execute(
            `UPDATE notes SET sync_version = ?, base_content = ?,
                    dirty = CASE WHEN local_rev = ? THEN 0 ELSE 1 END
              WHERE id = ?`,
            [res.version, local.content, local.local_rev, local.id],
          )
          report.pushed++
          break
        }
        await this.db.transaction((tx) => this.applyNote(tx, res.current, report))
        ;[local] = await this.db.query<LocalNote>(
          'SELECT * FROM notes WHERE id = ? AND dirty = 1 AND shared_id IS NULL',
          [id],
        )
      }
    }
  }

  private async pushLinkFolders(report: SyncReport) {
    if (!this.remote.pushLinkFolder) return
    const ids = await this.db.query<{ id: string }>('SELECT id FROM link_folders WHERE dirty = 1')
    for (const { id } of ids) {
      let [local] = await this.db.query<LocalLinkFolder>(
        'SELECT * FROM link_folders WHERE id = ? AND dirty = 1',
        [id],
      )
      for (let attempt = 0; local && attempt < MAX_PUSH_ATTEMPTS; attempt++) {
        const res = await this.remote.pushLinkFolder(
          {
            id: local.id,
            nameSealed: encryptLinkFolderName(this.keys, local.id, local.name),
            sort: Number(local.sort),
            createdAt: Number(local.created_at),
            updatedAt: Number(local.updated_at),
            deletedAt: local.deleted_at === null ? null : Number(local.deleted_at),
          },
          Number(local.sync_version),
        )
        if (!res) return
        if (res.ok) {
          await this.db.execute(
            `UPDATE link_folders
                SET sync_version = ?, dirty = CASE WHEN local_rev = ? THEN 0 ELSE 1 END
              WHERE id = ?`,
            [res.version, local.local_rev, local.id],
          )
          report.pushed++
          break
        }
        await this.db.transaction((tx) => this.applyLinkFolder(tx, res.current))
        ;[local] = await this.db.query<LocalLinkFolder>(
          'SELECT * FROM link_folders WHERE id = ? AND dirty = 1',
          [id],
        )
      }
    }
  }

  private async pushLinkFolderItems(report: SyncReport) {
    if (!this.remote.pushLinkFolderItem) return
    const ids = await this.db.query<{ note_id: string }>(
      'SELECT note_id FROM link_folder_items WHERE dirty = 1',
    )
    for (const { note_id } of ids) {
      let [local] = await this.db.query<LocalLinkFolderItem>(
        'SELECT * FROM link_folder_items WHERE note_id = ? AND dirty = 1',
        [note_id],
      )
      for (let attempt = 0; local && attempt < MAX_PUSH_ATTEMPTS; attempt++) {
        const res = await this.remote.pushLinkFolderItem(
          {
            noteId: local.note_id,
            linkFolderId: local.link_folder_id,
            updatedAt: Number(local.updated_at),
          },
          Number(local.sync_version),
        )
        if (!res) return
        if (res.ok) {
          await this.db.execute(
            `UPDATE link_folder_items
                SET sync_version = ?, dirty = CASE WHEN local_rev = ? THEN 0 ELSE 1 END
              WHERE note_id = ?`,
            [res.version, local.local_rev, local.note_id],
          )
          report.pushed++
          break
        }
        await this.db.transaction((tx) => this.applyLinkFolderItem(tx, res.current))
        ;[local] = await this.db.query<LocalLinkFolderItem>(
          'SELECT * FROM link_folder_items WHERE note_id = ? AND dirty = 1',
          [note_id],
        )
      }
    }
  }

  private async pushFolderOrder(report: SyncReport) {
    if (!this.remote.pushFolderOrder) return
    const rows = await this.db.query<{ folder_key: string }>(
      'SELECT folder_key FROM folder_order WHERE dirty = 1',
    )
    for (const { folder_key } of rows) {
      let [local] = await this.db.query<LocalFolderOrder>(
        'SELECT * FROM folder_order WHERE folder_key = ? AND dirty = 1',
        [folder_key],
      )
      for (let attempt = 0; local && attempt < MAX_PUSH_ATTEMPTS; attempt++) {
        const res = await this.remote.pushFolderOrder(
          {
            folderKey: local.folder_key,
            sort: Number(local.sort),
            updatedAt: Number(local.updated_at),
          },
          Number(local.sync_version),
        )
        if (!res) return
        if (res.ok) {
          await this.db.execute(
            `UPDATE folder_order
                SET sync_version = ?, dirty = CASE WHEN local_rev = ? THEN 0 ELSE 1 END
              WHERE folder_key = ?`,
            [res.version, local.local_rev, local.folder_key],
          )
          report.pushed++
          break
        }
        await this.db.transaction((tx) => this.applyFolderOrder(tx, res.current))
        ;[local] = await this.db.query<LocalFolderOrder>(
          'SELECT * FROM folder_order WHERE folder_key = ? AND dirty = 1',
          [folder_key],
        )
      }
    }
  }

  /** Uploads dirty local revision snapshots of personal notes, E2EE per revision. */
  private async pushRevisions(noteId?: string) {
    if (!this.remote.pushRevision) return
    const rows = await this.db.query<{
      id: string
      note_id: string
      content: string
      source: string
      author: string
      created_at: number
      started_at: number | null
      local_rev: number
    }>(
      noteId
        ? `SELECT r.id, r.note_id, r.content, r.source, r.author, r.created_at, r.started_at, r.local_rev
             FROM note_revisions r
             JOIN notes n ON n.id = r.note_id
            WHERE r.dirty = 1 AND r.note_id = ? AND n.shared_id IS NULL
            ORDER BY r.created_at ASC LIMIT 50`
        : `SELECT r.id, r.note_id, r.content, r.source, r.author, r.created_at, r.started_at, r.local_rev
             FROM note_revisions r
             JOIN notes n ON n.id = r.note_id
            WHERE r.dirty = 1 AND n.shared_id IS NULL
            ORDER BY r.created_at ASC LIMIT 50`,
      noteId ? [noteId] : [],
    )
    const now = this.now()
    for (const r of rows) {
      // Freeze-before-push: wait until an active local edit bucket closes before uploading in background sync.
      if (!noteId && r.source === 'edit') {
        const createdAt = Number(r.created_at)
        const startedAt = Number(r.started_at ?? createdAt)
        if (
          now - createdAt < REVISION_FREEZE_IDLE_MS &&
          now - startedAt < REVISION_FREEZE_SPAN_MS
        ) {
          continue
        }
      }
      const sealed = encryptNoteRevision(this.keys, r.note_id, r.id, r.content)
      try {
        await this.remote.pushRevision({
          id: r.id,
          noteId: r.note_id,
          wrappedKey: sealed.wrappedKey,
          ciphertext: sealed.ciphertext,
          source: r.source as NoteRevisionSource,
          author: r.author,
          createdAt: Number(r.created_at),
        })
      } catch {
        // Non-fatal: skip this revision so one failing row never blocks all remaining revisions.
        continue
      }
      // Clear dirty only if the coalesced revision was not updated again while uploading.
      await this.db.execute('UPDATE note_revisions SET dirty = 0 WHERE id = ? AND local_rev = ?', [
        r.id,
        Number(r.local_rev),
      ])
    }
  }

  /**
   * Pulls a personal note's cloud E2EE revision history on demand (when opening the History panel)
   * and caches it in local SQLite. Pushes any local dirty revisions of this note first if allowed.
   */
  async fetchRevisions(noteId: string, opts: { push?: boolean } = {}): Promise<number> {
    if (opts.push) await this.pushRevisions(noteId).catch(() => undefined)
    if (!this.remote.pullRevisions) return 0
    const remote = await this.remote.pullRevisions(noteId, MAX_REVISIONS_PER_NOTE)
    // Scrub pulled revisions against any protected fragment values currently referenced by the note.
    const scrubs: { reference: string; values: readonly string[] }[] = []
    if (this.readProtectedValues) {
      const [local] = await this.db.query<{ content: string }>(
        'SELECT content FROM notes WHERE id = ?',
        [noteId],
      )
      if (local) {
        const seen = new Set<string>()
        for (const match of protectedReferenceMatches(local.content)) {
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
        let content = decryptNoteRevision(this.keys, r.noteId, r.id, {
          wrappedKey: r.wrappedKey,
          ciphertext: r.ciphertext,
        })
        for (const s of scrubs) {
          for (const v of s.values) {
            if (v) content = content.replaceAll(v, s.reference)
          }
        }
        decrypted.push({
          id: r.id,
          content,
          source: r.source,
          author: r.author,
          createdAt: r.createdAt,
        })
      } catch {
        // Skip unreadable revisions without breaking the rest of the history list.
      }
    }
    await new NoteHistory(this.db).mergeRemote(noteId, decrypted)
    return decrypted.length
  }

  /** Rows waiting to be pushed, for the sync status indicator. */
  async pendingCount(): Promise<number> {
    const [row] = await this.db.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM notes WHERE dirty = 1 AND shared_id IS NULL)
            + (SELECT count(*) FROM folders WHERE dirty = 1 AND shared_id IS NULL)
            + (SELECT count(*) FROM link_folders WHERE dirty = 1)
            + (SELECT count(*) FROM link_folder_items WHERE dirty = 1)
            + (SELECT count(*) FROM folder_order WHERE dirty = 1) AS n`,
    )
    return Number(row?.n ?? 0)
  }
}
