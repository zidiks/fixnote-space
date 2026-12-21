import { beforeAll, describe, expect, it } from 'vitest'
import { cryptoReady, deriveKeys, newRecoverySecret } from '../crypto'
import { prepareDatabase } from '../db/migrate'
import { forgetLocalNotes } from '../local-data'
import { SyncEngine } from '../sync/engine'
import type { RemoteFolder, RemoteNote, RemoteNoteRevision, SyncRemote } from '../sync/types'
import { createMemoryDriver } from '../testing/memory-driver'
import { NoteHistory } from './history'
import { NotesRepo } from './repo'

beforeAll(cryptoReady)

describe('NoteHistory', () => {
  it('records baseline, coalesces rapid edits, and keeps distinct checkpoints', async () => {
    const db = await createMemoryDriver()
    await prepareDatabase(db)
    let ts = 1_000_000
    const repo = new NotesRepo(db, { now: () => ts })
    const history = new NoteHistory(db)

    const note = await repo.createNote({ content: '# Draft\nInitial line' })
    expect(await history.list(note.id)).toEqual([])

    // First edit captures the baseline snapshot plus the new edit.
    ts += 10_000
    await repo.updateContent(note.id, '# Draft\nInitial line\nSecond line')
    let list = await history.list(note.id)
    expect(list).toHaveLength(2)
    expect(list[0]?.content).toBe('# Draft\nInitial line\nSecond line')
    expect(list[1]?.content).toBe('# Draft\nInitial line')

    // Another quick edit within 2 minutes coalesces into the latest edit snapshot.
    ts += 30_000
    await repo.updateContent(note.id, '# Draft\nInitial line\nSecond line\nThird')
    list = await history.list(note.id)
    expect(list).toHaveLength(2)
    expect(list[0]?.content).toBe('# Draft\nInitial line\nSecond line\nThird')

    // After 2+ minutes, a new edit starts a fresh checkpoint.
    ts += 180_000
    await repo.updateContent(note.id, '# Draft\nLater edit')
    list = await history.list(note.id)
    expect(list).toHaveLength(3)
    expect(list[0]?.content).toBe('# Draft\nLater edit')

    // Collab / restore / AI edits always start their own distinct checkpoint.
    ts += 5_000
    await repo.updateContent(note.id, '# Draft\nFrom teammate', { fromSharing: true })
    ts += 5_000
    await repo.updateContent(note.id, '# Draft\nInitial line', { historySource: 'restore' })
    list = await history.list(note.id)
    expect(list).toHaveLength(5)
    expect(list[0]?.source).toBe('restore')
    expect(list[1]?.source).toBe('collab')

    // forgetLocalNotes removes all revisions.
    await forgetLocalNotes(db, {
      put: async () => undefined,
      get: async () => null,
      delete: async () => undefined,
    })
    expect(await history.list(note.id)).toEqual([])
  })

  it('syncs E2EE personal note revisions across devices on demand', async () => {
    const keys = deriveKeys(newRecoverySecret())
    let seq = 0
    const notes = new Map<string, RemoteNote>()
    const folders = new Map<string, RemoteFolder>()
    const revisions = new Map<string, RemoteNoteRevision[]>()

    const remote: SyncRemote = {
      pullFolders: async (after, limit) =>
        [...folders.values()]
          .filter((f) => f.seq > after)
          .sort((a, b) => a.seq - b.seq)
          .slice(0, limit),
      pullNotes: async (after, limit) =>
        [...notes.values()]
          .filter((n) => n.seq > after)
          .sort((a, b) => a.seq - b.seq)
          .slice(0, limit),
      pushFolder: async (row, base) => {
        const cur = folders.get(row.id)
        if (cur && cur.version !== base) return { ok: false, current: cur }
        const next = { ...row, version: base + 1, seq: ++seq }
        folders.set(row.id, next)
        return { ok: true, version: next.version, seq: next.seq }
      },
      pushNote: async (row, base) => {
        const cur = notes.get(row.id)
        if (cur && cur.version !== base) return { ok: false, current: cur }
        const next = { ...row, version: base + 1, seq: ++seq }
        notes.set(row.id, next)
        return { ok: true, version: next.version, seq: next.seq }
      },
      pushRevision: async (row) => {
        const list = revisions.get(row.noteId) ?? []
        const idx = list.findIndex((r) => r.id === row.id)
        if (idx >= 0) list[idx] = row
        else list.push(row)
        list.sort((a, b) => b.createdAt - a.createdAt)
        revisions.set(row.noteId, list.slice(0, 50))
      },
      pullRevisions: async (noteId, limit = 50) => (revisions.get(noteId) ?? []).slice(0, limit),
    }

    const dbA = await createMemoryDriver()
    const dbB = await createMemoryDriver()
    await prepareDatabase(dbA)
    await prepareDatabase(dbB)
    let ts = 2_000_000
    const repoA = new NotesRepo(dbA, { now: () => ts })
    const engineA = new SyncEngine(dbA, remote, keys, { now: () => ts })
    const engineB = new SyncEngine(dbB, remote, keys, { now: () => ts })

    const note = await repoA.createNote({ content: '# Secret Plan\nVersion one' })
    ts += 10_000
    await repoA.updateContent(note.id, '# Secret Plan\nVersion two')
    ts += 180_000
    await repoA.updateContent(note.id, '# Secret Plan\nVersion three')
    // Advance past the freeze-before-push idle window so the final edit bucket closes before sync.
    ts += 65_000
    await engineA.sync()

    // Server stores ciphertext only (never plaintext).
    const storedRemote = revisions.get(note.id) ?? []
    expect(storedRemote).toHaveLength(3)
    for (const r of storedRemote) {
      expect(r.ciphertext).not.toContain('Secret Plan')
      expect(r.ciphertext).not.toContain('Version')
    }

    // Fresh Device B pulls the note, then fetches revision history on demand.
    await engineB.sync()
    expect(await new NoteHistory(dbB).list(note.id)).toEqual([])
    const fetched = await engineB.fetchRevisions(note.id)
    expect(fetched).toBe(3)
    const listB = await new NoteHistory(dbB).list(note.id)
    expect(listB.map((r) => r.content)).toEqual([
      '# Secret Plan\nVersion three',
      '# Secret Plan\nVersion two',
      '# Secret Plan\nVersion one',
    ])
  })
})
