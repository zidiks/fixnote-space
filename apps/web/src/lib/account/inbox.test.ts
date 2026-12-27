import {
  Attachments,
  cryptoReady,
  deriveKeys,
  importInbox,
  LinkPreviews,
  linkUrlOf,
  NotesRepo,
  prepareDatabase,
  type SqlDriver,
} from '@fixnote/core'
import { createMemoryDriver } from '@fixnote/core/testing'
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeAll, expect, it, vi } from 'vitest'
import { saveLink } from '../link-save'
import { supabaseBackend } from './backend'

vi.mock('@fixnote/i18n', () => ({ i18n: { t: (key: string) => key } }))
vi.mock('../../app/store', () => ({ useUi: {} }))
vi.mock('../assistant/assistant', () => ({ semanticSearch: () => null }))
vi.mock('../assistant/llm', () => ({ useLlm: { getState: () => ({ localOnly: true }) } }))
vi.mock('../links', () => ({}))
vi.mock('../plan', () => ({}))
vi.mock('../supabase', () => ({ requireSession: () => {} }))

beforeAll(cryptoReady)

async function device(storage?: SqlDriver['storage']) {
  const driver = await createMemoryDriver()
  await prepareDatabase(driver)
  const db = storage ? { ...driver, storage } : driver
  const repo = new NotesRepo(db)
  const previews = new LinkPreviews(db)
  const attachments = new Attachments(db, {
    put: async () => {},
    get: async () => null,
    delete: async () => {},
  })
  return { db, repo, previews, attachments, refresh: async () => {} }
}

it('imports one article, one selection and one bookmark from the same URL across three clients', async () => {
  const url = 'https://example.org/notes'
  const queue = [
    { clip: 'note', text: 'Article body' },
    { clip: 'note', selection: 'Short quote' },
    { clip: 'link' },
  ].map((clip, i) => ({
    id: String(i),
    channel: 'extension',
    sealed: JSON.stringify({ v: 1, kind: 'link', url, title: 'Notes', receivedAt: i + 1, ...clip }),
  }))
  const tokens = new Set<string>()
  let owner: string | null = null
  const client = {
    async rpc(name: string, args: { p_token: string; p_item: string; p_remove: boolean }) {
      if (name === 'claim_capture_inbox') {
        tokens.add(args.p_token)
        if (owner) return { data: [] }
        owner = args.p_token
        return { data: [...queue] }
      }
      expect(name).toBe('advance_capture_inbox')
      expect(args.p_token).toBe(owner)
      if (args.p_remove) expect(queue.shift()?.id).toBe(args.p_item)
      return { data: true }
    },
    from(table: string) {
      expect(table).toBe('inbox_imports')
      return {
        delete: () => ({
          eq: async (key: string, token: string) => {
            expect(key).toBe('token')
            expect(token).toBe(owner)
            owner = null
            return {}
          },
        }),
      }
    },
  } as unknown as SupabaseClient
  const backend = supabaseBackend(client, { url: '', anonKey: '' })
  const devices = await Promise.all([
    device(),
    device(),
    device(),
    device({ persistent: false, detail: 'locked' }),
  ])
  const results = await Promise.all(
    devices.map((d) =>
      importInbox({
        ...d,
        keys: deriveKeys(new Uint8Array(16)),
        open: (_, sealed) => sealed,
        remote: backend.inbox(),
        saveLink: async (link, createdAt, _channel, beforeWrite) => {
          await saveLink(d, link, { createdAt, beforeWrite })
        },
      }),
    ),
  )
  expect(results.map((r) => r.imported)).toEqual([3, 0, 0, 0])
  expect(tokens.size).toBe(3)
  expect(owner).toBeNull()
  expect(queue).toHaveLength(0)
  const notes = (
    await Promise.all(
      devices.map((d) => d.db.query<{ content: string }>('SELECT content FROM notes')),
    )
  ).flat()
  expect(notes).toHaveLength(3)
  expect(notes.filter((n) => linkUrlOf(n.content) === url)).toHaveLength(1)
  expect(notes.filter((n) => n.content.includes('Short quote'))).toHaveLength(1)
  expect(notes.filter((n) => n.content.includes('Article body'))).toHaveLength(1)
  const folders = (await Promise.all(devices.map((d) => d.repo.listFolders()))).flat()
  expect(folders).toHaveLength(2)
  expect(folders.filter((f) => !f.parentId)).toHaveLength(1)
  await Promise.all(devices.map((d) => d.db.close()))
})

it('stops before creating folders if a suspended tab lost its lease during classification', async () => {
  const d = await device()
  const beforeWrite = vi.fn(async () => {
    throw new Error('expired')
  })
  const remove = vi.fn(async () => {})
  const release = vi.fn(async () => {})
  const result = await importInbox({
    ...d,
    keys: deriveKeys(new Uint8Array(16)),
    remote: {
      list: async () => [{ id: 'item', channel: 'extension', sealed: '' }],
      remove,
      release,
    },
    open: () =>
      JSON.stringify({
        v: 1,
        kind: 'link',
        clip: 'link',
        url: 'https://example.org',
        receivedAt: 1,
      }),
    saveLink: async (link) => {
      await saveLink(d, link, { beforeWrite })
    },
  })
  expect(beforeWrite).toHaveBeenCalledOnce()
  expect(result).toEqual({ imported: 0, failed: 1 })
  expect(remove).not.toHaveBeenCalled()
  expect(release).toHaveBeenCalledOnce()
  expect(await d.repo.listFolders()).toEqual([])
  expect(await d.db.query('SELECT id FROM notes')).toEqual([])
  await d.db.close()
})
