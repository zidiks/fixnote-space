import { describe, expect, it } from 'vitest'
import { prepareDatabase } from '../db/migrate'
import { forgetLocalNotes } from '../local-data'
import { createMemoryDriver } from '../testing/memory-driver'
import { NoteHistory } from './history'
import { NotesRepo } from './repo'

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
})
