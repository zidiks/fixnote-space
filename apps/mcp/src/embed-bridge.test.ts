import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NotesRepo, prepareDatabase, toBlob } from '@fixnote/core'
import { afterEach, describe, expect, it } from 'vitest'
import { openNodeSqlite } from './sqlite'
import { NotesTools } from './tools'

const dirs: string[] = []
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), 'fixnote-eb-test-'))
  dirs.push(d)
  return d
}

afterEach(() => {
  while (dirs.length) {
    const d = dirs.pop()!
    try {
      rmSync(d, { recursive: true, force: true })
    } catch {
      // ignore transient Windows cleanup lock
    }
  }
})

describe('Local MCP loopback embed bridge', () => {
  it('uses semantic search via loopback bridge when Desktop is running and falls back cleanly when closed', async () => {
    const dir = tempDir()
    const db = openNodeSqlite(join(dir, 'fixnote.db'))
    await prepareDatabase(db)
    const repo = new NotesRepo(db)
    const note = await repo.createNote({
      content: '# Vacation Packing\n\nBring umbrella and hiking boots for spring.',
    })
    // Seed a normalized chunk vector matching our mock loopback query vector.
    const vec = new Float32Array([1, 0, 0, 0])
    await db.execute(
      `INSERT INTO chunks (note_id, ord, text, model, embedding) VALUES (?, 0, ?, ?, ?)`,
      [
        note.id,
        'Bring umbrella and hiking boots for spring.',
        'Xenova/multilingual-e5-small@q8',
        toBlob(vec),
      ],
    )
    await db.execute('UPDATE notes SET indexed_at = edited_at + 1000 WHERE id = ?', [note.id])

    // 1) Without embed-bridge.json (Desktop closed): semantic unavailable, zero-crash graceful FTS fallback.
    const tools = new NotesTools(db, () => 'Claude', undefined, dir)
    expect(await tools.search('дождливая поездка')).toContain('No notes match')

    // 2) Start a mock loopback bridge server speaking the exact Rust embed_bridge protocol.
    const token = 'a'.repeat(64)
    let authSeen = ''
    const srv = createHttpServer((req, res) => {
      authSeen = String(req.headers['x-fixnote-token'] ?? '')
      if (req.url !== '/embed' || authSeen !== token) {
        res.writeHead(401)
        res.end('{"error":"unauthorized"}')
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          modelId: 'Xenova/multilingual-e5-small@q8',
          vector: [1, 0, 0, 0],
        }),
      )
    })
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve))
    const addr = srv.address() as { port: number }
    writeFileSync(
      join(dir, 'embed-bridge.json'),
      JSON.stringify({ port: addr.port, token, pid: process.pid }),
    )

    try {
      // Query with zero keyword overlap now finds the note via loopback semantic search!
      const found = await tools.search('дождливая поездка')
      expect(found).toContain('Vacation Packing')
      expect(authSeen).toBe(token)

      // 3) Simulate Fixnote Desktop indexing a brand-new note on a separate SQLite connection.
      //    Event-driven PRAGMA data_version invalidation must pick it up immediately without TTL wait.
      const desktopDb = openNodeSqlite(join(dir, 'fixnote.db'))
      try {
        const desktopRepo = new NotesRepo(desktopDb)
        const fresh = await desktopRepo.createNote({
          content: '# Mountain Gear\n\nWaterproof shell jacket and trekking poles.',
        })
        await desktopDb.execute(
          `INSERT INTO chunks (note_id, ord, text, model, embedding) VALUES (?, 0, ?, ?, ?)`,
          [
            fresh.id,
            'Waterproof shell jacket and trekking poles.',
            'Xenova/multilingual-e5-small@q8',
            toBlob(vec),
          ],
        )
        await desktopDb.execute('UPDATE notes SET indexed_at = edited_at + 1000 WHERE id = ?', [
          fresh.id,
        ])
      } finally {
        await desktopDb.close()
      }

      const foundAfterDesktopWrite = await tools.search('дождливая поездка')
      expect(foundAfterDesktopWrite).toContain('Mountain Gear')
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()))
      await db.close()
    }
  })
})
