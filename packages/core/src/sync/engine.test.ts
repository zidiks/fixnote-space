import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  type AccountKeys,
  cryptoReady,
  deriveKeys,
  encryptNote,
  newRecoverySecret,
} from '../crypto'
import { prepareDatabase } from '../db/migrate'
import { NotesRepo } from '../notes/repo'
import type { SqlDriver } from '../platform'
import { protectedReference } from '../privacy/reference'
import { createMemoryDriver } from '../testing/memory-driver'
import { MemoryRemote } from '../testing/memory-remote'
import { SyncEngine } from './engine'
import { merge3 } from './merge'

let keys: AccountKeys
let remote: MemoryRemote
let clock: number

interface Device {
  db: SqlDriver
  repo: NotesRepo
  engine: SyncEngine
}

async function device(
  name: string,
  readProtectedValues?: () => Promise<readonly string[]>,
): Promise<Device> {
  const db = await createMemoryDriver()
  await prepareDatabase(db)
  let seq = 0
  const opts = { now: () => clock++, newId: () => `${name}-${String(++seq).padStart(4, '0')}` }
  return {
    db,
    repo: new NotesRepo(db, opts),
    engine: new SyncEngine(db, remote, keys, {
      ...opts,
      conflictHeading: () => 'CONFLICT',
      readProtectedValues,
    }),
  }
}

beforeAll(async () => {
  await cryptoReady()
  keys = deriveKeys(newRecoverySecret())
})

beforeEach(() => {
  remote = new MemoryRemote()
  clock = 1_000
})

describe('merge3', () => {
  it('takes the only changed side and merges separate paragraphs', () => {
    expect(merge3('a', 'a', 'b')).toBe('b')
    expect(merge3('b', 'a', 'a')).toBe('b')
    expect(merge3('X\n\nb', 'a\n\nb', 'a\n\nY')).toBe('X\n\nY')
    expect(merge3('X', 'a', 'Y')).toBeNull()
  })
})

describe('SyncEngine', () => {
  it('merges an offline edit into a newly protected note without keeping its old clear text', async () => {
    const value = 'synthetic-password-content'
    const fragmentId = crypto.randomUUID()
    const reference = protectedReference({ fragmentId, audience: 'personal' })
    const readProtected = async () => [value]
    const owner = await device('owner', readProtected)
    const offline = await device('offline', readProtected)
    const base = `# Account\n\nPassword: ${value}\n\nOriginal footer`
    const note = await owner.repo.createNote({ content: base })
    await owner.engine.sync()
    await offline.engine.sync()
    await offline.repo.updateContent(note.id, base.replace('Original footer', 'Offline footer'))
    await offline.db.execute(
      "INSERT INTO chat_messages (id, kind, content, scope, created_at) VALUES ('example', 'assistant', ?, '{}', 100)",
      [value],
    )
    await owner.repo.updateContent(note.id, base.replace(value, reference), {
      base,
      protect: { fragmentId, reference, values: [value] },
    })
    await owner.engine.sync()
    await offline.engine.sync()
    const saved = await offline.repo.getNote(note.id)
    expect(saved?.content).toContain(reference)
    expect(saved?.content).toContain('Offline footer')
    expect(saved?.content).not.toContain(value)
    const copy = await offline.db.query('SELECT content, base_content FROM notes')
    const history = await offline.db.query('SELECT content FROM chat_messages')
    expect(JSON.stringify(copy)).not.toContain(value)
    expect(JSON.stringify(history)).not.toContain(value)
  })

  it('moves notes and folders between devices, encrypted on the way', async () => {
    const a = await device('a')
    const b = await device('b')
    const folder = await a.repo.createFolder('Работа')
    const sub = await a.repo.createFolder('Проекты', folder.id)
    await a.repo.createNote({ content: '# Секретный план #work', folderId: sub.id })
    expect(await a.engine.sync()).toMatchObject({ pushed: 3 })

    for (const n of remote.notes.values()) expect(n.ciphertext).not.toContain('план')
    for (const f of remote.folders.values()) expect(f.nameSealed).not.toContain('Работа')

    expect(await b.engine.sync()).toMatchObject({ pulled: 3, pushed: 0 })
    const [note] = (await b.repo.listNotes()).items
    expect(note).toMatchObject({ title: 'Секретный план #work', folderId: sub.id })
    expect((await b.repo.listFolders()).map((f) => [f.name, f.parentId])).toEqual([
      ['Проекты', folder.id],
      ['Работа', null],
    ])
    expect((await b.repo.search('план')).length).toBe(1)
  })

  it('keeps when the text was written, whatever moves or syncs the note later', async () => {
    const a = await device('a')
    const b = await device('b')
    const note = await a.repo.createNote({
      content: 'старый текст',
      createdAt: 100,
      updatedAt: 200,
    })
    const folder = await a.repo.createFolder('Архив')
    await a.repo.moveNote(note.id, folder.id)
    await a.engine.sync()
    await b.engine.sync()
    expect(await b.repo.getNote(note.id)).toMatchObject({ createdAt: 100, updatedAt: 200 })

    // A text change on one device reaches the other with the time it was made.
    await b.repo.updateContent(note.id, 'новый текст')
    const edited = (await b.repo.getNote(note.id))?.updatedAt
    expect(edited).toBeGreaterThan(200)
    await b.engine.sync()
    clock += 1000
    await a.engine.sync()
    expect((await a.repo.getNote(note.id))?.updatedAt).toBe(edited)

    // A move on the other device brings no new text time.
    await b.repo.moveNote(note.id, null)
    await b.engine.sync()
    await a.engine.sync()
    expect(await a.repo.getNote(note.id)).toMatchObject({ folderId: null, updatedAt: edited })
  })

  it('a new device gets every note with its own time, not the time of the sync', async () => {
    const a = await device('a')
    for (let i = 0; i < 205; i++)
      await a.repo.createNote({ content: `note ${i}`, createdAt: 100 + i, updatedAt: 300 + i })
    await a.engine.sync()
    clock = 9_000_000
    const b = await device('b')
    await b.engine.sync()
    const { items } = await b.repo.listNotes({ limit: 200 })
    expect(items.slice(0, 2).map((n) => [n.title, n.createdAt, n.updatedAt])).toEqual([
      ['note 204', 304, 504],
      ['note 203', 303, 503],
    ])
    expect(items.every((n) => n.updatedAt < 9_000_000)).toBe(true)
  })

  it('a pulled text keeps its time even when it equals the time of the text it replaces', async () => {
    const a = await device('a')
    const b = await device('b')
    const note = await a.repo.createNote({ content: 'old', createdAt: 100, updatedAt: 200 })
    await a.engine.sync()
    await b.engine.sync()
    // The server's copy gets another text with the same time (a later move made it newer).
    const row = remote.notes.get(note.id)
    if (!row) throw new Error('not pushed')
    remote.notes.set(note.id, {
      ...row,
      ...encryptNote(keys, note.id, 'new'),
      updatedAt: 5_000,
      editedAt: 200,
      version: row.version + 1,
      seq: ++remote.seq,
    })
    await b.engine.sync()
    expect(await b.repo.getNote(note.id)).toMatchObject({ content: 'new', updatedAt: 200 })
  })

  it('only downloads when told not to push, and sends the waiting changes later', async () => {
    const a = await device('a')
    const b = await device('b')
    await a.repo.createNote({ content: 'с первого устройства' })
    await a.engine.sync()
    await b.repo.createNote({ content: 'со второго, пока без синхронизации' })
    expect(await b.engine.sync({ push: false })).toMatchObject({ pulled: 1, pushed: 0 })
    expect(remote.notes.size).toBe(1)
    expect(await b.engine.pendingCount()).toBe(1)
    expect(await b.engine.sync()).toMatchObject({ pushed: 1 })
    expect(remote.notes.size).toBe(2)
  })

  it('is idempotent', async () => {
    const a = await device('a')
    await a.repo.createNote({ content: 'x' })
    await a.engine.sync()
    expect(await a.engine.sync()).toEqual({
      pulled: 0,
      pushed: 0,
      merged: 0,
      conflictCopies: 0,
      dailiesMerged: 0,
    })
    expect(await a.engine.pendingCount()).toBe(0)
  })

  it('merges concurrent edits to different paragraphs on both devices', async () => {
    const a = await device('a')
    const b = await device('b')
    const n = await a.repo.createNote({ content: 'Title\n\nfirst\n\nsecond' })
    await a.engine.sync()
    await b.engine.sync()

    await a.repo.updateContent(n.id, 'Title\n\nfirst (edited on A)\n\nsecond')
    await b.repo.updateContent(n.id, 'Title\n\nfirst\n\nsecond (edited on B)')
    await a.engine.sync()
    expect(await b.engine.sync()).toMatchObject({ merged: 1, conflictCopies: 0 })
    await a.engine.sync()

    const expected = 'Title\n\nfirst (edited on A)\n\nsecond (edited on B)'
    expect((await a.repo.getNote(n.id))?.content).toBe(expected)
    expect((await b.repo.getNote(n.id))?.content).toBe(expected)
  })

  it('keeps both versions when the same line was changed on two devices', async () => {
    const a = await device('a')
    const b = await device('b')
    const n = await a.repo.createNote({ content: 'Plan\n\nmeet on Monday' })
    await a.engine.sync()
    await b.engine.sync()

    await a.repo.updateContent(n.id, 'Plan\n\nmeet on Tuesday')
    await b.repo.updateContent(n.id, 'Plan\n\nmeet on Friday')
    await a.engine.sync()
    expect(await b.engine.sync()).toMatchObject({ conflictCopies: 1 })
    await a.engine.sync()

    for (const d of [a, b]) {
      expect((await d.repo.getNote(n.id))?.content).toBe('Plan\n\nmeet on Tuesday')
      const all = (await d.repo.listNotes()).items
      expect(all).toHaveLength(2)
      const copy = all.find((x) => x.id !== n.id)
      expect((await d.repo.getNote(copy?.id ?? ''))?.content).toBe(
        'CONFLICT\n\nPlan\n\nmeet on Friday',
      )
    }
  })

  it('remembers the conflict where it happened and settles it the way the user picks', async () => {
    const a = await device('a')
    const b = await device('b')
    const n = await a.repo.createNote({ content: 'Plan\n\nmeet on Monday' })
    await a.engine.sync()
    await b.engine.sync()
    const clash = async () => {
      const cur = (await a.repo.getNote(n.id))?.content ?? ''
      await a.repo.updateContent(n.id, `${cur}\nA`)
      await b.repo.updateContent(n.id, `${(await b.repo.getNote(n.id))?.content}\nB`)
      await a.engine.sync()
      await b.engine.sync()
      await a.engine.sync()
      const [conflict] = await b.repo.conflicts()
      if (!conflict) throw new Error('no conflict')
      return conflict
    }

    const first = await clash()
    expect(first.noteId).toBe(n.id)
    // Only the device that made the copy has it to settle; the other just sees a note.
    expect(await a.repo.conflicts()).toEqual([])
    expect(await b.repo.conflicts(first.copyId)).toEqual([first])
    await b.repo.settleConflict(first.copyId, 'copy')
    expect((await b.repo.getNote(n.id))?.content).toBe('Plan\n\nmeet on Monday\nB')
    expect(await b.repo.getNote(first.copyId)).toBeNull()
    expect(await b.repo.conflicts()).toEqual([])
    await b.engine.sync()
    await a.engine.sync()

    const second = await clash()
    await b.repo.settleConflict(second.copyId, 'combined')
    expect((await b.repo.getNote(n.id))?.content).toBe('Plan\n\nmeet on Monday\nB\nA\nB')

    const third = await clash()
    await b.repo.settleConflict(third.copyId, 'both')
    expect(await b.repo.getNote(third.copyId)).not.toBeNull()
    expect(await b.repo.conflicts()).toEqual([])
  })

  it('resolves move versus delete by the later change', async () => {
    const a = await device('a')
    const b = await device('b')
    const f = await a.repo.createFolder('F')
    const n = await a.repo.createNote({ content: 'x' })
    await a.engine.sync()
    await b.engine.sync()

    await a.repo.moveNote(n.id, f.id)
    await b.repo.deleteNote(n.id) // later clock tick → wins
    await a.engine.sync()
    await b.engine.sync()
    await a.engine.sync()
    expect(await a.repo.getNote(n.id)).toBeNull()
    expect(await b.repo.getNote(n.id)).toBeNull()
  })

  it('keeps the latest pin change even when the other device edited the text later', async () => {
    const a = await device('a')
    const b = await device('b')
    const n = await a.repo.createNote({ content: 'x' })
    await a.engine.sync()
    await b.engine.sync()

    await a.repo.setPinned(n.id, true)
    await b.repo.updateContent(n.id, 'x edited') // later edit, no pin change
    await a.engine.sync()
    await b.engine.sync()
    await a.engine.sync()
    for (const d of [a, b]) {
      const note = await d.repo.getNote(n.id)
      expect(note?.content).toBe('x edited')
      expect(note?.pinnedAt).not.toBeNull()
    }

    await b.repo.setPinned(n.id, false)
    await b.engine.sync()
    await a.engine.sync()
    expect((await a.repo.getNote(n.id))?.pinnedAt).toBeNull()
  })

  it('renames folders last-writer-wins', async () => {
    const a = await device('a')
    const b = await device('b')
    const f = await a.repo.createFolder('Old')
    await a.engine.sync()
    await b.engine.sync()
    await a.repo.renameFolder(f.id, 'From A')
    await b.repo.renameFolder(f.id, 'From B')
    await a.engine.sync()
    await b.engine.sync()
    await a.engine.sync()
    for (const d of [a, b]) expect((await d.repo.listFolders())[0]?.name).toBe('From B')
  })

  it('joins two daily notes made for one date offline into one, on both devices', async () => {
    const a = await device('a')
    const b = await device('b')
    const template = '# Friday\n\n- [ ] '
    const na = await a.repo.getOrCreateDaily('2026-09-25', () => template)
    await a.repo.updateContent(na.id, '# Friday\n\n- [ ] Buy milk\n- [ ] Call mom')
    const nb = await b.repo.getOrCreateDaily('2026-09-25', () => template)
    await b.repo.updateContent(nb.id, '# Friday\n\n- [x] Call mom\n- [ ] Gym')
    await a.engine.sync()
    expect(await b.engine.sync()).toMatchObject({ dailiesMerged: 1 })
    await a.engine.sync()
    await b.engine.sync()
    const expected = '# Friday\n\n- [ ] Buy milk\n- [x] Call mom\n- [ ] Gym'
    for (const d of [a, b]) {
      const notes = (await d.repo.listNotes()).items
      // One note left: the one with the smaller id keeps the date and has both texts.
      expect(notes.map((n) => [n.id, n.dailyDate])).toEqual([[na.id, '2026-09-25']])
      expect((await d.repo.getNote(na.id))?.content).toBe(expected)
      expect(await d.engine.pendingCount()).toBe(0)
    }
  })

  it('does not lose an edit made while a push is in flight', async () => {
    const a = await device('a')
    const n = await a.repo.createNote({ content: 'v1' })
    remote.beforePush = async () => {
      remote.beforePush = undefined
      await a.repo.updateContent(n.id, 'v2')
    }
    await a.engine.sync()
    expect(await a.engine.pendingCount()).toBe(1)
    await a.engine.sync()
    const b = await device('b')
    await b.engine.sync()
    expect((await b.repo.getNote(n.id))?.content).toBe('v2')
  })

  // A dropped connection: the call throws as fetch does, the next sync goes on.
  const offline = () => {
    throw new TypeError('Failed to fetch')
  }

  const live = async (d: Device) =>
    Number(
      (
        await d.db.query<{ n: number }>('SELECT count(*) AS n FROM notes WHERE deleted_at IS NULL')
      )[0]?.n,
    )

  it('keeps a change when the connection drops before the server gets it', async () => {
    const a = await device('a')
    const n = await a.repo.createNote({ content: 'written offline' })
    const push = remote.pushNote
    remote.pushNote = offline
    await expect(a.engine.sync()).rejects.toThrow('Failed to fetch')
    expect(await a.engine.pendingCount()).toBe(1)
    remote.pushNote = push
    await a.engine.sync()
    expect(await a.engine.pendingCount()).toBe(0)
    const b = await device('b')
    await b.engine.sync()
    expect((await b.repo.getNote(n.id))?.content).toBe('written offline')
  })

  it('makes no copy when the server took a change but the answer was lost', async () => {
    const a = await device('a')
    const n = await a.repo.createNote({ content: 'v1' })
    const push = remote.pushNote
    remote.pushNote = async (row, base) => {
      await push(row, base)
      offline()
      return push(row, base)
    }
    await expect(a.engine.sync()).rejects.toThrow('Failed to fetch')
    remote.pushNote = push
    await a.engine.sync()
    expect(await a.engine.pendingCount()).toBe(0)
    expect(await live(a)).toBe(1)
    expect((await a.repo.getNote(n.id))?.content).toBe('v1')
  })

  it('goes on from where a download stopped when the connection drops between pages', async () => {
    const a = await device('a')
    for (let i = 0; i < 450; i++) await a.repo.createNote({ content: `note ${i}` })
    await a.engine.sync()
    const b = await device('b')
    const pull = remote.pullNotes
    let pages = 0
    remote.pullNotes = (after, limit) => (++pages === 2 ? offline() : pull(after, limit))
    await expect(b.engine.sync()).rejects.toThrow('Failed to fetch')
    remote.pullNotes = pull
    await b.engine.sync()
    expect(await live(b)).toBe(450)
    expect(await b.engine.pendingCount()).toBe(0)
  })

  it('serializes overlapping sync calls', async () => {
    const a = await device('a')
    await a.repo.createNote({ content: 'x' })
    const [r1, r2] = await Promise.all([a.engine.sync(), a.engine.sync()])
    expect(r1.pushed + r2.pushed).toBe(1)
    expect(remote.notes.size).toBe(1)
  })

  it('syncs E2EE personal link folders, order, assignments, unassignments, and deletes across devices', async () => {
    const a = await device('a')
    const b = await device('b')

    const design = await a.repo.createLinkFolder('Design')
    const tools = await a.repo.createLinkFolder('Tools')
    const link1 = await a.repo.createNote({ content: '# Figma\n\nhttps://figma.com\n' })
    const link2 = await a.repo.createNote({ content: '# Linear\n\nhttps://linear.app\n' })
    await a.repo.setNoteLinkFolder(link1.id, design.id)
    await a.repo.reorderLinkFolders([tools.id, design.id])
    await a.repo.renameLinkFolder(design.id, 'UI Design')

    await a.engine.sync()
    expect(await a.engine.pendingCount()).toBe(0)

    // Server stores only sealed folder names (no plaintext leak).
    const rawServer = JSON.stringify([...remote.linkFolders.values()])
    expect(rawServer).not.toContain('Design')
    expect(rawServer).not.toContain('Tools')

    // Device B pulls folders, order, and link assignments.
    await b.engine.sync()
    expect(await b.engine.pendingCount()).toBe(0)
    const foldersOnB = await b.repo.listLinkFolders()
    expect(foldersOnB.map((f) => [f.id, f.name, f.linkCount])).toEqual([
      [tools.id, 'Tools', 0],
      [design.id, 'UI Design', 1],
    ])
    const designLinksOnB = await b.repo.listNotes({
      filter: { links: true, linkFolderId: design.id },
    })
    expect(designLinksOnB.items.map((n) => n.id)).toEqual([link1.id])
    const personalLinksOnB = await b.repo.listNotes({
      filter: { links: true, linkFolderId: null },
    })
    expect(personalLinksOnB.items.map((n) => n.id)).toEqual([link2.id])

    // Device B moves link1 back to Personal and deletes Tools; Device A syncs both changes.
    await b.repo.setNoteLinkFolder(link1.id, null)
    await b.repo.deleteLinkFolder(tools.id)
    await b.engine.sync()
    await a.engine.sync()

    expect((await a.repo.listLinkFolders()).map((f) => [f.id, f.name, f.linkCount])).toEqual([
      [design.id, 'UI Design', 0],
    ])
    const personalOnA = await a.repo.listNotes({ filter: { links: true, linkFolderId: null } })
    expect(personalOnA.items.map((n) => n.id).sort()).toEqual([link1.id, link2.id].sort())
    expect(await a.engine.pendingCount()).toBe(0)
    expect(await b.engine.pendingCount()).toBe(0)
  })

  it('syncs per-account personal folder ordering across devices, including member shared folders with distinct local IDs', async () => {
    const a = await device('a')
    const b = await device('b')

    const personal1 = await a.repo.createFolder('Personal 1')
    const personal2 = await a.repo.createFolder('Personal 2')
    await a.engine.sync()
    await b.engine.sync()

    // Simulate a view-only shared folder from another user: Device A and Device B have DIFFERENT
    // local folder IDs, linked to the same canonical `shared_id`.
    const sharedId = 'shared-folder-canonical-id'
    await a.db.execute(
      `INSERT INTO folders (id, parent_id, name, sort, created_at, updated_at, shared_id, dirty)
       VALUES ('local-shared-a', NULL, 'Team Docs', 10, 1000, 1000, ?, 0)`,
      [sharedId],
    )
    await a.db.execute(
      `INSERT INTO shared_folders (shared_id, folder_id, role, folder_key, owner_id, name)
       VALUES (?, 'local-shared-a', 'view', 'k', 'other-owner', 'Team Docs')`,
      [sharedId],
    )
    await b.db.execute(
      `INSERT INTO folders (id, parent_id, name, sort, created_at, updated_at, shared_id, dirty)
       VALUES ('local-shared-b', NULL, 'Team Docs', 10, 1000, 1000, ?, 0)`,
      [sharedId],
    )
    await b.db.execute(
      `INSERT INTO shared_folders (shared_id, folder_id, role, folder_key, owner_id, name)
       VALUES (?, 'local-shared-b', 'view', 'k', 'other-owner', 'Team Docs')`,
      [sharedId],
    )

    // Device A puts the view-only shared folder first, then Personal 2, then Personal 1.
    await a.repo.reorderFolders(['local-shared-a', personal2.id, personal1.id])
    expect((await a.repo.listFolders()).map((f) => f.name)).toEqual([
      'Team Docs',
      'Personal 2',
      'Personal 1',
    ])
    // Member shared folder must NOT mark `folders` dirty (never pushed as personal or into shared layout).
    const [sharedRow] = await a.db.query<{ dirty: number }>(
      "SELECT dirty FROM folders WHERE id = 'local-shared-a'",
    )
    expect(Number(sharedRow?.dirty)).toBe(0)

    // Sync Device A -> server -> Device B.
    await a.engine.sync()
    expect(await a.engine.pendingCount()).toBe(0)
    expect(remote.folderOrder.get(sharedId)?.sort).toBe(1)

    await b.engine.sync()
    expect(await b.engine.pendingCount()).toBe(0)
    // Device B (with its own local ID 'local-shared-b') gets the exact same personal ordering!
    expect((await b.repo.listFolders()).map((f) => f.name)).toEqual([
      'Team Docs',
      'Personal 2',
      'Personal 1',
    ])
    expect((await b.repo.navigation()).folders.map((f) => f.name)).toEqual([
      'Team Docs',
      'Personal 2',
      'Personal 1',
    ])
  })

  it('skips pushing unshared non-empty notes inside writable shared folders via personal sync', async () => {
    const a = await device('a')
    const team = await a.repo.createFolder('Team')
    const sub = await a.repo.createFolder('Calls', team.id)
    await a.db.execute(
      `INSERT INTO shared_folders (shared_id, folder_id, role, folder_key, owner_id, name)
       VALUES ('sf-team', ?, 'owner', 'k', 'me', 'Team')`,
      [team.id],
    )

    const callNote = await a.repo.createNote({
      content: '# Call summary\n\nFull text written at once.',
      folderId: sub.id,
    })
    const inboxNote = await a.repo.createNote({
      content: '# Personal note\n\nStays in personal sync.',
      folderId: null,
    })

    await a.engine.sync()

    expect(remote.notes.has(inboxNote.id)).toBe(true)
    expect(remote.notes.has(callNote.id)).toBe(false)
  })
})
