import { beforeEach, describe, expect, it } from 'vitest'
import { prepareDatabase } from '../db/migrate'
import { NotesRepo } from '../notes/repo'
import type { SqlDriver } from '../platform'
import { FakeEmbedder } from '../testing/fake-embedder'
import { createMemoryDriver } from '../testing/memory-driver'
import { chunkNote, contentHash } from './chunk'
import { Indexer } from './indexer'
import { keywordQuery, retrieve, similarNotes } from './retrieve'

let db: SqlDriver
let repo: NotesRepo
let embedder: FakeEmbedder
let indexer: Indexer
let clock: number

beforeEach(async () => {
  db = await createMemoryDriver()
  await prepareDatabase(db)
  clock = 1_000_000
  repo = new NotesRepo(db, { now: () => clock++ })
  embedder = new FakeEmbedder()
  indexer = new Indexer(db, embedder)
  await indexer.prepare()
})

describe('chunkNote', () => {
  it('packs short blocks and splits long ones, as plain text', () => {
    const md = `# Plan\n\n- [ ] **one**\n\n${'Long sentence here. '.repeat(120)}`
    const chunks = chunkNote(md)
    // Tasks keep whether they are done, so the assistant can tell.
    expect(chunks[0]?.text.startsWith('Plan\n[ ] one')).toBe(true)
    expect(chunkNote('- [x] Buy milk\n- [ ] Call mom')[0]?.text).toBe('[x] Buy milk\n[ ] Call mom')
    expect(chunks.every((c) => c.text.length <= 1200)).toBe(true)
    expect(chunks.map((c) => c.ord)).toEqual(chunks.map((_, i) => i))
    expect(chunkNote('')).toEqual([])
  })

  it('hashes content stably', () => {
    expect(contentHash('abc')).toBe(contentHash('abc'))
    expect(contentHash('abc')).not.toBe(contentHash('abd'))
  })
})

describe('Indexer', () => {
  it('embeds stale notes once and again only after a content change', async () => {
    const n = await repo.createNote({ content: 'CSS tokens\n\nuse oklch' })
    expect(await indexer.pendingCount()).toBe(1)
    expect(await indexer.indexSome()).toBe(0)
    expect(embedder.calls).toBe(1)
    expect((await indexer.all()).get(n.id)?.length).toBe(1)

    const f = await repo.createFolder('F')
    await repo.moveNote(n.id, f.id) // metadata only: no new embedding
    await indexer.indexSome()
    expect(embedder.calls).toBe(1)

    await repo.updateContent(n.id, 'CSS tokens\n\nuse oklch everywhere')
    await indexer.indexSome()
    expect(embedder.calls).toBe(2)
  })

  it('reindexes everything when the model changes', async () => {
    await repo.createNote({ content: 'borsch recipe' })
    await indexer.indexSome()
    const next = new Indexer(db, new FakeEmbedder('fake-v2'))
    await next.prepare()
    expect(await next.pendingCount()).toBe(1)
  })

  it('keeps slim vectors in cache, loads texts on demand, excludes deleted notes, and cleans up chunks on delete', async () => {
    const live = await repo.createNote({ content: 'Design system\n\nupdated oklch palette' })
    const doomed = await repo.createNote({ content: 'Old draft to remove' })
    await indexer.indexSome()

    const cached = await indexer.all()
    expect(cached.has(live.id)).toBe(true)
    expect(cached.has(doomed.id)).toBe(true)
    // Slim cache entries omit text strings to save RAM.
    const liveEntry = cached.get(live.id)?.[0]
    expect(liveEntry).toBeDefined()
    expect('text' in (liveEntry as object)).toBe(false)

    // loadTexts fetches exact passage texts on demand.
    const texts = await indexer.loadTexts([{ noteId: live.id, ord: 0 }])
    expect(texts.get(`${live.id}:0`)).toContain('Design system')

    // Soft-deleting removes orphaned chunks from SQLite and allows re-indexing after restore.
    await repo.deleteNote(doomed.id)
    const remainingChunks = await db.query<{ note_id: string }>(
      'SELECT note_id FROM chunks WHERE note_id = ?',
      [doomed.id],
    )
    expect(remainingChunks).toEqual([])

    // Even if a soft-deleted note somehow still had rows in chunks, Indexer.all() excludes it.
    await db.execute(
      'INSERT INTO chunks (note_id, ord, text, model, embedding) VALUES (?, 0, ?, ?, ?)',
      [doomed.id, 'stale', embedder.modelId, new Uint8Array(4)],
    )
    indexer.clearCache()
    const reloaded = await indexer.all()
    expect(reloaded.has(live.id)).toBe(true)
    expect(reloaded.has(doomed.id)).toBe(false)

    // Restoring a deleted note marks it pending so it gets re-indexed cleanly.
    await repo.restoreNote(doomed.id)
    expect(await indexer.pendingCount()).toBe(1)
    await indexer.indexSome()
    expect(await indexer.pendingCount()).toBe(0)
    expect((await indexer.all()).has(doomed.id)).toBe(true)
  })
})

describe('keywordQuery', () => {
  it('ORs content words, drops stopwords, stems long words', () => {
    expect(keywordQuery('что я писал про CSS в заметках')).toBe(
      '"писал"* OR "pisal"* OR "css"* OR "ксс"* OR "заметк"* OR "zametk"*',
    )
    expect(keywordQuery('и в на')).toBeNull()
  })

  it('stems common Russian, Spanish and English endings to a shared prefix', async () => {
    const { stem } = await import('./retrieve')
    expect(['токенами', 'токены', 'токен'].map(stem)).toEqual(['токен', 'токен', 'токен'])
    expect(['заметках', 'заметки', 'заметка'].map(stem)).toEqual(['заметк', 'заметк', 'заметк'])
    expect(stem('сделать')).toBe('сдела')
    expect(['canciones', 'notes', 'budget'].map(stem)).toEqual(['canc', 'note', 'budget'])
  })

  it('finds a word written in the other script', async () => {
    await repo.createNote({ content: 'Бот в Telegram для заметок' })
    expect((await retrieve(db, null, 'что с телеграмом?', { kind: 'all' })).length).toBe(1)
    expect((await repo.search('телеграм')).length).toBe(1)
  })

  it('uses extra keywords from query expansion for recall', async () => {
    await repo.createNote({ content: 'Giveaway в канале\n\nПриз — наушники' })
    expect(await retrieve(db, null, 'какие были розыгрыши?', { kind: 'all' })).toEqual([])
    const hits = await retrieve(
      db,
      null,
      'какие были розыгрыши?',
      { kind: 'all' },
      {
        extraKeywords: ['giveaway', 'raffle'],
      },
    )
    expect(hits.map((h) => h.title)).toEqual(['Giveaway в канале'])
  })

  it('finds an inflected word in a note', async () => {
    await repo.createNote({ content: 'Дизайн-система\n\nОбновить токены oklch' })
    const hits = await retrieve(db, null, 'что нужно сделать с токенами?', { kind: 'all' })
    expect(hits.map((h) => h.title)).toEqual(['Дизайн-система'])
  })
})

describe('retrieve', () => {
  it('finds by keyword without any embeddings, across word forms', async () => {
    await repo.createNote({ content: 'Список заметки про отпуск' })
    await repo.createNote({ content: 'Other topic' })
    const hits = await retrieve(db, null, 'где мои заметках об отпуске', { kind: 'all' })
    expect(hits.map((h) => h.title)).toEqual(['Список заметки про отпуск'])
    expect(hits[0]?.via).toEqual({ keyword: true, semantic: false })
  })

  it('finds by meaning when no word matches', async () => {
    await repo.createNote({ content: 'Design system\n\nupdated the oklch palette' })
    await repo.createNote({ content: 'Бюджет на месяц' })
    await indexer.indexSome()
    const hits = await retrieve(db, indexer, 'какие стили я поменял', { kind: 'all' })
    expect(hits[0]?.title).toBe('Design system')
    expect(hits[0]?.via.semantic).toBe(true)
  })

  it('lists notes similar in meaning, one per note, skipping excluded and deleted ones', async () => {
    const a = await repo.createNote({ content: 'Design system\n\nupdated the oklch palette' })
    const b = await repo.createNote({ content: 'CSS cleanup\n\nstyles' })
    const c = await repo.createNote({ content: 'Стили для блога' })
    await repo.createNote({ content: 'Бюджет на месяц' })
    await indexer.indexSome()
    await repo.deleteNote(c.id)
    const hits = await similarNotes(db, indexer, 'оформление', { exclude: new Set([b.id]) })
    expect(hits.map((h) => h.noteId)).toEqual([a.id])
  })

  it('ranks passages found both ways first and respects folder scope', async () => {
    const work = await repo.createFolder('Work')
    const sub = await repo.createFolder('UI', work.id)
    await repo.createNote({ content: 'CSS colors cleanup', folderId: sub.id })
    await repo.createNote({ content: 'Palette oklch notes', folderId: work.id })
    await repo.createNote({ content: 'CSS at home', folderId: null })
    await indexer.indexSome()
    const all = await retrieve(db, indexer, 'css colors', { kind: 'all' })
    expect(all[0]?.title).toBe('CSS colors cleanup')
    expect(all[0]?.via).toEqual({ keyword: true, semantic: true })
    const scoped = await retrieve(db, indexer, 'css colors', {
      kind: 'folder',
      id: work.id,
      name: 'Work',
    })
    expect(scoped.map((h) => h.title).sort()).toEqual(['CSS colors cleanup', 'Palette oklch notes'])
  })

  it('uses the whole note in note scope and skips deleted notes', async () => {
    const n = await repo.createNote({ content: `Intro\n\n${'x'.repeat(900)}\n\nOutro` })
    const hits = await retrieve(db, indexer, 'anything', { kind: 'note', id: n.id, title: n.title })
    expect(hits.length).toBe(2)
    await repo.deleteNote(n.id)
    expect(await retrieve(db, indexer, 'intro', { kind: 'all' })).toEqual([])
  })

  it('gives the open note whole when it fits, else its start marked as partial', async () => {
    const content = `Intro\n\n${'x'.repeat(900)}\n\nOutro`
    const n = await repo.createNote({ content })
    const scope = { kind: 'note' as const, id: n.id, title: n.title }
    const whole = await retrieve(db, null, 'anything', scope, { wholeNoteChars: 20_000 })
    expect(whole.map((h) => h.text)).toEqual([content])
    expect(whole[0]?.partial).toBeUndefined()
    const start = await retrieve(db, null, 'anything', scope, { wholeNoteChars: 600 })
    expect(start.length).toBeGreaterThan(0)
    expect(start.map((h) => h.text).join('')).not.toContain('Outro')
    expect(start.every((h) => h.partial)).toBe(true)
  })

  it('falls back to keywords when the embedder fails', async () => {
    await repo.createNote({ content: 'Flight to Madrid' })
    embedder.fail = true
    const hits = await retrieve(db, indexer, 'flight madrid', { kind: 'all' })
    expect(hits.map((h) => h.title)).toEqual(['Flight to Madrid'])
  })

  it('keeps exact identifiers at rank #1, excludes Agent Skills, and expands parent sections', async () => {
    const long = await repo.createNote({
      content: [
        '# Architecture Plan',
        '',
        '## Phase 1: Overview',
        'General overview of local-first architecture.',
        '',
        '## Phase 9: Billing Decision',
        'Initial Q1 draft tested Stripe webhooks.',
        'UPD FINAL DECISION: switched to Paddle Merchant of Record with code PAD-MOR-2026.',
      ].join('\n'),
    })
    // Agent Skill mentioning the exact same code must never leak into retrieve().
    await repo.createNote({
      content: [
        '---',
        'fixnote: skill',
        'name: Billing Skill',
        'slug: billing-skill',
        'description: Internal billing checklist',
        '---',
        'Always verify PAD-MOR-2026 before release.',
      ].join('\n'),
    })
    await indexer.indexSome()

    const hits = await retrieve(db, indexer, 'PAD-MOR-2026', { kind: 'all' })
    expect(hits.length).toBe(1)
    expect(hits[0]?.noteId).toBe(long.id)
    expect(hits[0]?.text).toContain('Paddle Merchant of Record')
    expect(hits[0]?.text).toContain('Initial Q1 draft')
  })

  it('never serves stale chunk text after a note is edited before re-indexing', async () => {
    const n = await repo.createNote({ content: '# Auth Spec\n\nCSS palette uses old blue.' })
    await indexer.indexSome()
    await repo.updateContent(n.id, '# Auth Spec\n\nCSS palette switched to emerald green.')
    // Intentionally do NOT call indexer.indexSome() yet.
    const hits = await retrieve(db, indexer, 'какие стили', { kind: 'all' })
    expect(hits[0]?.text).toContain('emerald green')
    expect(hits[0]?.text).not.toContain('old blue')
  })

  it('calibrates dual-gate semantic stats globally so small project folders keep full recall and zero noise', async () => {
    const unitVec = (cos: number) => new Float32Array([cos, Math.sqrt(Math.max(0, 1 - cos * cos))])
    const scopedEmbedder = {
      modelId: 'calibrated-test-v1',
      dimensions: 2,
      async ready() {},
      async embed(texts: readonly string[], kind: 'query' | 'passage') {
        return texts.map((t) => {
          if (kind === 'query') {
            return t.includes('absent topic') ? unitVec(0.2) : new Float32Array([1, 0])
          }
          if (t.includes('OUTSIDE_PEAK')) return unitVec(0.96)
          if (t.includes('FOLDER_MATCH')) return unitVec(0.865)
          return unitVec(0.77)
        })
      },
    }
    const calIndexer = new Indexer(db, scopedEmbedder)
    await calIndexer.prepare()

    const project = await repo.createFolder('FixNote')
    const other = await repo.createFolder('Other')

    // 3 semantically matching notes + 22 unrelated notes inside a 25-note project folder.
    const expectedIds: string[] = []
    for (let i = 0; i < 3; i++) {
      const n = await repo.createNote({
        content: `# Architecture Note ${i + 1}\n\nFOLDER_MATCH details for module ${i + 1}.`,
        folderId: project.id,
      })
      expectedIds.push(n.id)
    }
    for (let i = 0; i < 22; i++) {
      await repo.createNote({
        content: `# Misc Project Log ${i + 1}\n\nRoutine status entry ${i + 1}.`,
        folderId: project.id,
      })
    }
    // 1 super-strong match outside the folder + 80 background notes outside.
    await repo.createNote({
      content: '# External Spec\n\nOUTSIDE_PEAK strongest global hit.',
      folderId: other.id,
    })
    for (let i = 0; i < 80; i++) {
      await repo.createNote({
        content: `# Background Vault Note ${i + 1}\n\nGeneral archive text ${i + 1}.`,
        folderId: other.id,
      })
    }

    while ((await calIndexer.pendingCount()) > 0) {
      await calIndexer.indexSome(32)
    }

    const folderScope = { kind: 'folder' as const, id: project.id, name: 'FixNote' }
    // Zero keyword overlap with FOLDER_MATCH notes; all 3 must pass the semantic gate even though
    // the folder has 25 notes (>= MIN_CORPUS_FOR_GATE) and an external note has higher cosine (0.96).
    const hits = await retrieve(db, calIndexer, 'semantic architecture query', folderScope, {
      limit: 8,
    })
    expect(hits.map((h) => h.noteId).sort()).toEqual(expectedIds.sort())
    expect(hits.every((h) => h.via.semantic)).toBe(true)

    // Negative query in the same folder must still return zero noise.
    const negHits = await retrieve(db, calIndexer, 'absent topic nothing here', folderScope, {
      limit: 8,
    })
    expect(negHits).toEqual([])
  })
})

describe('ChatRepo', () => {
  it('stores the thread with scopes, citations and status', async () => {
    const { ChatRepo } = await import('./chat')
    let t = 1
    const chat = new ChatRepo(db, () => t++)
    await chat.add({ kind: 'user', content: 'q1', scope: { kind: 'all' } })
    await chat.add({
      kind: 'divider',
      content: '',
      scope: { kind: 'folder', id: 'f', name: 'Work' },
    })
    const a = await chat.add({
      kind: 'assistant',
      content: '',
      scope: { kind: 'all' },
      status: 'streaming',
    })
    await chat.finish(a.id, {
      content: 'answer [1]',
      status: 'done',
      citations: [{ n: 1, noteId: 'n', title: 'T', quote: 'q' }],
      confidence: 'high',
    })
    const all = await chat.recent()
    expect(all.map((m) => m.kind)).toEqual(['user', 'divider', 'assistant'])
    expect(all[1]?.scope).toEqual({ kind: 'folder', id: 'f', name: 'Work' })
    expect(all[2]).toMatchObject({ content: 'answer [1]', status: 'done', confidence: 'high' })
    expect(all[2]?.citations[0]?.noteId).toBe('n')
    expect((await chat.recent(1)).map((m) => m.kind)).toEqual(['assistant'])
    await chat.clear()
    expect(await chat.recent()).toEqual([])
  })
})
