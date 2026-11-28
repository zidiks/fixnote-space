import { beforeEach, describe, expect, it } from 'vitest'
import { prepareDatabase } from '../db/migrate'
import { MIGRATIONS } from '../db/schema'
import type { SqlDriver } from '../platform'
import { createMemoryDriver } from '../testing/memory-driver'
import { NotesRepo } from './repo'
import { MARK_END, MARK_START } from './types'

let db: SqlDriver
let repo: NotesRepo
let clock: number
let seq: number

beforeEach(async () => {
  db = await createMemoryDriver()
  await prepareDatabase(db)
  clock = 1_000
  seq = 0
  repo = new NotesRepo(db, {
    now: () => clock++,
    newId: () => `id-${String(++seq).padStart(4, '0')}`,
  })
})

describe('migrations', () => {
  it('are applied once and recorded in user_version', async () => {
    const [row] = await db.query<{ user_version: number }>('PRAGMA user_version')
    expect(row?.user_version).toBe(MIGRATIONS.length)
    expect(await prepareDatabase(db)).toEqual({ from: MIGRATIONS.length, to: MIGRATIONS.length })
  })

  it('refuse a database from a newer app version', async () => {
    await db.execute(`PRAGMA user_version = ${MIGRATIONS.length + 1}`)
    await expect(prepareDatabase(db)).rejects.toThrow(/newer than this app/)
  })
})

describe('notes', () => {
  it('derives title, excerpt, tags and tasks', async () => {
    const note = await repo.createNote({
      content:
        '# Wednesday\n\n- [x] contrast #design\n- [ ] tests #dev/cli\n\nSpent the morning in CSS',
    })
    expect(note).toMatchObject({
      title: 'Wednesday',
      folderId: null,
      type: 'text',
      tasks: { done: 1, total: 2 },
    })
    expect(note.excerpt).toContain('Spent the morning in CSS')
  })

  it('updates content and title, and skips no-op saves', async () => {
    const note = await repo.createNote({ content: 'Draft #a' })
    const edited = await repo.updateContent(note.id, 'Final title\n#b')
    expect(edited.title).toBe('Final title')
    expect(edited.updatedAt).toBeGreaterThan(note.updatedAt)
    const same = await repo.updateContent(note.id, 'Final title\n#b')
    expect(same.updatedAt).toBe(edited.updatedAt)
  })

  it('merges an edit with a change that arrived since the edit started', async () => {
    const note = await repo.createNote({ content: 'Title\n\nfirst\n\nsecond' })
    // sync wrote a change from another device while the editor still showed the old text
    await db.execute('UPDATE notes SET content = ? WHERE id = ?', [
      'Title\n\nfirst\n\nsecond (remote)',
      note.id,
    ])
    const saved = await repo.updateContent(note.id, 'Title\n\nfirst (typed)\n\nsecond', {
      base: 'Title\n\nfirst\n\nsecond',
    })
    expect(saved.content).toBe('Title\n\nfirst (typed)\n\nsecond (remote)')
    expect((await repo.listNotes()).items).toHaveLength(1)
  })

  it('keeps the other version as a conflict copy when both changed the same line', async () => {
    const note = await repo.createNote({ content: 'meet on Monday' })
    await db.execute('UPDATE notes SET content = ? WHERE id = ?', ['meet on Friday', note.id])
    let copies = 0
    const saved = await repo.updateContent(note.id, 'meet on Tuesday', {
      base: 'meet on Monday',
      onConflictCopy: () => {
        copies++
      },
    })
    expect(copies).toBe(1)
    expect(saved.content).toBe('meet on Tuesday')
    const copy = (await repo.listNotes()).items.find((n) => n.id !== note.id)
    expect((await repo.getNote(copy?.id ?? ''))?.content).toMatch(
      /^Conflict copy .*\n\nmeet on Friday$/,
    )
  })

  it('soft-deletes and restores', async () => {
    const note = await repo.createNote({ content: 'gone #x' })
    await repo.deleteNote(note.id)
    expect(await repo.getNote(note.id)).toBeNull()
    expect((await repo.listNotes()).items).toHaveLength(0)
    expect(await repo.search('gone')).toEqual([])
    await repo.restoreNote(note.id)
    expect((await repo.getNote(note.id))?.title).toBe('gone #x')
  })

  it('keeps both complete versions when a transcript merge exceeds the work budget', async () => {
    const middle = 'Repeated transcript line.\n\n'.repeat(2000)
    const base = `start\n${middle}\nend`
    const local = `local\n${middle}\nlocal end`
    const remote = `remote\n${middle}\nremote end`
    const note = await repo.createNote({ content: base })
    await db.execute('UPDATE notes SET content = ? WHERE id = ?', [remote, note.id])
    expect((await repo.updateContent(note.id, local, { base })).content).toBe(local)
    const copy = (await repo.listNotes()).items.find((n) => n.id !== note.id)
    expect((await repo.getNote(copy?.id ?? ''))?.content.endsWith(remote)).toBe(true)
  })
})

describe('listNotes', () => {
  it('pages newest first without gaps or duplicates', async () => {
    for (let i = 0; i < 7; i++) await repo.createNote({ content: `note ${i}` })
    const seen: string[] = []
    let cursor = null
    do {
      const page = await repo.listNotes({ cursor, limit: 3 })
      seen.push(...page.items.map((n) => n.title))
      cursor = page.nextCursor
    } while (cursor)
    expect(seen).toEqual(['note 6', 'note 5', 'note 4', 'note 3', 'note 2', 'note 1', 'note 0'])
  })

  it('sorts by creation or title and pages each order without gaps', async () => {
    const make = async (content: string) => {
      const n = await repo.createNote({ content })
      clock += 1000
      return n
    }
    const pear = await make('pear')
    await make('Apple')
    await make('')
    await make('banana')
    await make('cherry')
    // An edit moves a note up in the default order, not in the others.
    await repo.updateContent(pear.id, 'pear pie')
    const all = async (sort: 'edited' | 'created' | 'title') => {
      const titles: string[] = []
      let cursor = null
      do {
        const page = await repo.listNotes({ sort, cursor, limit: 2 })
        titles.push(...page.items.map((n) => n.title))
        cursor = page.nextCursor
      } while (cursor)
      return titles
    }
    expect(await all('edited')).toEqual(['pear pie', 'cherry', 'banana', '', 'Apple'])
    expect(await all('created')).toEqual(['cherry', 'banana', '', 'Apple', 'pear pie'])
    expect(await all('title')).toEqual(['Apple', 'banana', 'cherry', 'pear pie', ''])
  })

  it('filters by inbox, folder, type and date', async () => {
    const folder = await repo.createFolder('Work')
    await repo.createNote({ content: 'inbox #work' })
    const t = clock
    await repo.createNote({ content: 'filed #work/fixnote', folderId: folder.id })
    await repo.getOrCreateDaily('2026-09-25', () => '# Daily')
    const titles = async (filter: object) =>
      (await repo.listNotes({ filter })).items.map((n) => n.title).sort()

    expect(await titles({ scope: 'inbox' })).toEqual(['Daily', 'inbox #work'])
    expect(await titles({ folderId: folder.id })).toEqual(['filed #work/fixnote'])
    expect(await titles({ type: 'daily' })).toEqual(['Daily'])
    expect(await titles({ updatedSince: t })).toEqual(['Daily', 'filed #work/fixnote'])
    expect(await repo.counts()).toEqual({ all: 3, inbox: 2, daily: 1, links: 0, skills: 0 })
    // A folder also lists the notes of its subfolders.
    const sub = await repo.createFolder('Sub', folder.id)
    await repo.createNote({ content: 'deeper', folderId: sub.id })
    expect(await titles({ folderId: folder.id })).toEqual(['deeper', 'filed #work/fixnote'])
    expect(await titles({ folderId: sub.id })).toEqual(['deeper'])
  })
})

describe('repeating tasks', () => {
  it('lands in the daily notes it is due on', async () => {
    const fri = await repo.getOrCreateDaily('2026-09-25', () => '# Fri\n\n- [ ] ')
    await repo.updateContent(
      fri.id,
      '# Fri\n\n- [ ] Позвонить маме 🔁 weekly:mon\n- [ ] Вода 🔁 daily',
    )
    const sat = await repo.getOrCreateDaily('2026-09-26', () => '# Sat\n\n- [ ] ')
    expect(sat.content).toBe('# Sat\n\n- [ ] Вода 🔁 daily')
    const mon = await repo.getOrCreateDaily('2026-09-28', () => '# Mon\n\n- [ ] ')
    // Order: as in the newest note (Saturday's water first), then the rest.
    expect(mon.content).toBe('# Mon\n\n- [ ] Вода 🔁 daily\n- [ ] Позвонить маме 🔁 weekly:mon')
    // Nothing new to add the second time.
    expect(await repo.addRecurringTasks(mon.id)).toBeNull()
  })

  it('carries a changed rule into the days that exist already', async () => {
    const fri = await repo.getOrCreateDaily('2026-09-25', () => '- [ ] Вода 🔁 daily')
    const sat = await repo.getOrCreateDaily('2026-09-26', () => '- [ ] ')
    const sun = await repo.getOrCreateDaily('2026-09-27', () => '- [x] Вода 🔁 daily')
    const mon = await repo.getOrCreateDaily('2026-09-28', () => '- [ ] ')
    expect(mon.content).toBe('- [ ] Вода 🔁 daily')
    const weekdays = { kind: 'weekdays' } as const
    await repo.updateContent(fri.id, '- [ ] Вода 🔁 weekdays')
    const changed = await repo.applyRecurrence('2026-09-25', 'Вода', weekdays)
    expect(changed.map((n) => n.id)).toEqual([sat.id, mon.id])
    expect((await repo.getNote(sat.id))?.content).toBe('')
    expect((await repo.getNote(sun.id))?.content).toBe('- [x] Вода 🔁 daily')
    expect((await repo.getNote(mon.id))?.content).toBe('- [ ] Вода 🔁 weekdays')
    await repo.applyRecurrence('2026-09-25', 'Вода', null)
    expect((await repo.getNote(mon.id))?.content).toBe('')
  })
})

describe('pinned notes', () => {
  it('pins without touching the edit time and filters by pin', async () => {
    const a = await repo.createNote({ content: 'a' })
    await repo.createNote({ content: 'b' })
    await repo.setPinned(a.id, true)
    const pinned = await repo.getNote(a.id)
    expect(pinned?.pinnedAt).not.toBeNull()
    expect(pinned?.updatedAt).toBe(a.updatedAt)
    const titles = async (filter: object) =>
      (await repo.listNotes({ filter })).items.map((n) => n.title)
    expect(await titles({ pinned: true })).toEqual(['a'])
    expect(await titles({ pinned: false })).toEqual(['b'])
    await repo.setPinned(a.id, false)
    expect((await repo.getNote(a.id))?.pinnedAt).toBeNull()
    expect(await titles({ pinned: true })).toEqual([])
  })
})

describe('search', () => {
  it('matches word prefixes across ru/es/en, ignoring case and accents', async () => {
    await repo.createNote({ content: 'Контраст в дизайн-системе\nПроверить токены' })
    await repo.createNote({ content: 'Canción de la mañana' })
    await repo.createNote({ content: 'Oklch colour space' })

    expect((await repo.search('контр')).map((h) => h.note.title)).toEqual([
      'Контраст в дизайн-системе',
    ])
    expect((await repo.search('cancion manana')).map((h) => h.note.title)).toEqual([
      'Canción de la mañana',
    ])
    expect(await repo.search('   "*  ')).toEqual([])
    const [hit] = await repo.search('токен')
    expect(hit?.snippet).toContain(`${MARK_START}токены${MARK_END}`)
  })

  it('ranks title matches above body matches', async () => {
    await repo.createNote({ content: 'Groceries\nremember the oklch talk' })
    await repo.createNote({ content: 'Oklch notes\nperceptual lightness' })
    expect((await repo.search('oklch'))[0]?.note.title).toBe('Oklch notes')
  })

  it('indexes plain text, so snippets carry no Markdown syntax', async () => {
    await repo.createNote({ content: '# Plan\n\n## Tasks\n\n- [x] **update** tokens' })
    const [hit] = await repo.search('tokens')
    expect(hit?.snippet).toBe(`Plan\nTasks\nupdate ${MARK_START}tokens${MARK_END}`)
    expect(await repo.search('x')).toEqual([])
  })

  it('treats FTS syntax in user input as plain words', async () => {
    await repo.createNote({ content: 'NEAR OR AND NOT' })
    expect(await repo.search('NEAR( OR "')).toHaveLength(1)
  })
})

describe('daily notes', () => {
  it('creates one note per date from the template', async () => {
    const [a, b] = await Promise.all([
      repo.getOrCreateDaily('2026-04-30', () => '# Wednesday, April 30'),
      repo.getOrCreateDaily('2026-04-30', () => '# Wednesday, April 30'),
    ])
    expect(a?.id).toBe(b?.id)
    expect(a).toMatchObject({ type: 'daily', dailyDate: '2026-04-30' })
  })
})

describe('folders', () => {
  it('reads navigation in one query, including an empty library and no remaining folders', async () => {
    expect(await repo.navigation()).toEqual({
      counts: { all: 0, inbox: 0, daily: 0, links: 0, skills: 0 },
      folders: [],
    })
    const folder = await repo.createFolder('Work')
    await repo.createNote({ content: '# Work note', folderId: folder.id })
    await repo.createNote({ content: '# Link\nhttps://example.com' })
    await repo.getOrCreateDaily('2026-04-30', () => '# Today')
    const deleted = await repo.createNote({ content: 'Deleted' })
    await repo.deleteNote(deleted.id)
    let queries = 0
    const counted = new NotesRepo({
      ...db,
      query: (...args) => {
        queries++
        return db.query(...args)
      },
    })
    const navigation = await counted.navigation()
    expect(queries).toBe(1)
    expect(navigation).toEqual({ counts: await repo.counts(), folders: await repo.listFolders() })
    await repo.deleteFolder(folder.id)
    expect(await repo.navigation()).toEqual({ counts: await repo.counts(), folders: [] })
  })

  it('keeps inherited access when reading navigation', async () => {
    const parent = await repo.createFolder('Shared')
    const child = await repo.createFolder('Inside', parent.id)
    await db.execute(
      `INSERT INTO shared_folders (folder_id, shared_id, role, owner_id, folder_key)
      VALUES (?, ?, ?, ?, ?)`,
      [parent.id, 'shared', 'view', 'owner', 'test-key'],
    )
    const navigation = await repo.navigation()
    expect(navigation.folders).toEqual(await repo.listFolders())
    expect(navigation.folders.find((f) => f.id === child.id)?.access).toBe('view')
  })

  it('lists with counts and renames', async () => {
    const f = await repo.createFolder('  Books ')
    await repo.createNote({ content: 'Story', folderId: f.id })
    await repo.renameFolder(f.id, 'Reading')
    expect(await repo.listFolders()).toEqual([
      {
        id: f.id,
        parentId: null,
        name: 'Reading',
        sort: 1,
        noteCount: 1,
        shared: null,
        access: null,
      },
    ])
  })

  it('moves notes of a deleted subtree back to the inbox', async () => {
    const parent = await repo.createFolder('Research')
    const child = await repo.createFolder('Cars', parent.id)
    const note = await repo.createNote({ content: 'engines', folderId: child.id })
    await repo.deleteFolder(parent.id)
    expect(await repo.listFolders()).toEqual([])
    expect((await repo.getNote(note.id))?.folderId).toBeNull()
  })

  it('moves a note between folders', async () => {
    const f = await repo.createFolder('Log')
    const note = await repo.createNote({ content: 'x' })
    await repo.moveNote(note.id, f.id)
    expect((await repo.getNote(note.id))?.folderId).toBe(f.id)
  })
})

describe('sync bookkeeping', () => {
  const state = async (table: 'notes' | 'folders', id: string) =>
    (
      await db.query<{ dirty: number; local_rev: number }>(
        `SELECT dirty, local_rev FROM ${table} WHERE id = ?`,
        [id],
      )
    )[0]

  it('marks every local change dirty and counts revisions', async () => {
    const note = await repo.createNote({ content: 'a' })
    expect(await state('notes', note.id)).toEqual({ dirty: 1, local_rev: 1 })
    await db.execute('UPDATE notes SET dirty = 0 WHERE id = ?', [note.id])

    await repo.updateContent(note.id, 'b')
    expect(await state('notes', note.id)).toEqual({ dirty: 1, local_rev: 2 })
    await repo.updateContent(note.id, 'b') // no-op
    const f = await repo.createFolder('F')
    await repo.moveNote(note.id, f.id)
    await repo.moveNote(note.id, f.id) // no-op
    await repo.deleteNote(note.id)
    await repo.restoreNote(note.id)
    expect(await state('notes', note.id)).toEqual({ dirty: 1, local_rev: 5 })
  })

  it('tracks folder renames and deletes, including moved notes', async () => {
    const f = await repo.createFolder('F')
    const n = await repo.createNote({ content: 'x', folderId: f.id })
    await db.execute('UPDATE folders SET dirty = 0')
    await db.execute('UPDATE notes SET dirty = 0')
    await repo.renameFolder(f.id, 'F') // no-op
    expect((await state('folders', f.id))?.dirty).toBe(0)
    await repo.renameFolder(f.id, 'G')
    await repo.deleteFolder(f.id)
    expect(await state('folders', f.id)).toEqual({ dirty: 1, local_rev: 3 })
    expect((await state('notes', n.id))?.dirty).toBe(1)
  })
})

describe('driver', () => {
  it('rolls back a failed transaction and keeps working', async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(
          "INSERT INTO folders (id, name, created_at, updated_at) VALUES ('f', 'x', 1, 1)",
        )
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    expect(await db.query("SELECT id FROM folders WHERE id = 'f'")).toEqual([])
    expect(await repo.listFolders()).toEqual([])
  })
})

describe('note time', () => {
  it('changes only when the text changes', async () => {
    let clock = 1000
    const r = new NotesRepo(db, { now: () => clock })
    const folder = await r.createFolder('Box')
    const note = await r.createNote({ content: 'Text' })
    expect(note.updatedAt).toBe(1000)
    clock = 2000
    await r.moveNote(note.id, folder.id)
    await r.setPinned(note.id, true)
    expect((await r.getNote(note.id))?.updatedAt).toBe(1000)
    clock = 3000
    await r.updateContent(note.id, 'Text!')
    expect((await r.getNote(note.id))?.updatedAt).toBe(3000)
    // Sorted by it too: a move does not bring a note to the top.
    clock = 3500
    const other = await r.createNote({ content: 'Other' })
    clock = 4000
    await r.moveNote(note.id, null)
    expect((await r.listNotes()).items.map((n) => n.id)).toEqual([other.id, note.id])
  })
})
