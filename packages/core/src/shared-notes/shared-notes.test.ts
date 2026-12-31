import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { Attachments, attachmentUrl } from '../attachments'
import { addYCommentThread, readYComments } from '../comments'
import {
  cryptoReady,
  deriveKeys,
  newNoteKey,
  newRecoverySecret,
  openSealedBox,
  openSharedState,
  publicKeyB64,
  sealKeyForFolder,
  sealSharedState,
  sealToPublicKey,
} from '../crypto'
import { prepareDatabase } from '../db/migrate'
import { NoteHistory } from '../notes/history'
import { NotesRepo, ReadOnlyError } from '../notes/repo'
import type { BlobStore, SqlDriver } from '../platform'
import { protectedReference } from '../privacy/reference'
import { createMemoryDriver } from '../testing/memory-driver'
import { type DocProjector, PersonNotFoundError, SharedNotes } from './index'
import { MemorySharedServer } from './memory-server'

/** The editor's projection, for tests: the note is one Y.Text; edits keep a common prefix/suffix. */
const projector: DocProjector = {
  toMarkdown: (state) => {
    const d = new Y.Doc()
    Y.applyUpdate(d, state)
    return d.getText('t').toString()
  },
  fromMarkdown: (state, md) => {
    const d = new Y.Doc()
    if (state) Y.applyUpdate(d, state)
    const t = d.getText('t')
    const cur = t.toString()
    let p = 0
    while (p < cur.length && p < md.length && cur[p] === md[p]) p++
    let s = 0
    while (
      s < cur.length - p &&
      s < md.length - p &&
      cur[cur.length - 1 - s] === md[md.length - 1 - s]
    )
      s++
    d.transact(() => {
      t.delete(p, cur.length - p - s)
      t.insert(p, md.slice(p, md.length - s))
    })
    return Y.encodeStateAsUpdate(d)
  },
}

/** What the editor does on a device: edit the document, save it and the Markdown it shows. */
async function typeInEditor(d: Device, sharedId: string, edit: (t: Y.Text) => void) {
  const doc = await d.shared.doc(sharedId)
  const y = new Y.Doc()
  if (doc?.state) Y.applyUpdate(y, doc.state)
  edit(y.getText('t'))
  const markdown = y.getText('t').toString()
  await d.shared.saveDoc(sharedId, Y.encodeStateAsUpdate(y), markdown)
}

let server: MemorySharedServer
/** Moves every clock of the test (server and devices) forward. */
let offset = 0
const clock = () => Date.now() + offset
interface Device {
  db: SqlDriver
  repo: NotesRepo
  shared: SharedNotes
}

async function account(userId: string, email: string) {
  const keys = deriveKeys(newRecoverySecret())
  server.users.set(userId, { email, publicKey: publicKeyB64(keys) })
  let n = 0
  const device = async (): Promise<Device> => {
    const db = await createMemoryDriver()
    await prepareDatabase(db)
    const repo = new NotesRepo(db, { newId: () => `${userId}-${++n}-${Math.random()}` })
    return {
      db,
      repo,
      shared: new SharedNotes({
        db,
        repo,
        keys,
        remote: server.remoteFor(userId),
        projector,
        userId,
        now: clock,
      }),
    }
  }
  return { device }
}

const content = async (d: Device, noteId: string) => (await d.repo.getNote(noteId))?.content

/** A device's files (images and other attachments), with the bytes in memory. */
function filesOf(d: Device) {
  const map = new Map<string, Blob>()
  const blobs: BlobStore = {
    put: async (k, b) => void map.set(k, b),
    get: async (k) => map.get(k) ?? null,
    delete: async (k) => void map.delete(k),
  }
  return new Attachments(d.db, blobs)
}
const bytesOf = async (blob: Blob | null) =>
  blob ? [...new Uint8Array(await blob.arrayBuffer())] : null

beforeAll(cryptoReady)
beforeEach(() => {
  server = new MemorySharedServer()
  server.now = clock
  offset = 0
})

describe('SharedNotes', () => {
  it('sharing needs Pro from the owner; people invited join and edit on Free', async () => {
    server.isPro = (user) => user === 'ann'
    const ann = await (await account('ann', 'ann@x.io')).device()
    const bob = await (await account('bob', 'bob@x.io')).device()
    await (await account('cat', 'cat@x.io')).device()
    const own = await bob.repo.createNote({ content: 'Bob on Free' })
    await expect(bob.shared.share(own.id)).rejects.toThrow('pro_required')

    const note = await ann.repo.createNote({ content: 'Plan' })
    const id = await ann.shared.share(note.id)
    await ann.shared.invite(id, 'bob@x.io', 'edit')
    const bobNote = await bob.shared.accept(id)
    await typeInEditor(bob, id, (t) => t.insert(t.length, ' from Bob'))
    await bob.shared.sync()
    await ann.shared.sync()
    expect(await content(ann, note.id)).toBe('Plan from Bob')
    expect(await content(bob, bobNote)).toBe('Plan from Bob')

    // Ann's Pro ends: the note keeps working, new people cannot be invited.
    server.isPro = () => false
    await expect(ann.shared.invite(id, 'cat@x.io', 'view')).rejects.toThrow('pro_required')
    await typeInEditor(ann, id, (t) => t.insert(0, 'Our '))
    await ann.shared.sync()
    await bob.shared.sync()
    expect(await content(bob, bobNote)).toBe('Our Plan from Bob')
  })

  it('files in a shared note reach every member, sealed with the note key', async () => {
    const ann = await (await account('ann', 'ann@x.io')).device()
    const bob = await (await account('bob', 'bob@x.io')).device()
    const cat = await (await account('cat', 'cat@x.io')).device()
    const annFiles = filesOf(ann)
    const photo = await annFiles.add(new Blob([new Uint8Array([7, 7, 7])]), 'image/png')
    // The image was in the note before it was shared.
    const note = await ann.repo.createNote({
      content: `Trip\n\n![](${attachmentUrl(photo.id)})`,
    })
    const id = await ann.shared.share(note.id)
    await ann.shared.invite(id, 'bob@x.io', 'edit')
    await ann.shared.invite(id, 'cat@x.io', 'view')
    await bob.shared.accept(id)
    await cat.shared.accept(id)

    expect(await ann.shared.pushFiles(annFiles)).toBe(1)
    expect(await ann.shared.pushFiles(annFiles)).toBe(0)
    // Only ciphertext on the server.
    expect(server.files.get(`${id}/${photo.id}`)).not.toContain('BwcH')

    const bobFiles = filesOf(bob)
    expect(await bytesOf(await bobFiles.load(photo.id, bob.shared.fileSource()))).toEqual([7, 7, 7])
    const catFiles = filesOf(cat)
    expect(await bytesOf(await catFiles.load(photo.id, cat.shared.fileSource()))).toEqual([7, 7, 7])

    // Bob (an editor) adds a file; Cat (a viewer) cannot put one on the server.
    const scan = await bobFiles.add(new Blob([new Uint8Array([1, 2])]), 'application/pdf')
    const bobNote = await bob.repo.listNotes().then((p) => p.items[0])
    await typeInEditor(bob, id, (t) =>
      t.insert(t.length, `\n[scan.pdf](${attachmentUrl(scan.id)})`),
    )
    expect(await bob.shared.pushFiles(bobFiles)).toBe(1)
    await bob.shared.sync()
    await ann.shared.sync()
    expect(await bytesOf(await annFiles.load(scan.id, ann.shared.fileSource()))).toEqual([1, 2])
    expect(bobNote?.sharedId).toBe(id)
    const own = await catFiles.add(new Blob([new Uint8Array([9])]), 'image/png')
    await expect(server.remoteFor('cat').putFile(id, own.id, new Uint8Array([1]))).rejects.toThrow(
      'read only',
    )

    // Someone who is not a member gets nothing.
    const dan = await (await account('dan', 'dan@x.io')).device()
    await dan.repo.createNote({ content: `![](${attachmentUrl(photo.id)})` })
    expect(await server.remoteFor('dan').getFile(id, photo.id)).toBeNull()
  })

  it('shares a note with a person who then edits it; edits flow both ways and merge', async () => {
    const ann = await (await account('ann', 'ann@x.io')).device()
    const bob = await (await account('bob', 'bob@x.io')).device()
    const note = await ann.repo.createNote({ content: 'Plan\nmeet on Monday' })
    const id = await ann.shared.share(note.id)
    expect((await ann.repo.getNote(note.id))?.sharedId).toBe(id)
    // The server has only ciphertext.
    expect(server.notes.get(id)?.state).not.toContain('Monday')

    await expect(ann.shared.invite(id, 'nobody@x.io', 'edit')).rejects.toBeInstanceOf(
      PersonNotFoundError,
    )
    await ann.shared.invite(id, ' BOB@x.io', 'edit')
    // An invitation first: nothing joins Bob's notes until he accepts.
    const report = await bob.shared.sync()
    expect(report.added).toEqual([])
    expect(report.invites).toEqual([id])
    expect((await bob.repo.listNotes()).items).toHaveLength(0)
    expect(await bob.shared.invites()).toEqual([
      { kind: 'note', sharedId: id, from: 'ann@x.io', role: 'edit', title: 'Plan' },
    ])
    const bobNote = await bob.shared.accept(id)
    expect((await bob.shared.sync()).invites).toEqual([])
    expect(await content(bob, bobNote)).toBe('Plan\nmeet on Monday')

    // Both edit at the same time, different places.
    await typeInEditor(ann, id, (t) => t.insert(0, 'Team '))
    await typeInEditor(bob, id, (t) => t.insert(t.length, ' at 10'))
    await ann.shared.sync()
    await bob.shared.sync()
    await ann.shared.sync()
    expect(await content(ann, note.id)).toBe('Team Plan\nmeet on Monday at 10')
    expect(await content(bob, bobNote)).toBe('Team Plan\nmeet on Monday at 10')

    // Settled: another round sends nothing (no ping-pong between devices).
    const before = server.notes.get(id)?.version
    await ann.shared.sync()
    await bob.shared.sync()
    expect(server.notes.get(id)?.version).toBe(before)
  })

  it('a shared note has the time its text was saved, not when it reached a device', async () => {
    const day = 86_400_000
    const ann = await (await account('ann', 'ann@x.io')).device()
    const bob = await (await account('bob', 'bob@x.io')).device()
    offset = -10 * day
    const note = await ann.repo.createNote({ content: 'Plan', createdAt: clock() })
    const id = await ann.shared.share(note.id)
    const shared = (await ann.repo.getNote(note.id))?.updatedAt
    const saved = server.notes.get(id)?.updatedAt
    await ann.shared.invite(id, 'bob@x.io', 'edit')

    // Bob joins ten days later: his copy is as old as the text.
    offset = 0
    const bobNote = await bob.shared.accept(id)
    expect(saved).toBeLessThan(Date.now() - 9 * day)
    expect(await bob.repo.getNote(bobNote)).toMatchObject({
      content: 'Plan',
      createdAt: saved,
      updatedAt: saved,
    })
    // Syncing again changes nothing, for the owner either.
    await bob.shared.sync()
    await ann.shared.sync()
    expect((await bob.repo.getNote(bobNote))?.updatedAt).toBe(saved)
    expect((await ann.repo.getNote(note.id))?.updatedAt).toBe(shared)

    // Ann's next edit reaches Bob with the time it was saved, however late he syncs.
    offset = -5 * day
    await typeInEditor(ann, id, (t) => t.insert(t.length, ' v2'))
    await ann.shared.sync()
    const saved2 = server.notes.get(id)?.updatedAt
    offset = 0
    await bob.shared.sync()
    expect(await bob.repo.getNote(bobNote)).toMatchObject({ content: 'Plan v2', updatedAt: saved2 })

    // A copy that got the time of a sync from an older version of the app gets the save's back.
    await bob.db.execute('UPDATE notes SET edited_at = ?, created_at = ? WHERE id = ?', [
      Date.now(),
      Date.now(),
      bobNote,
    ])
    await bob.shared.sync()
    expect(await bob.repo.getNote(bobNote)).toMatchObject({ updatedAt: saved2, createdAt: saved2 })
    // Not while an edit made here waits to be saved.
    await typeInEditor(bob, id, (t) => t.insert(0, 'Our '))
    const typed = (await bob.repo.getNote(bobNote))?.updatedAt
    expect(typed).toBeGreaterThan(Date.now() - day)
    await bob.shared.sync()
    await bob.shared.sync()
    expect((await bob.repo.getNote(bobNote))?.updatedAt).toBe(typed)
  })

  it('a sync fetches a document only when someone saved it since', async () => {
    const ann = await (await account('ann', 'ann@x.io')).device()
    const bob = await (await account('bob', 'bob@x.io')).device()
    const note = await ann.repo.createNote({ content: 'Plan' })
    const id = await ann.shared.share(note.id)
    await ann.shared.invite(id, 'bob@x.io', 'edit')
    const bobNote = await bob.shared.accept(id)
    await bob.shared.sync()
    await ann.shared.sync()

    server.calls.state = 0
    await bob.shared.sync()
    await bob.shared.sync()
    expect(server.calls.state).toBe(0)

    await typeInEditor(ann, id, (t) => t.insert(t.length, '!'))
    await ann.shared.sync()
    await bob.shared.sync()
    expect(server.calls.state).toBe(1)
    expect(await content(bob, bobNote)).toBe('Plan!')
  })

  it('a note sealed with a wrong key is set right by the owner; other notes keep syncing', async () => {
    const annAccount = await account('ann', 'ann@x.io')
    const ann = await annAccount.device()
    const bob = await (await account('bob', 'bob@x.io')).device()
    const cat = await (await account('cat', 'cat@x.io')).device()
    const note = await ann.repo.createNote({ content: 'Plan' })
    const other = await ann.repo.createNote({ content: 'Other' })
    const id = await ann.shared.share(note.id)
    const otherId = await ann.shared.share(other.id)
    await ann.shared.invite(id, 'bob@x.io', 'edit')
    await ann.shared.invite(otherId, 'bob@x.io', 'edit')
    const bobNote = await bob.shared.accept(id)
    const bobOther = await bob.shared.accept(otherId)
    await bob.shared.sync()

    await typeInEditor(ann, otherId, (t) => t.insert(t.length, '!'))
    await ann.shared.sync()
    // A device that went wrong saved the note sealed with a key of its own.
    const y = new Y.Doc()
    y.getText('t').insert(0, 'garbled')
    const version = (await server.remoteFor('ann').state(id))?.version ?? 0
    await server
      .remoteFor('ann')
      .saveState(id, sealSharedState(newNoteKey(), id, Y.encodeStateAsUpdate(y)), version)
    // Bob cannot open it, and still gets the other note.
    const report = await bob.shared.sync()
    expect(report.unreadable).toEqual([id])
    expect(await content(bob, bobOther)).toBe('Other!')

    // This device of Ann's kept a key of its own and invited Cat with it.
    await ann.db.execute('UPDATE shared_docs SET note_key = ? WHERE shared_id = ?', [
      newNoteKey(),
      id,
    ])
    await ann.shared.invite(id, 'cat@x.io', 'view')
    const catNote = await cat.shared.accept(id)
    await typeInEditor(ann, id, (t) => t.insert(t.length, ' v2'))
    // Ann's sync takes the note's key back, saves over what nobody could open and gives every
    // member the key again; then everyone reads the same note.
    expect((await ann.shared.sync()).unreadable).toEqual([])
    expect((await bob.shared.sync()).unreadable).toEqual([])
    expect((await cat.shared.sync()).unreadable).toEqual([])
    expect(await content(bob, bobNote)).toBe('Plan v2')
    expect(await content(cat, catNote)).toBe('Plan v2')

    // Sharing it again from another device of Ann's keeps the note's key.
    const again = await annAccount.device()
    const copy = await again.repo.createNote({ content: 'Plan v2' })
    await again.db.execute('UPDATE notes SET id = ? WHERE id = ?', [note.id, copy.id])
    expect(await again.shared.share(note.id)).toBe(id)
    expect((await again.shared.doc(id))?.noteKey).toBe((await ann.shared.doc(id))?.noteKey)
  })

  it('takes in edits made to the note outside the editor (MCP, AI)', async () => {
    const ann = await (await account('ann', 'ann@x.io')).device()
    const bob = await (await account('bob', 'bob@x.io')).device()
    const note = await ann.repo.createNote({ content: 'List\n- milk' })
    const id = await ann.shared.share(note.id)
    await ann.shared.invite(id, 'bob@x.io', 'edit')
    const bobNote = await bob.shared.accept(id)
    // An MCP client appends a line to Bob's copy through the repo.
    await bob.repo.updateContent(bobNote, 'List\n- milk\n- bread')
    await bob.shared.sync()
    await ann.shared.sync()
    expect(await content(ann, note.id)).toBe('List\n- milk\n- bread')

    // While the note is open: the next save of the editor takes such an edit in, with the typing.
    const open = new Y.Doc()
    Y.applyUpdate(open, (await bob.shared.doc(id))?.state as Uint8Array)
    await bob.repo.updateContent(bobNote, 'List\n- milk\n- bread\n- eggs')
    open.getText('t').insert(0, 'My ')
    const taken = await bob.shared.saveDoc(
      id,
      Y.encodeStateAsUpdate(open),
      'My List\n- milk\n- bread',
    )
    Y.applyUpdate(open, taken as Uint8Array)
    expect(open.getText('t').toString()).toBe('My List\n- milk\n- bread\n- eggs')
    expect(await content(bob, bobNote)).toBe('My List\n- milk\n- bread\n- eggs')
    // Taken once: the next save has nothing to take in, and sync adds nothing twice.
    expect(
      await bob.shared.saveDoc(id, Y.encodeStateAsUpdate(open), open.getText('t').toString()),
    ).toBeNull()
    await bob.shared.sync()
    await ann.shared.sync()
    expect(await content(ann, note.id)).toBe('My List\n- milk\n- bread\n- eggs')

    // The assistant's change is typed into the open editor: nothing to take in, nothing doubled.
    await bob.repo.updateContent(bobNote, 'My List\n- milk\n- bread\n- eggs\n- tea')
    open.getText('t').insert(open.getText('t').length, '\n- tea')
    const text = open.getText('t').toString()
    expect(
      await bob.shared.saveDoc(id, Y.encodeStateAsUpdate(open), text, { taken: true }),
    ).toBeNull()
    await bob.shared.sync()
    expect(await content(bob, bobNote)).toBe('My List\n- milk\n- bread\n- eggs\n- tea')
  })

  it('a viewer gets edits but cannot change the note', async () => {
    const ann = await (await account('ann', 'ann@x.io')).device()
    const cat = await (await account('cat', 'cat@x.io')).device()
    const note = await ann.repo.createNote({ content: 'Read me' })
    const id = await ann.shared.share(note.id)
    await ann.shared.invite(id, 'cat@x.io', 'view')
    const catNote = await cat.shared.accept(id)
    await expect(
      cat.repo.updateContent(catNote, 'Read me, changed by the viewer'),
    ).rejects.toBeInstanceOf(ReadOnlyError)
    await cat.shared.sync()
    expect(await content(cat, catNote)).toBe('Read me')
    await typeInEditor(ann, id, (t) => t.insert(t.length, '!'))
    await ann.shared.sync()
    await cat.shared.sync()
    expect(await content(cat, catNote)).toBe('Read me!')
  })

  it("links the owner's own note on the owner's other devices instead of copying it", async () => {
    const annAccount = await account('ann', 'ann@x.io')
    const mac = await annAccount.device()
    const pc = await annAccount.device()
    const note = await mac.repo.createNote({ content: 'Shared plan' })
    // The personal sync brought the same note (same id) to the other device earlier.
    await new NotesRepo(pc.db, { newId: () => note.id }).createNote({ content: note.content })
    const id = await mac.shared.share(note.id)
    const report = await pc.shared.sync()
    expect(report.added).toEqual([])
    expect((await pc.repo.getNote(note.id))?.sharedId).toBe(id)
    expect((await pc.repo.listNotes()).items).toHaveLength(1)
    await typeInEditor(mac, id, (t) => t.insert(t.length, ' v2'))
    await mac.shared.sync()
    await pc.shared.sync()
    expect(await content(pc, note.id)).toBe('Shared plan v2')
  })

  it('leaving and unsharing: members lose the note, the owner keeps it as a personal note', async () => {
    const ann = await (await account('ann', 'ann@x.io')).device()
    const bob = await (await account('bob', 'bob@x.io')).device()
    const cat = await (await account('cat', 'cat@x.io')).device()
    const note = await ann.repo.createNote({ content: 'Trip' })
    const id = await ann.shared.share(note.id)
    await ann.shared.invite(id, 'bob@x.io', 'edit')
    await ann.shared.invite(id, 'cat@x.io', 'edit')
    const bobNote = await bob.shared.accept(id)
    const catNote = await cat.shared.accept(id)

    await bob.shared.leave(id)
    expect(await bob.repo.getNote(bobNote)).toBeNull()
    expect((await ann.shared.members(id)).map((m) => m.email).sort()).toEqual([
      'ann@x.io',
      'cat@x.io',
    ])

    await ann.shared.unshare(id)
    expect((await ann.repo.getNote(note.id))?.sharedId).toBeNull()
    expect(await content(ann, note.id)).toBe('Trip')
    expect((await cat.shared.sync()).removed).toEqual([{ sharedId: id, kept: false }])
    expect(await cat.repo.getNote(catNote)).toBeNull()
  })

  it('declining an invitation removes it; an invited person cannot save before accepting', async () => {
    const ann = await (await account('ann', 'ann@x.io')).device()
    const bob = await (await account('bob', 'bob@x.io')).device()
    const note = await ann.repo.createNote({ content: 'Not for Bob' })
    const id = await ann.shared.share(note.id)
    await ann.shared.invite(id, 'bob@x.io', 'edit')
    await expect(server.remoteFor('bob').saveState(id, 'x', 1)).rejects.toThrow('read only')
    expect((await ann.shared.members(id)).map((m) => [m.email, m.accepted])).toEqual([
      ['ann@x.io', true],
      ['bob@x.io', false],
    ])
    await bob.shared.decline(id)
    expect(await bob.shared.invites()).toEqual([])
    expect((await bob.shared.sync()).added).toEqual([])
    expect((await ann.shared.members(id)).map((m) => m.email)).toEqual(['ann@x.io'])
  })

  it('an editor made a viewer: the role change is reported, unsaved edits are dropped', async () => {
    const ann = await (await account('ann', 'ann@x.io')).device()
    const bob = await (await account('bob', 'bob@x.io')).device()
    const note = await ann.repo.createNote({ content: 'Agenda' })
    const id = await ann.shared.share(note.id)
    await ann.shared.invite(id, 'bob@x.io', 'edit')
    const bobNote = await bob.shared.accept(id)
    // Bob types, but Ann takes the right to edit away before his device sends it.
    await typeInEditor(bob, id, (t) => t.insert(t.length, ' (Bob was here)'))
    await ann.shared.setRole(id, 'bob', 'view')
    const report = await bob.shared.sync()
    expect(report.roles).toEqual([{ sharedId: id, role: 'view' }])
    expect(await content(bob, bobNote)).toBe('Agenda')
    // A late save from an editor still open is ignored, and the note itself is read-only now.
    const late = new Y.Doc()
    late.getText('t').insert(0, 'Late ')
    await bob.shared.saveDoc(id, Y.encodeStateAsUpdate(late), 'Late Agenda')
    await expect(bob.repo.updateContent(bobNote, 'Late Agenda')).rejects.toBeInstanceOf(
      ReadOnlyError,
    )
    await bob.shared.sync()
    expect(await content(bob, bobNote)).toBe('Agenda')
    await typeInEditor(ann, id, (t) => t.insert(t.length, ' v2'))
    await ann.shared.sync()
    await bob.shared.sync()
    expect(await content(bob, bobNote)).toBe('Agenda v2')
    expect(await content(ann, note.id)).toBe('Agenda v2')
  })

  it('invitations expire after 30 days; inviting again sends a fresh one', async () => {
    const ann = await (await account('ann', 'ann@x.io')).device()
    const bob = await (await account('bob', 'bob@x.io')).device()
    const note = await ann.repo.createNote({ content: 'Old' })
    const id = await ann.shared.share(note.id)
    await ann.shared.invite(id, 'bob@x.io', 'edit')
    offset = 31 * 86_400_000
    expect(await bob.shared.invites()).toEqual([])
    expect((await bob.shared.sync()).invites).toEqual([])
    await expect(bob.shared.accept(id)).rejects.toThrow('not invited')
    const [, invited] = await ann.shared.members(id)
    expect(invited && ann.shared.isExpired(invited)).toBe(true)
    await ann.shared.invite(id, 'bob@x.io', 'edit')
    expect((await bob.shared.invites()).map((i) => i.sharedId)).toEqual([id])
    await bob.shared.accept(id)
  })
})

describe('shared folders', () => {
  const inFolder = async (d: Device, folderId: string) =>
    (
      await d.db.query<{ content: string }>(
        `SELECT content FROM notes WHERE deleted_at IS NULL AND folder_id IN (
           WITH RECURSIVE sub(id) AS (SELECT ? UNION ALL SELECT f.id FROM folders f JOIN sub ON f.parent_id = sub.id)
           SELECT id FROM sub) ORDER BY content`,
        [folderId],
      )
    ).map((r) => r.content)

  /** The folders of a device as paths, sorted. */
  const tree = async (d: Device) => {
    const folders = await d.repo.listFolders()
    const path = (id: string | null): string => {
      const f = folders.find((x) => x.id === id)
      return f ? (f.parentId ? `${path(f.parentId)}/${f.name}` : f.name) : ''
    }
    return folders.map((f) => path(f.id)).sort()
  }
  /** Which folder (by name) each note is in. */
  const where = async (d: Device) => {
    const folders = await d.repo.listFolders()
    const out: Record<string, string> = {}
    for (const n of (await d.repo.listNotes()).items)
      out[n.title] = folders.find((f) => f.id === n.folderId)?.name ?? ''
    return out
  }

  async function setUp() {
    const ann = await (await account('ann', 'ann@x.io')).device()
    const bob = await (await account('bob', 'bob@x.io')).device()
    const cat = await (await account('cat', 'cat@x.io')).device()
    const trip = await ann.repo.createFolder('Trip')
    const hotels = await ann.repo.createFolder('Hotels', trip.id)
    const plan = await ann.repo.createNote({ content: 'Plan', folderId: trip.id })
    const hotel = await ann.repo.createNote({ content: 'Hotel Roma', folderId: hotels.id })
    await ann.repo.createNote({ content: 'Not in the folder' })
    const id = await ann.shared.shareFolder(trip.id)
    await ann.shared.inviteToFolder(id, 'bob@x.io', 'edit')
    await ann.shared.inviteToFolder(id, 'cat@x.io', 'view')
    return { ann, bob, cat, trip, plan, hotel, id }
  }

  it('gives members every note of the folder and its subfolders, once they accept', async () => {
    const { ann, bob, trip, id } = await setUp()
    expect(await ann.shared.folder(trip.id)).toMatchObject({ sharedId: id, owner: true })
    // The server has only ciphertext.
    expect(server.folders.get(id)?.name).not.toContain('Trip')

    const report = await bob.shared.sync()
    expect(report.invites).toEqual([id])
    expect(await bob.repo.listFolders()).toEqual([])
    expect(await bob.shared.invites()).toEqual([
      { kind: 'folder', sharedId: id, from: 'ann@x.io', role: 'edit', title: 'Trip' },
    ])
    const bobTrip = await bob.shared.acceptFolder(id)
    // The same tree: Hotels inside Trip, each note where Ann has it.
    expect(await tree(bob)).toEqual(['Trip', 'Trip/Hotels'])
    expect(await inFolder(bob, bobTrip)).toEqual(['Hotel Roma', 'Plan'])
    expect(await where(bob)).toEqual({ 'Hotel Roma': 'Hotels', Plan: 'Trip' })
    // Ann's folder, not Bob's: it stays out of his personal sync.
    const [row] = await bob.db.query<{ shared_id: string | null; dirty: number }>(
      'SELECT shared_id, dirty FROM folders WHERE id = ?',
      [bobTrip],
    )
    expect(row).toEqual({ shared_id: id, dirty: 0 })
    expect(await bob.shared.folderOf(bobTrip)).toMatchObject({ role: 'edit', owner: false })
  })

  it('files in notes of a shared folder reach its members', async () => {
    const { ann, bob, trip, id } = await setUp()
    const annFiles = filesOf(ann)
    const map = await annFiles.add(new Blob([new Uint8Array([4, 2])]), 'image/png')
    await ann.repo.createNote({
      content: `Map\n\n![](${attachmentUrl(map.id)})`,
      folderId: trip.id,
    })
    await ann.shared.sync()
    expect(await ann.shared.pushFiles(annFiles)).toBe(1)
    await bob.shared.acceptFolder(id)
    const bobFiles = filesOf(bob)
    expect(await bytesOf(await bobFiles.load(map.id, bob.shared.fileSource()))).toEqual([4, 2])
  })

  it('an editor adds notes and edits; the owner renames; everyone sees it', async () => {
    const { ann, bob, trip, plan, id } = await setUp()
    const bobTrip = await bob.shared.acceptFolder(id)
    await bob.repo.createNote({ content: 'Tickets', folderId: bobTrip })
    await bob.repo.createNote({ content: '', folderId: bobTrip }) // empty: not shared yet
    await bob.shared.sync()
    await ann.shared.sync()
    expect(await inFolder(ann, trip.id)).toEqual(['Hotel Roma', 'Plan', 'Tickets'])

    const bobPlan = (await bob.repo.listNotes()).items.find((n) => n.title === 'Plan')
    await typeInEditor(bob, bobPlan?.sharedId as string, (t) => t.insert(t.length, ' v2'))
    await bob.shared.sync()
    await ann.shared.sync()
    expect(await content(ann, plan.id)).toBe('Plan v2')

    await ann.repo.renameFolder(trip.id, 'Rome trip')
    await ann.shared.sync()
    await bob.shared.sync()
    expect(await tree(bob)).toEqual(['Rome trip', 'Rome trip/Hotels'])
  })

  it('a note deleted in the folder is deleted for everyone once its undo has run out', async () => {
    const { ann, bob, trip, plan, id } = await setUp()
    const bobTrip = await bob.shared.acceptFolder(id)
    const bobPlan = (await bob.repo.listNotes()).items.find((n) => n.title === 'Plan')
    await bob.repo.deleteNote(bobPlan?.id as string)
    await bob.shared.sync()
    await ann.shared.sync()
    expect(await content(ann, plan.id)).toBe('Plan') // still undoable on Bob's side
    offset = 20_000
    await bob.shared.sync()
    await ann.shared.sync()
    expect(await ann.repo.getNote(plan.id)).toBeNull()
    expect(await inFolder(ann, trip.id)).toEqual(['Hotel Roma'])
    expect(await inFolder(bob, bobTrip)).toEqual(['Hotel Roma'])
  })

  it('a note deleted in the folder and brought back joins it again', async () => {
    const { ann, bob, trip, plan, id } = await setUp()
    const bobTrip = await bob.shared.acceptFolder(id)
    await ann.repo.deleteNote(plan.id)
    offset = 20_000
    await ann.shared.sync()
    await bob.shared.sync()
    expect(await inFolder(bob, bobTrip)).toEqual(['Hotel Roma'])
    // Undone later (the AI activity log, the trash): the same note, the same server record.
    await ann.repo.restoreNote(plan.id)
    await ann.shared.sync()
    await bob.shared.sync()
    expect(await inFolder(ann, trip.id)).toEqual(['Hotel Roma', 'Plan'])
    expect(await inFolder(bob, bobTrip)).toEqual(['Hotel Roma', 'Plan'])
  })

  it('a note moves from one shared folder of the owner to another', async () => {
    const { ann, bob, plan, id } = await setUp()
    const bobTrip = await bob.shared.acceptFolder(id)
    const work = await ann.repo.createFolder('Work')
    const workId = await ann.shared.shareFolder(work.id)
    await ann.shared.inviteToFolder(workId, 'bob@x.io', 'edit')
    const bobWork = await bob.shared.acceptFolder(workId)
    await ann.repo.moveNote(plan.id, work.id)
    await ann.shared.sync()
    await ann.shared.sync()
    await bob.shared.sync()
    expect(await inFolder(bob, bobTrip)).toEqual(['Hotel Roma'])
    expect(await inFolder(bob, bobWork)).toEqual(['Plan'])
  })

  it('the owner moves a note out: members lose it, the owner keeps it', async () => {
    const { ann, bob, hotel, id } = await setUp()
    const bobTrip = await bob.shared.acceptFolder(id)
    await ann.repo.moveNote(hotel.id, null)
    await ann.shared.sync()
    await bob.shared.sync()
    expect(await inFolder(bob, bobTrip)).toEqual(['Plan'])
    expect(await content(ann, hotel.id)).toBe('Hotel Roma')
    expect((await ann.repo.getNote(hotel.id))?.sharedId).toBeNull()
  })

  it('a viewer can change nothing in the folder, and still gets every change', async () => {
    const { ann, cat, trip, plan, id } = await setUp()
    const catTrip = await cat.shared.acceptFolder(id)
    expect(await cat.shared.folderOf(catTrip)).toMatchObject({ role: 'view' })
    expect((await cat.repo.listFolders()).find((f) => f.id === catTrip)?.shared).toBe('view')
    const catPlan = (await cat.repo.listNotes()).items.find((n) => n.title === 'Plan')
    expect(catPlan?.readOnly).toBe(true)
    const noteId = catPlan?.id as string
    const denied = [
      cat.repo.createNote({ content: 'From the viewer', folderId: catTrip }),
      cat.repo.updateContent(noteId, 'Changed'),
      cat.repo.moveNote(noteId, null),
      cat.repo.deleteNote(noteId),
      cat.repo.createFolder('Sub', catTrip),
      cat.repo.renameFolder(catTrip, 'Mine'),
    ]
    for (const attempt of denied) await expect(attempt).rejects.toBeInstanceOf(ReadOnlyError)
    // Not an edit of the note: pinning it for oneself is fine.
    await cat.repo.setPinned(noteId, true)
    // Nor may a note be moved in from outside.
    const own = await cat.repo.createNote({ content: 'Mine' })
    await expect(cat.repo.moveNote(own.id, catTrip)).rejects.toBeInstanceOf(ReadOnlyError)

    await ann.repo.updateContent(plan.id, 'Plan v3')
    await ann.shared.sync()
    await cat.shared.sync()
    expect(await content(cat, noteId)).toBe('Plan v3')
    expect(await inFolder(ann, trip.id)).toEqual(['Hotel Roma', 'Plan v3'])
  })

  it('unsharing: members lose folder and notes, the owner keeps both', async () => {
    const { ann, bob, trip, id } = await setUp()
    await bob.shared.acceptFolder(id)
    await ann.shared.unshareFolder(id)
    expect(await ann.shared.folder(trip.id)).toBeNull()
    expect(await inFolder(ann, trip.id)).toEqual(['Hotel Roma', 'Plan'])
    const report = await bob.shared.sync()
    expect(report.removedFolders).toHaveLength(1)
    expect(await bob.repo.listFolders()).toEqual([])
    expect((await bob.repo.listNotes()).items).toEqual([])
  })

  it('a member deleting their copy of the folder leaves it (after the undo)', async () => {
    const { ann, bob, id } = await setUp()
    const bobTrip = await bob.shared.acceptFolder(id)
    await bob.repo.deleteFolder(bobTrip)
    await bob.shared.sync()
    expect((await ann.shared.folderMembers(id)).map((m) => m.email)).toContain('bob@x.io')
    offset = 20_000
    await bob.shared.sync()
    expect((await ann.shared.folderMembers(id)).map((m) => m.email)).not.toContain('bob@x.io')
    expect((await bob.repo.listNotes()).items).toEqual([])
  })

  it("links the owner's notes on the owner's other device instead of copying them", async () => {
    const annAccount = await account('ann', 'ann@x.io')
    const mac = await annAccount.device()
    const pc = await annAccount.device()
    const folder = await mac.repo.createFolder('Work')
    const note = await mac.repo.createNote({ content: 'Budget', folderId: folder.id })
    // The personal sync brought the folder and note (same ids) to the other device earlier.
    await new NotesRepo(pc.db, { newId: () => folder.id }).createFolder('Work')
    await new NotesRepo(pc.db, { newId: () => note.id }).createNote({
      content: 'Budget',
      folderId: folder.id,
    })
    await mac.shared.shareFolder(folder.id)
    await pc.shared.sync()
    expect((await pc.repo.listFolders()).map((f) => f.name)).toEqual(['Work'])
    expect((await pc.repo.listNotes()).items).toHaveLength(1)
    expect((await pc.repo.getNote(note.id))?.sharedId).not.toBeNull()
  })

  it('editors reorganize the subfolders; everyone gets the same tree', async () => {
    const { ann, bob, cat, trip, id } = await setUp()
    const bobTrip = await bob.shared.acceptFolder(id)
    await cat.shared.acceptFolder(id)
    // Bob makes a subfolder and moves the plan into it.
    const ideas = await bob.repo.createFolder('Ideas', bobTrip)
    const plan = (await bob.repo.listNotes()).items.find((n) => n.title === 'Plan')
    await bob.repo.moveNote(plan?.id as string, ideas.id)
    await bob.shared.sync()
    await ann.shared.sync()
    await cat.shared.sync()
    for (const d of [ann, cat]) {
      expect(await tree(d)).toEqual(['Trip', 'Trip/Hotels', 'Trip/Ideas'])
      expect(await where(d)).toMatchObject({ Plan: 'Ideas', 'Hotel Roma': 'Hotels' })
    }
    // Bob's subfolder stays out of his own folders (it is Ann's folder).
    const [row] = await bob.db.query<{ shared_id: string | null }>(
      'SELECT shared_id FROM folders WHERE id = ?',
      [ideas.id],
    )
    expect(row?.shared_id).toBe(id)
    // Ann's copy is her own folder: it goes to her other devices with her personal sync.
    const [annRow] = await ann.db.query<{ shared_id: string | null }>(
      'SELECT shared_id FROM folders WHERE id = ?',
      [ideas.id],
    )
    expect(annRow?.shared_id).toBeNull()

    // Bob deletes Hotels: its note goes up to Trip for everyone.
    const hotels = (await bob.repo.listFolders()).find((f) => f.name === 'Hotels')
    await bob.repo.deleteFolder(hotels?.id as string)
    await bob.shared.sync()
    await ann.shared.sync()
    await cat.shared.sync()
    for (const d of [ann, bob, cat]) {
      expect(await tree(d)).toEqual(['Trip', 'Trip/Ideas'])
      expect(await where(d)).toMatchObject({ 'Hotel Roma': 'Trip' })
    }
    expect(await inFolder(ann, trip.id)).toEqual(['Hotel Roma', 'Plan'])

    // A viewer cannot make subfolders there.
    const catTrip = (await cat.repo.listFolders()).find((f) => f.name === 'Trip')
    await expect(cat.repo.createFolder('Mine', catTrip?.id)).rejects.toBeInstanceOf(ReadOnlyError)
  })

  it('two people reorganizing at once both keep their changes', async () => {
    const { ann, bob, trip, id } = await setUp()
    const bobTrip = await bob.shared.acceptFolder(id)
    await ann.repo.createFolder('Food', trip.id)
    await bob.repo.createFolder('Museums', bobTrip)
    await ann.shared.sync()
    await bob.shared.sync() // Bob saves after Ann: merges hers and saves again
    await ann.shared.sync()
    for (const d of [ann, bob])
      expect(await tree(d)).toEqual(['Trip', 'Trip/Food', 'Trip/Hotels', 'Trip/Museums'])
  })

  it('blocks revoked-collaborator / folder-editor hijack on server and in checkKey', async () => {
    const annKeys = deriveKeys(newRecoverySecret())
    const bobKeys = deriveKeys(newRecoverySecret())
    server.users.set('ann', { email: 'ann@x.io', publicKey: publicKeyB64(annKeys) })
    server.users.set('bob', { email: 'bob@x.io', publicKey: publicKeyB64(bobKeys) })

    const makeDevice = async (userId: string, keys: ReturnType<typeof deriveKeys>) => {
      const db = await createMemoryDriver()
      await prepareDatabase(db)
      let seq = 0
      const repo = new NotesRepo(db, { newId: () => `${userId}-${++seq}` })
      return {
        db,
        repo,
        shared: new SharedNotes({
          db,
          repo,
          keys,
          remote: server.remoteFor(userId),
          projector,
          userId,
          now: clock,
        }),
      }
    }

    const ann = await makeDevice('ann', annKeys)
    const bob = await makeDevice('bob', bobKeys)

    // Ann shares a secret standalone note with Bob, then revokes him.
    const secret = await ann.repo.createNote({ content: 'Top secret standalone plan' })
    const secretSharedId = await ann.shared.share(secret.id)
    await ann.shared.invite(secretSharedId, 'bob@x.io', 'edit')
    await bob.shared.accept(secretSharedId)
    await ann.shared.removeMember(secretSharedId, 'bob')
    await bob.shared.sync()

    // Ann also shares a folder with Bob as an editor.
    const folder = await ann.repo.createFolder('Collab')
    const folderId = await ann.shared.shareFolder(folder.id)
    await ann.shared.inviteToFolder(folderId, 'bob@x.io', 'edit')
    const bobFolder = await bob.shared.acceptFolder(folderId)

    const bobFolderMembership = (await server.remoteFor('bob').folderMemberships()).find(
      (f) => f.folderId === folderId,
    )
    const folderKey = openSealedBox(bobKeys, bobFolderMembership?.wrappedKey as string)
    const attackerNoteKey = newNoteKey()
    const attackerFolderKey = sealKeyForFolder(folderKey, folderId, attackerNoteKey)

    // 1. Server-side defense: Bob cannot hijack Ann's standalone note (folder === null) into Collab.
    await expect(
      server.remoteFor('bob').shareInFolder(folderId, secret.id, attackerFolderKey),
    ).rejects.toThrow('not the owner')
    const untouched = server.notes.get(secretSharedId)
    expect(untouched?.folder).toBeNull()
    expect(untouched?.version).toBe(1)

    // Cross-folder hijack: Bob also cannot steal a note from another folder owned by Ann.
    const otherFolder = await ann.repo.createFolder('PrivateShared')
    const otherNote = await ann.repo.createNote({
      content: 'Another folder note',
      folderId: otherFolder.id,
    })
    await ann.shared.shareFolder(otherFolder.id)
    await expect(
      server.remoteFor('bob').shareInFolder(folderId, otherNote.id, attackerFolderKey),
    ).rejects.toThrow('not the owner')

    // Editor cannot restore Ann's tombstoned note in the shared folder, only their own.
    const annInFolder = await ann.repo.createNote({ content: 'Ann note', folderId: folder.id })
    await ann.shared.sync()
    const annInFolderShared = (await ann.repo.getNote(annInFolder.id))?.sharedId as string
    await server.remoteFor('bob').deleteFolderNote(annInFolderShared)
    await expect(
      server.remoteFor('bob').shareInFolder(folderId, annInFolder.id, attackerFolderKey),
    ).rejects.toThrow('not the owner')

    const bobOwnNote = await bob.repo.createNote({ content: 'Bob note', folderId: bobFolder })
    await bob.shared.sync()
    const bobOwnShared = (await bob.repo.getNote(bobOwnNote.id))?.sharedId as string
    await server.remoteFor('bob').deleteFolderNote(bobOwnShared)
    await expect(
      server.remoteFor('bob').shareInFolder(folderId, bobOwnNote.id, attackerFolderKey),
    ).resolves.toBe(bobOwnShared)

    // 2. Client-side defense in SharedNotes.checkKey(): even if a rogue server swaps the note
    // into a shared folder with an attacker key and resets state, Ann refuses the key swap.
    const origDoc = await ann.shared.doc(secretSharedId)
    const origKey = origDoc?.noteKey as string
    const serverRow = server.notes.get(secretSharedId)
    expect(serverRow).toBeDefined()
    if (serverRow) {
      serverRow.folder = folderId
      serverRow.folderKey = attackerFolderKey
      serverRow.members = new Map()
      serverRow.state = null
      serverRow.version = 0
    }

    const firstSync = await ann.shared.sync()
    expect(firstSync.unreadable).toContain(secretSharedId)
    expect((await ann.shared.doc(secretSharedId))?.noteKey).toBe(origKey)
    expect((await ann.shared.doc(secretSharedId))?.folderSharedId).toBeNull()
    expect(server.notes.get(secretSharedId)?.state).toBeNull()

    // Even if the attacker also writes a version=1 state under their key, a second sync STILL
    // refuses the folder+key swap because Ann's local folderSharedId was not overwritten.
    if (serverRow) {
      const dummy = new Y.Doc()
      dummy.getText('t').insert(0, 'bait')
      serverRow.state = sealSharedState(
        attackerNoteKey,
        secretSharedId,
        Y.encodeStateAsUpdate(dummy),
      )
      serverRow.version = 1
      dummy.destroy()
    }
    const secondSync = await ann.shared.sync()
    expect(secondSync.unreadable).toContain(secretSharedId)
    expect((await ann.shared.doc(secretSharedId))?.noteKey).toBe(origKey)
    expect((await ann.shared.doc(secretSharedId))?.folderSharedId).toBeNull()
    // Attacker cannot read Ann's secret from server state.
    const openedByAttacker = openSharedState(
      attackerNoteKey,
      secretSharedId,
      server.notes.get(secretSharedId)?.state as string,
    )
    expect(projector.toMarkdown(openedByAttacker)).not.toContain('Top secret')

    // 3. Same-folder remote state reset (version === 0 && !state) with swapped key is also refused.
    const another = await ann.repo.createNote({ content: 'Do not re-encrypt me' })
    const anotherSharedId = await ann.shared.share(another.id)
    const anotherOrigKey = (await ann.shared.doc(anotherSharedId))?.noteKey as string
    const anotherRow = server.notes.get(anotherSharedId)
    if (anotherRow) {
      const swappedKey = newNoteKey()
      anotherRow.members.set('ann', {
        role: 'owner',
        wrappedKey: sealToPublicKey(publicKeyB64(annKeys), swappedKey),
        accepted: true,
        invitedAt: clock(),
      })
      anotherRow.state = null
      anotherRow.version = 0
    }
    const resetSync = await ann.shared.sync()
    expect(resetSync.unreadable).toContain(anotherSharedId)
    expect((await ann.shared.doc(anotherSharedId))?.noteKey).toBe(anotherOrigKey)
    expect(server.notes.get(anotherSharedId)?.state).toBeNull()
  })

  it('scrubs protected values from Yjs comments when saving a protected fragment', async () => {
    const ann = await (await account('ann', 'ann@x.io')).device()
    const note = await ann.repo.createNote({ content: 'API key: sk-secret-12345 end' })
    const sharedId = await ann.shared.share(note.id)
    const doc = await ann.shared.doc(sharedId)
    const y = new Y.Doc()
    if (doc?.state) Y.applyUpdate(y, doc.state)
    addYCommentThread(y, {
      id: 't1',
      quote: 'sk-secret-12345',
      contextBefore: 'API key: ',
      contextAfter: ' end',
      status: 'open',
      createdAt: 1000,
      updatedAt: 1000,
      messages: [
        {
          id: 'm1',
          authorId: 'ann',
          authorEmail: 'ann@x.io',
          body: 'Rotate sk-secret-12345 soon',
          mentions: [],
          createdAt: 1000,
        },
      ],
    })
    const fragmentId = crypto.randomUUID()
    const reference = protectedReference({ audience: 'members', fragmentId })
    const nextMarkdown = `API key: ${reference} end`
    y.transact(() => {
      const t = y.getText('t')
      t.delete(0, t.length)
      t.insert(0, nextMarkdown)
    })
    await ann.shared.saveDoc(sharedId, Y.encodeStateAsUpdate(y), nextMarkdown, {
      taken: true,
      base: 'API key: sk-secret-12345 end',
      protect: { fragmentId, reference, values: ['sk-secret-12345'] },
    })
    y.destroy()

    const stored = await ann.shared.doc(sharedId)
    expect(stored?.state).not.toBeNull()
    const rawBytes = new TextDecoder().decode(stored?.state as Uint8Array)
    expect(rawBytes).not.toContain('sk-secret-12345')

    const reloaded = new Y.Doc()
    Y.applyUpdate(reloaded, stored?.state as Uint8Array)
    const threads = readYComments(reloaded)
    reloaded.destroy()
    expect(threads[0]?.quote).toBe('[protected fragment]')
    expect(threads[0]?.messages[0]?.body).toBe('Rotate [protected fragment] soon')
  })

  it('lists known collaborator emails across outgoing and incoming shares and fires invite notifications', async () => {
    const ann = await (await account('ann', 'ann@x.io')).device()
    const bob = await (await account('bob', 'bob@x.io')).device()
    const cara = await (await account('cara', 'cara@x.io')).device()

    // Ann invites Bob to a note.
    const note = await ann.repo.createNote({ content: '# Draft' })
    const sharedNoteId = await ann.shared.share(note.id)
    await ann.shared.invite(sharedNoteId, 'bob@x.io', 'edit')

    // Cara invites Ann to a folder.
    offset += 5_000
    const folder = await cara.repo.createFolder('Team')
    const sharedFolderId = await cara.shared.shareFolder(folder.id)
    await cara.shared.inviteToFolder(sharedFolderId, 'ann@x.io', 'edit')

    // Ann sees both Bob (outgoing note share) and Cara (incoming folder share), newest first, without herself.
    expect(await ann.shared.knownEmails()).toEqual(['cara@x.io', 'bob@x.io'])
    // Bob sees Ann from the incoming note share.
    expect(await bob.shared.knownEmails()).toEqual(['ann@x.io'])

    expect(server.inviteNotifications).toEqual([
      { kind: 'note', sharedId: sharedNoteId, fromUserId: 'ann', recipientUserId: 'bob' },
      { kind: 'folder', sharedId: sharedFolderId, fromUserId: 'cara', recipientUserId: 'ann' },
    ])
  })

  it('keeps newly created subfolder notes in their subfolder when teammates sync (no root bounce)', async () => {
    const { ann, bob, id } = await setUp()
    await bob.shared.acceptFolder(id)
    const annHotels = (await ann.repo.listFolders()).find((f) => f.name === 'Hotels')
    expect(annHotels).toBeDefined()

    // 1. Ann creates a new note in Hotels and syncs completely; Bob syncs after.
    await ann.repo.createNote({ content: '# Flights\nBook tickets', folderId: annHotels?.id })
    await ann.shared.sync()
    await bob.shared.sync()
    await ann.shared.sync()
    for (const d of [ann, bob]) {
      expect(await where(d)).toMatchObject({
        Plan: 'Trip',
        'Hotel Roma': 'Hotels',
        Flights: 'Hotels',
      })
    }

    // 2. Race window: Bob creates a note in Hotels, server gets the note BEFORE Bob saves layout,
    //    Ann syncs in between, then Bob finishes syncing layout. Note must still end up in Hotels.
    const bobHotels = (await bob.repo.listFolders()).find((f) => f.name === 'Hotels')
    const packing = await bob.repo.createNote({
      content: '# Packing\nPassport',
      folderId: bobHotels?.id,
    })
    // Simulate Bob calling shareInFolder before syncLayout reaches the server.
    const [bobFolderRow] = await bob.db.query<{ folder_key: string }>(
      'SELECT folder_key FROM shared_folders WHERE shared_id = ?',
      [id],
    )
    expect(bobFolderRow).toBeDefined()
    const rawKey = newNoteKey()
    await server
      .remoteFor('bob')
      .shareInFolder(
        id,
        packing.id,
        sealKeyForFolder(bobFolderRow?.folder_key as string, id, rawKey),
      )

    // Ann syncs while layout does NOT mention `packing` yet: she must not write `places[id] = null`.
    await ann.shared.sync()
    // Now Bob syncs his layout (placing `packing` in Hotels) and Ann syncs again.
    await bob.shared.sync()
    await ann.shared.sync()
    for (const d of [ann, bob]) {
      expect(await where(d)).toMatchObject({
        Packing: 'Hotels',
        Flights: 'Hotels',
        'Hotel Roma': 'Hotels',
      })
    }

    // 3. Explicit move from subfolder to root still propagates to everyone.
    const bobFlights = (await bob.repo.listNotes()).items.find((n) => n.title === 'Flights')
    const bobTrip = (await bob.repo.listFolders()).find((f) => f.name === 'Trip')
    await bob.repo.moveNote(bobFlights?.id as string, bobTrip?.id as string)
    await bob.shared.sync()
    await ann.shared.sync()
    for (const d of [ann, bob]) {
      expect(await where(d)).toMatchObject({ Flights: 'Trip', Packing: 'Hotels' })
    }
    // Stale note_folders row from Hotels was cleaned up on Ann so Flights no longer appears in Hotels.
    const annHotelsNotes = (
      await ann.repo.listNotes({ filter: { folderId: annHotels?.id } })
    ).items.map((n) => n.title)
    expect(annHotelsNotes).not.toContain('Flights')
  })

  it('owner deleting a subfolder keeps its notes shared in the parent folder', async () => {
    const { ann, bob, id } = await setUp()
    await bob.shared.acceptFolder(id)
    const annHotels = (await ann.repo.listFolders()).find((f) => f.name === 'Hotels')
    await ann.repo.deleteFolder(annHotels?.id as string)
    await ann.shared.sync()
    await bob.shared.sync()
    for (const d of [ann, bob]) {
      expect(await tree(d)).toEqual(['Trip'])
      expect(await where(d)).toMatchObject({ Plan: 'Trip', 'Hotel Roma': 'Trip' })
    }
  })

  it('syncs E2EE shared note revisions with author attribution across team members', async () => {
    const { ann, bob, cat, id } = await setUp()
    await bob.shared.acceptFolder(id)
    await cat.shared.acceptFolder(id)

    const annPlan = (await ann.repo.listNotes()).items.find((n) => n.title === 'Plan')
    const sharedId = annPlan?.sharedId as string
    expect(sharedId).toBeTruthy()

    // Ann edits and syncs after the edit bucket freezes; Bob edits later and syncs.
    await typeInEditor(ann, sharedId, (t) => t.insert(t.length, '\nAnn added agenda'))
    offset += 65_000
    await ann.shared.sync()
    await bob.shared.sync()

    offset += 180_000
    await typeInEditor(bob, sharedId, (t) => t.insert(t.length, '\nBob added budget'))
    offset += 65_000
    await bob.shared.sync()

    // Server stores only ciphertext (never plaintext).
    const remoteRevs = server.revisions.get(sharedId) ?? []
    expect(remoteRevs.length).toBeGreaterThanOrEqual(2)
    for (const r of remoteRevs) {
      expect(r.ciphertext).not.toContain('agenda')
      expect(r.ciphertext).not.toContain('budget')
    }

    // Viewer Cat fetches cloud revision history on demand and sees both authors' edits.
    await cat.shared.sync()
    const catDoc = await cat.shared.doc(sharedId)
    const count = await cat.shared.fetchRevisions(sharedId)
    expect(count).toBeGreaterThanOrEqual(2)
    const catHistory = await new NoteHistory(cat.db).list(catDoc?.noteId as string)
    expect(catHistory.some((r) => r.author === 'ann@x.io' && r.content.includes('agenda'))).toBe(
      true,
    )
    expect(catHistory.some((r) => r.author === 'bob@x.io' && r.content.includes('budget'))).toBe(
      true,
    )
  })

  it('does not duplicate call summary content when two devices race to share a folder note', async () => {
    const annAcc = await account('ann', 'ann@x.io')
    const ann1 = await annAcc.device()
    const ann2 = await annAcc.device()

    // Both devices share the same folder (`Work`) as owner.
    const now = clock()
    const work = await ann1.repo.createFolder('Work')
    await ann2.db.execute(
      `INSERT INTO folders (id, parent_id, name, sort, created_at, updated_at, dirty)
       VALUES (?, NULL, 'Work', 0, ?, ?, 0)`,
      [work.id, now, now],
    )
    await ann1.shared.shareFolder(work.id)
    await ann2.shared.sync()

    // Both devices hold the same unshared full call-summary note inside `Work` (e.g. synced before
    // promotion or moved into the shared folder) and sync concurrently.
    const callSummary =
      '# Call · 15 min\n\n## Summary\nAgreed on launch date.\n\n## Tasks\n- [ ] Ship release'
    for (const d of [ann1, ann2]) {
      await d.db.execute(
        `INSERT INTO notes (id, folder_id, type, title, content, search_text, created_at, updated_at, edited_at, dirty)
         VALUES ('call-note-1', ?, 'text', 'Call · 15 min', ?, ?, ?, ?, ?, 1)`,
        [work.id, callSummary, callSummary, now, now, now],
      )
    }

    await Promise.all([ann1.shared.sync(), ann2.shared.sync()])
    await ann1.shared.sync()
    await ann2.shared.sync()

    const n1 = await ann1.repo.getNote('call-note-1')
    const n2 = await ann2.repo.getNote('call-note-1')
    expect(n1?.sharedId).toBeTruthy()
    expect(n2?.sharedId).toBe(n1?.sharedId)
    expect(n1?.content).toBe(callSummary)
    expect(n2?.content).toBe(callSummary)
  })
})
