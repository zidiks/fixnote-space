import { afterEach, describe, expect, it, vi } from 'vitest'
import { Attachments, attachmentIds } from '../../../packages/core/src/attachments'
import { importInbox } from '../../../packages/core/src/capture'
import { cryptoReady, deriveKeys, publicKeyB64 } from '../../../packages/core/src/crypto'
import { prepareDatabase } from '../../../packages/core/src/db/migrate'
import { NotesRepo } from '../../../packages/core/src/notes/repo'
import { createMemoryDriver } from '../../../packages/core/src/testing/memory-driver'
import { saveLink } from './api'
import { type Article, isArticle } from './article'
import { FUNCTIONS_URL } from './config'
import { clipPage } from './extract'
import { collectMedia } from './media'
import { isExtensionMessage } from './messages'

const url = 'https://example.org/article'
const image = { type: 'image', url: 'https://cdn.example.org/p.png', alt: 'Photo' } as const
const article: Article = {
  author: 'Writer',
  blocks: [
    { type: 'paragraph', runs: [{ text: 'Start', bold: true }] },
    image,
    { type: 'heading', runs: [{ text: 'Next' }], level: 2 },
    image,
    { type: 'paragraph', runs: [{ text: 'End' }] },
  ],
}

describe('article media', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('only accepts structured media for the note path, without page-supplied upload references', () => {
    const page = {
      url,
      title: 'Title',
      description: '',
      site: '',
      text: 'Body',
      selection: '',
      article,
    }
    expect(isExtensionMessage({ type: 'save', link: clipPage(page) })).toBe(true)
    expect(clipPage(page, 'link')).toEqual({ url, clip: 'link', title: 'Title' })
    expect(clipPage({ ...page, selection: 'quote' }).article).toBeUndefined()
    expect(isArticle({ blocks: [{ ...image, file: { parts: [] } }] })).toBe(false)
    expect(isArticle({ blocks: [{ ...image, url: 'file:///path' }] })).toBe(false)
    expect(isArticle({ blocks: Array(65).fill(image) })).toBe(false)
  })

  it('transfers a multi-part image once and imports real encrypted bytes into a single editable note', async () => {
    await cryptoReady()
    const keys = deriveKeys(crypto.getRandomValues(new Uint8Array(16)))
    const pairing = {
      token: 'private-test-token',
      label: 'Test',
      publicKey: publicKeyB64(keys),
      pro: true,
    }
    const parts = new Map<string, string>()
    const manifest: string[] = []
    const bytes = new Uint8Array(1024 * 1024 + 20)
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10])
    bytes[bytes.length - 1] = 92
    let requests = 0
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      if (input === image.url) {
        requests++
        expect(init).toMatchObject({
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
        })
        expect(init.headers).toBeUndefined()
        return new Response(bytes, { headers: { 'Content-Type': 'image/png' } })
      }
      const raw = String(init.body)
      expect(raw).not.toMatch(/example\.org|Writer|Photo|private-test-token/)
      const body = JSON.parse(raw)
      expect(body.sealed.length).toBeLessThan(1500000)
      if (input === `${FUNCTIONS_URL}/part`) {
        const id = crypto.randomUUID()
        parts.set(id, body.sealed)
        return Response.json({ id })
      }
      expect(input).toBe(`${FUNCTIONS_URL}/save`)
      expect(body.parts).toEqual([...parts.keys()])
      manifest.push(body.sealed)
      return Response.json({ ok: true })
    })
    expect(await saveLink(pairing, { clip: 'note', title: 'Page', url, article })).toEqual({
      partial: false,
    })
    expect(requests).toBe(1)
    expect(parts.size).toBe(2)
    const db = await createMemoryDriver()
    try {
      await prepareDatabase(db)
      const repo = new NotesRepo(db)
      const blobs = new Map<string, Blob>()
      const attachments = new Attachments(db, {
        get: async (id) => blobs.get(id) ?? null,
        put: async (id, blob) => void blobs.set(id, blob),
        delete: async (id) => void blobs.delete(id),
      })
      const result = await importInbox({
        db,
        repo,
        attachments,
        keys,
        remote: {
          list: async () =>
            manifest.map((sealed) => ({ id: 'item', channel: 'extension', sealed })),
          part: async (item, id) => (item === 'item' ? (parts.get(id) ?? null) : null),
          remove: async () => void manifest.pop(),
        },
      })
      expect(result).toEqual({ imported: 1, failed: 0 })
      const rows = await db.query<{ content: string }>('SELECT content FROM notes')
      expect(rows).toHaveLength(1)
      const note = rows[0]?.content ?? ''
      expect(note).toMatch(
        /Writer.*\*\*Start\*\*.*!\[Photo\]\(attachment:.*## Next.*!\[Photo\]\(attachment:.*End/s,
      )
      expect(attachmentIds(note)).toHaveLength(1)
      const [id] = attachmentIds(note)
      const local = await attachments.local(id ?? '')
      expect(local?.mime).toBe('image/png')
      expect(local?.bytes.length).toBe(bytes.length)
      expect(local?.bytes.at(-1)).toBe(92)
      expect(requests).toBe(1)
    } finally {
      await db.close()
    }
  })

  it('keeps links when downloads are blocked, too large or not actually media', async () => {
    const fetch = vi.fn(async (value: string) => {
      if (value.endsWith('/big'))
        return new Response('x', {
          headers: { 'content-length': String(21 * 1024 * 1024), 'content-type': 'image/jpeg' },
        })
      if (value.endsWith('/blocked')) throw new TypeError('CORS')
      return new Response('<html/>', { headers: { 'content-type': 'text/html' } })
    })
    vi.stubGlobal('fetch', fetch)
    const upload = vi.fn(async () => crypto.randomUUID())
    const blocks = [
      url,
      'https://127.0.0.1/p.png',
      'https://localhost/media',
      'https://example.org/big',
      'https://example.org/blocked',
      'https://example.org/expired',
    ].map((url) => ({ ...image, url }))
    const result = await collectMedia({ blocks }, url, false, upload)
    expect(result.partial).toBe(true)
    expect(result.article.blocks).toEqual(blocks)
    expect(upload).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledTimes(3)
    await collectMedia({ blocks }, url, true, upload)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('keeps the text and no incomplete file references if the temporary inbox is full', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(new Uint8Array(1024 * 1024 + 5), {
          headers: { 'content-type': 'image/png' },
        }),
    )
    const upload = vi
      .fn(async (): Promise<string | null> => null)
      .mockResolvedValueOnce(crypto.randomUUID())
    const result = await collectMedia(article, url, false, upload)
    expect(upload).toHaveBeenCalledTimes(2)
    expect(result.article).toEqual(article)
    expect(result.parts).toEqual([])
    expect(result.partial).toBe(true)
  })
})
