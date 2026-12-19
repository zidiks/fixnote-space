import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareDatabase } from '@fixnote/core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it } from 'vitest'
import { fileBlobStore } from './blobs'
import { createServer } from './server'
import { openNodeSqlite } from './sqlite'

it('serves the notes tools over MCP', async () => {
  const db = openNodeSqlite(':memory:')
  await prepareDatabase(db)
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  const blobs = fileBlobStore(join(mkdtempSync(join(tmpdir(), 'fixnote-mcp-')), 'blobs'))
  await createServer(db, blobs).connect(serverSide)
  const client = new Client({ name: 'Test client', version: '1.0.0' })
  await client.connect(clientSide)

  // Default access is read-only: only read tools are listed.
  const { tools: readTools } = await client.listTools()
  expect(readTools.map((t) => t.name).sort()).toEqual([
    'daily_note',
    'get_attachment',
    'get_note',
    'get_skill',
    'list_folders',
    'list_recent',
    'list_skills',
    'search_notes',
  ])
  const denied = await client.callTool({ name: 'create_note', arguments: { content: 'x' } })
  expect(denied.isError).toBe(true)

  // Write access exposes write tools, still hiding delete tools.
  await db.execute("INSERT INTO kv (key, value) VALUES ('mcp.access', 'write')")
  const { tools: writeTools } = await client.listTools()
  expect(writeTools.map((t) => t.name).sort()).toEqual([
    'append_to_note',
    'attach_file',
    'create_folder',
    'create_note',
    'daily_note',
    'edit_note',
    'get_attachment',
    'get_note',
    'get_skill',
    'list_folders',
    'list_recent',
    'list_skills',
    'move_note',
    'propose_skill_edit',
    'rename_folder',
    'search_notes',
    'update_note',
  ])

  // Full access lists all 19 tools; off lists none.
  await db.execute("UPDATE kv SET value = 'full' WHERE key = 'mcp.access'")
  const { tools: fullTools } = await client.listTools()
  expect(fullTools).toHaveLength(19)
  await db.execute("UPDATE kv SET value = 'off' WHERE key = 'mcp.access'")
  expect((await client.listTools()).tools).toEqual([])
  await db.execute("UPDATE kv SET value = 'write' WHERE key = 'mcp.access'")
  const created = await client.callTool({
    name: 'create_note',
    arguments: { content: '# Встреча\n\nобсудить бота #work' },
  })
  expect(created.content).toEqual([
    { type: 'text', text: expect.stringMatching(/^Saved "Встреча"/) },
  ])
  const found = await client.callTool({ name: 'search_notes', arguments: { query: 'встреча бот' } })
  expect(JSON.stringify(found.content)).toContain('Встреча')
  const [first] = await db.query<{ id: string }>('SELECT id FROM notes')
  const edited = await client.callTool({
    name: 'edit_note',
    arguments: { id: first?.id, find: 'обсудить бота', replace: 'обсудить бота и сайт' },
  })
  expect(edited.content).toEqual([{ type: 'text', text: 'Edited "Встреча".' }])
  const bad = await client.callTool({ name: 'search_notes', arguments: {} })
  expect(bad.isError).toBe(true)
  // Strict schema rejects misspelled keys like `folder_id` instead of silently dropping to Inbox.
  const badFolderArg = await client.callTool({
    name: 'create_note',
    arguments: { content: '# Stray', folder_id: 'abc' },
  })
  expect(badFolderArg.isError).toBe(true)
  const [log] = await db.query<{ provider: string }>('SELECT provider FROM ai_actions')
  expect(log?.provider).toBe('Test client (MCP)')

  // Files go through the protocol as an image to look at and as an embedded file.
  const [note] = await db.query<{ id: string }>('SELECT id FROM notes')
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
  for (const [name, data] of [
    ['dot.png', png],
    ['plan.pdf', Buffer.from('%PDF-1.4 test').toString('base64')],
  ])
    await client.callTool({ name: 'attach_file', arguments: { note: note?.id, name, data } })
  const got = await client.callTool({ name: 'get_note', arguments: { id: note?.id } })
  const ids = [...JSON.stringify(got.content).matchAll(/\(id: ([\w-]{36})\)/g)].map((m) => m[1])
  const image = await client.callTool({ name: 'get_attachment', arguments: { id: ids[0] } })
  expect(image.content).toEqual([
    { type: 'text', text: expect.stringContaining('image/png') },
    { type: 'image', mimeType: 'image/png', data: png },
  ])
  const pdf = await client.callTool({ name: 'get_attachment', arguments: { id: ids[1] } })
  expect(pdf.content).toEqual([
    { type: 'text', text: expect.stringContaining('plan.pdf') },
    {
      type: 'resource',
      resource: {
        uri: `fixnote://attachment/${ids[1]}`,
        mimeType: 'application/pdf',
        blob: expect.any(String),
      },
    },
  ])
})
