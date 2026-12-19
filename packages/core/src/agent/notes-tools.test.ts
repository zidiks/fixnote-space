import { beforeEach, describe, expect, it } from 'vitest'
import { AuditLog } from '../ai/audit'
import { Indexer } from '../ai/indexer'
import { ImageTexts } from '../attachments/image-text'
import { prepareDatabase } from '../db/migrate'
import { NotesRepo } from '../notes/repo'
import type { SqlDriver } from '../platform'
import { FakeEmbedder } from '../testing/fake-embedder'
import { createMemoryDriver } from '../testing/memory-driver'
import { NoteTools, OPEN_GATE } from './notes-tools'
import { changesNotes, NOTE_TOOL_SPECS, runNoteTool } from './specs'

let db: SqlDriver
let repo: NotesRepo
let audit: AuditLog
let tools: NoteTools

beforeEach(async () => {
  db = await createMemoryDriver()
  await prepareDatabase(db)
  repo = new NotesRepo(db)
  audit = new AuditLog(db, repo)
  tools = new NoteTools(db, repo, audit, {
    gate: OPEN_GATE,
    provider: () => 'Test model',
    kinds: 'chat',
  })
})

describe('NoteTools for the assistant', () => {
  it('searches with the extra words the chat adds (translations, synonyms)', async () => {
    await repo.createNote({ content: 'Giveaway в канале\n\nПриз — наушники' })
    expect(await tools.search('розыгрыши')).toMatch(/^No notes match/)
    const chat = new NoteTools(db, repo, audit, {
      gate: OPEN_GATE,
      provider: () => 'Test model',
      kinds: 'chat',
      expand: async () => ['giveaway'],
      semantic: () => null,
    })
    expect(await chat.search('розыгрыши')).toContain('Giveaway в канале')
  })

  it('mentions get_attachment only to clients that have it', async () => {
    const n = await repo.createNote({ content: '# Photo\n\n![](attachment:abc)' })
    expect(await tools.get(n.id)).not.toContain('get_attachment')
    const mcp = new NoteTools(db, repo, audit, {
      gate: OPEN_GATE,
      provider: () => 'Claude (MCP)',
      kinds: 'mcp',
      attachmentTool: true,
    })
    expect(await mcp.get(n.id)).toContain('get_attachment')
  })

  it('edits one exact passage and logs it for undo', async () => {
    const n = await repo.createNote({ content: '# Shopping\n\n- milk\n- bread' })
    expect(await tools.edit(n.id, '- bread', '- bread\n- eggs')).toBe('Edited "Shopping".')
    expect((await repo.getNote(n.id))?.content).toBe('# Shopping\n\n- milk\n- bread\n- eggs')
    const [action] = await audit.list(5)
    expect(action?.kind).toBe('chat.update')
    expect(action?.provider).toBe('Test model')
    expect(await audit.undo(action?.id ?? '')).toEqual({ ok: true })
    expect((await repo.getNote(n.id))?.content).toBe('# Shopping\n\n- milk\n- bread')
  })

  it('refuses an edit it cannot place', async () => {
    const n = await repo.createNote({ content: '# Tasks\n\n- call\n- call' })
    await expect(tools.edit(n.id, '- write', '- read')).rejects.toThrow('was not found')
    await expect(tools.edit(n.id, '- call', '- ring')).rejects.toThrow('more than once')
    await expect(tools.edit(n.id, '# Tasks\n\n- call\n- call', '')).rejects.toThrow('empty')
  })

  it('runs tools by name with the arguments a model sends', async () => {
    const saved = await runNoteTool(tools, 'create_note', { content: '# Idea\n\nA bot' })
    expect(saved).toMatch(/^Saved "Idea" \(id: /)
    expect(await runNoteTool(tools, 'search_notes', { query: 'bot', limit: 99 })).toContain('Idea')
    await expect(runNoteTool(tools, 'get_note', {})).rejects.toThrow('`id` is required')
    await expect(runNoteTool(tools, 'format_disk', {})).rejects.toThrow('no tool named')
    expect((await audit.list(5))[0]?.kind).toBe('chat.create')
  })

  it('knows which tools change notes', () => {
    expect(changesNotes('search_notes', {})).toBe(false)
    expect(changesNotes('daily_note', {})).toBe(false)
    expect(changesNotes('daily_note', { append: 'x' })).toBe(true)
    expect(changesNotes('delete_note', { id: 'x' })).toBe(true)
    expect(changesNotes('unknown', {})).toBe(false)
    for (const spec of NOTE_TOOL_SPECS) {
      for (const key of spec.parameters.required ?? []) {
        expect(spec.parameters.properties[key]).toBeDefined()
      }
    }
  })
})

describe('NoteTools and images', () => {
  it('shows the text read from an image with the note', async () => {
    await db.execute(
      "INSERT INTO attachments (id, mime, size, created_at) VALUES ('rcpt', 'image/jpeg', 50000, 1)",
    )
    const n = await repo.createNote({ content: '# Lunch\n\n![](attachment:rcpt)' })
    await new ImageTexts(db).set('rcpt', 'Cafe Leto\nTotal 570')
    expect(await tools.get(n.id)).toContain('text in it: Cafe Leto / Total 570')
  })

  it('does not leak out-of-scope ancestor or containing folder names in paths', async () => {
    const privateParent = await repo.createFolder('SecretParent')
    const sharedChild = await repo.createFolder('SharedWork', privateParent.id)
    const deepChild = await repo.createFolder('Roadmap', sharedChild.id)
    const inDeep = await repo.createNote({ content: '# Q4\n\nlaunch plan', folderId: deepChild.id })
    const singleShared = await repo.createNote({
      content: '# Single\n\nlaunch checklist',
      folderId: privateParent.id,
    })

    const scoped = new NoteTools(db, repo, audit, {
      gate: {
        need: async () => {},
        scope: async () => ({
          kind: 'some',
          folders: [sharedChild.id],
          notes: [singleShared.id],
        }),
        dailyHidden: 'hidden',
      },
      provider: () => 'MCP',
      kinds: 'mcp',
    })

    const folders = await scoped.folders()
    expect(folders).toContain('SharedWork')
    expect(folders).toContain('SharedWork / Roadmap')
    expect(folders).not.toContain('SecretParent')

    const deepNote = await scoped.get(inDeep.id)
    expect(deepNote).toContain('folder: SharedWork / Roadmap')
    expect(deepNote).not.toContain('SecretParent')

    const singleNote = await scoped.get(singleShared.id)
    expect(singleNote).toContain('folder: (no folder)')
    expect(singleNote).not.toContain('SecretParent')

    const found = await scoped.search('launch')
    expect(found).toContain('in SharedWork / Roadmap')
    expect(found).toContain('in (no folder)')
    expect(found).not.toContain('SecretParent')

    const recent = await scoped.recent(10)
    expect(recent).toContain('in SharedWork / Roadmap')
    expect(recent).toContain('in (no folder)')
    expect(recent).not.toContain('SecretParent')

    // Scoped path resolution matches the redacted path without the hidden ancestor.
    expect(await scoped.recent(10, 'SharedWork / Roadmap')).toContain('Q4')
  })

  it('supports selective get_note modes, section extraction, and large <details> collapsing', async () => {
    const transcript = 'Speaker: hello world.\n'.repeat(200)
    const n = await repo.createNote({
      content: [
        '# Weekly Sync',
        '',
        '## Decisions',
        '- Keep local MCP free.',
        '- [ ] Ship benchmark dashboard',
        '- [x] Tag checkpoint',
        '',
        '<details>',
        '<summary>Transcript</summary>',
        '',
        transcript,
        '</details>',
      ].join('\n'),
    })

    const full = await tools.get(n.id)
    expect(full).toContain('Keep local MCP free.')
    expect(full).toContain('[Collapsed section "Transcript"')
    expect(full).not.toContain(transcript)

    const raw = await tools.get(n.id, { mode: 'raw' })
    expect(raw).toContain(transcript.trim())

    const sec = await tools.get(n.id, { section: 'Transcript' })
    expect(sec).toContain('## Transcript')
    expect(sec).toContain('Speaker: hello world.')

    const outline = await tools.get(n.id, { mode: 'outline' })
    expect(outline).toContain('## Decisions')
    expect(outline).toContain('<details> Transcript')

    const tasks = await tools.get(n.id, { mode: 'tasks' })
    expect(tasks).toContain('1 open / 2 total')
    expect(tasks).toContain('- [ ] Ship benchmark dashboard')
  })

  it('applies atomic batch edits and rolls back completely if any edit fails', async () => {
    const n = await repo.createNote({
      content: '# Spec\n\n- limit: 100\n- timeout: 30s\n- mode: old',
    })
    await expect(
      tools.editBatch(n.id, [
        { find: 'limit: 100', replace: 'limit: 200' },
        { find: 'does-not-exist', replace: 'nope' },
      ]),
    ).rejects.toThrow('Edit #2')
    // First edit must NOT have been persisted.
    expect((await repo.getNote(n.id))?.content).toContain('limit: 100')

    const res = await tools.editBatch(n.id, [
      { find: 'limit: 100', replace: 'limit: 200' },
      { find: 'timeout: 30s', replace: 'timeout: 60s' },
      { find: 'mode: old', replace: 'mode: smart' },
    ])
    expect(res).toBe('Applied 3 edits to "Spec".')
    const after = (await repo.getNote(n.id))?.content
    expect(after).toContain('limit: 200')
    expect(after).toContain('timeout: 60s')
    expect(after).toContain('mode: smart')
  })

  it('returns lean confirmation on daily_note(append) and supports multi-query search_notes', async () => {
    await repo.createNote({ content: '# Auth Guard\n\nProgressive backoff via auth_otp_buckets.' })
    const multi = await tools.searchMany(['несуществующее', 'auth_otp_buckets'], 5)
    expect(multi).toContain('Auth Guard')

    const appended = await tools.daily('2026-12-06', '- [x] Shipped batch edits')
    expect(appended).toContain('Added to daily note 2026-12-06')
    expect(appended).not.toContain('- [x] Shipped batch edits')

    const readBack = await tools.daily('2026-12-06')
    expect(readBack).toContain('- [x] Shipped batch edits')
  })

  it('supports line ranges ("start:count" and "start-end") and batch get_note(ids[]) with budget & skill guards', async () => {
    const numbered = Array.from({ length: 120 }, (_, i) => `Line ${i + 1}: entry`).join('\n')
    const n1 = await repo.createNote({ content: `# Log\n${numbered}` })
    const n2 = await repo.createNote({ content: '# Spec B\n\n## Alpha\nShort body B.' })
    const big = await repo.createNote({
      content: `# Huge Note\n\n## Part 1\n${'word '.repeat(5500)}\n\n## Part 2\nTail detail.`,
    })
    const skill = await repo.createNote({
      content: [
        '---',
        'fixnote: skill',
        'name: Secret Skill',
        'slug: secret-skill',
        'description: Isolated',
        '---',
        'Skill body.',
      ].join('\n'),
    })

    // start:count (1-based: line 1 = "# Log", line 2 = "Line 1: entry")
    const sliceColon = await tools.get(n1.id, { lines: '10:5' })
    expect(sliceColon).toContain('Lines 10-14 of 121:')
    expect(sliceColon).toContain('Line 9: entry')
    expect(sliceColon).toContain('Line 13: entry')
    expect(sliceColon).not.toContain('Line 14: entry')

    // start-end inclusive
    const sliceDash = await tools.get(n1.id, { lines: '2-4' })
    expect(sliceDash).toContain('Lines 2-4 of 121:')
    expect(sliceDash).toContain('Line 1: entry')
    expect(sliceDash).toContain('Line 3: entry')
    expect(sliceDash).not.toContain('Line 4: entry')

    // Invalid line range
    await expect(tools.get(n1.id, { lines: 'bad' })).rejects.toThrow('Invalid lines range')
    await expect(tools.get(n1.id, { lines: '999:5' })).rejects.toThrow('past the end')

    // Batch read via runNoteTool: includes valid notes, isolates skills inline without failing batch.
    const batch = await runNoteTool(tools, 'get_note', { ids: [n2.id, skill.id] })
    expect(batch).toContain('Short body B.')
    expect(batch).toContain('Agent Skill')
    expect(batch).not.toContain('Skill body.')

    // Batch read budget protection: second huge note degrades to outline instead of flooding context.
    const budgeted = await tools.getMany([n2.id, big.id])
    expect(budgeted).toContain('Short body B.')
    expect(budgeted).toContain('Batch budget reached — showing outline')
    expect(budgeted).toContain('## Part 2')

    // Rejects > 5 ids
    await expect(tools.getMany(['a', 'b', 'c', 'd', 'e', 'f'])).rejects.toThrow('At most 5 notes')
  })

  it('signals keyword-only degradation even when FTS returns hits, and omits the notice when semantic search succeeds', async () => {
    await repo.createNote({ content: '# Billing Notes\n\nWe evaluated Stripe webhooks.' })

    // 1) No semantic provider: FTS finds the note, footer explicitly warns about keyword-only mode.
    const ftsOnly = await tools.search('Stripe')
    expect(ftsOnly).toContain('Billing Notes')
    expect(ftsOnly).toContain('[Keyword search only — semantic index unavailable.')

    // 2) Working semantic indexer: notice is omitted completely (zero extra tokens).
    const embedder = new FakeEmbedder()
    const indexer = new Indexer(db, embedder)
    await indexer.prepare()
    await indexer.indexSome()

    const hybridTools = new NoteTools(db, repo, audit, {
      gate: OPEN_GATE,
      provider: () => 'Test',
      kinds: 'mcp',
      semantic: () => indexer,
    })
    const hybrid = await hybridTools.search('Stripe')
    expect(hybrid).toContain('Billing Notes')
    expect(hybrid).not.toContain('Keyword search only')

    // 3) Failing embedder (e.g. Desktop closed / stale bridge): notice reappears cleanly.
    embedder.fail = true
    const degraded = await hybridTools.search('Stripe')
    expect(degraded).toContain('Billing Notes')
    expect(degraded).toContain('[Keyword search only — semantic index unavailable.')
  })

  it('prevents folder confusion: strict args, normalized paths, no silent nested match, no duplicate folders, shared tag', async () => {
    const work = await repo.createFolder('Work')
    const projects = await repo.createFolder('Projects', work.id)
    await db.execute(
      `INSERT INTO shared_folders (shared_id, folder_id, role, folder_key, owner_id, name)
       VALUES ('sf-1', ?, 'owner', 'key-1', 'user-1', 'Work')`,
      [work.id],
    )

    // list_folders tags shared folders clearly
    const listed = await tools.folders()
    expect(listed).toContain(`Work [shared] (id: ${work.id})`)
    expect(listed).toContain(`Work / Projects [shared] (id: ${projects.id})`)

    // create_note always reports destination folder (and Inbox)
    const inInbox = await tools.create('# Loose note\n\nBody')
    expect(inInbox).toContain('in (no folder).')
    const inNested = await tools.create('# Spec\n\nBody', '/Work\\Projects/')
    expect(inNested).toContain(`in Work / Projects (folder id: ${projects.id}).`)

    // Bare nested folder name never silently matches: gives a hint with full path and id
    await expect(tools.create('# Oops\n\nBody', 'Projects')).rejects.toThrow(
      `Did you mean "Work / Projects" (id: ${projects.id})`,
    )

    // Misspelled argument names like folder_id / folderId are rejected instead of falling back to Inbox
    await expect(
      runNoteTool(tools, 'create_note', { content: '# Bad arg', folder_id: work.id }),
    ).rejects.toThrow('Unknown argument "folder_id"')
    await expect(
      runNoteTool(tools, 'create_note', { content: '# Bad arg', folderId: work.id }),
    ).rejects.toThrow('Unknown argument "folderId"')

    // create_folder does not create a duplicate sibling folder
    const dup = await tools.createFolder('work')
    expect(dup).toContain(`Folder "Work" already exists (id: ${work.id}`)
    expect((await repo.listFolders()).filter((f) => f.name.toLowerCase() === 'work')).toHaveLength(
      1,
    )
  })

  it('prevents text duplication in get_note header, append_to_note, daily_note, and edit_note', async () => {
    const n = await repo.createNote({
      content: [
        '# Release Plan',
        '',
        '## Backend',
        '- Migrate database schema cleanly',
        '- Verify webhook retries end to end',
      ].join('\n'),
    })

    // get_note metadata uses `title:` instead of duplicating `# Release Plan`
    const got = await tools.get(n.id)
    expect(got.startsWith('title: Release Plan\n')).toBe(true)
    expect(got.match(/^# Release Plan$/gm)).toHaveLength(1)

    // Exact retry on append_to_note is idempotent
    const tail = '- Verify webhook retries end to end'
    expect(await tools.append(n.id, tail)).toContain('Already present')
    expect((await repo.getNote(n.id))?.content.match(/Verify webhook retries/g)).toHaveLength(1)

    // Overlapping tail lines on append_to_note are stripped so only new lines are appended
    await tools.append(
      n.id,
      [
        '## Backend',
        '- Migrate database schema cleanly',
        '- Verify webhook retries end to end',
        '- Ship to production',
      ].join('\n'),
    )
    const afterOverlap = (await repo.getNote(n.id))?.content ?? ''
    expect(afterOverlap.match(/Migrate database schema cleanly/g)).toHaveLength(1)
    expect(afterOverlap).toContain('- Ship to production')

    // Exact retry on daily_note(append) is idempotent
    await tools.daily('2026-12-19', '- [ ] Check metrics')
    expect(await tools.daily('2026-12-19', '- [ ] Check metrics')).toContain('Already present')
    const dailyText = await tools.daily('2026-12-19')
    expect(dailyText.match(/Check metrics/g)).toHaveLength(1)

    // edit_note blocks replacements that duplicate an adjacent multi-line block
    await expect(
      tools.edit(
        n.id,
        '## Backend',
        '## Backend\n- Migrate database schema cleanly\n- Verify webhook retries end to end',
      ),
    ).rejects.toThrow('would duplicate existing text')
  })
})
