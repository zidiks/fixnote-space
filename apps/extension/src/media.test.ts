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
import { clipPage, missingContent } from './extract'
import { collectMedia } from './media'
import { isExtensionMessage } from './messages'
import { matchXVideos } from './x-video'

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

  it('Free sends only manual text, preserving formatting and skipping all media requests', async () => {
    await cryptoReady()
    const keys = deriveKeys(crypto.getRandomValues(new Uint8Array(16)))
    const pairing = { token: 'test', label: 'Test', publicKey: publicKeyB64(keys), pro: false }
    const queue: string[] = []
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      expect(input).toBe(`${FUNCTIONS_URL}/save`)
      const body = JSON.parse(String(init.body))
      expect(body.mode).toBe('manual-text')
      expect(body.parts ?? []).toEqual([])
      queue.push(body.sealed)
      return Response.json({ ok: true })
    })
    await saveLink(pairing, { clip: 'note', url, article })
    await saveLink(pairing, { clip: 'note', url, selection: 'Quote' })
    await saveLink(pairing, { clip: 'link', url })
    await expect(
      saveLink(pairing, { clip: 'note', url, source: 'x', article }),
    ).rejects.toMatchObject({ code: 'needs-pro' })
    await expect(
      saveLink(pairing, { clip: 'note', url, article: { blocks: [image] } }),
    ).rejects.toMatchObject({ code: 'media-only' })
    expect(queue).toHaveLength(3)
    const db = await createMemoryDriver()
    try {
      await prepareDatabase(db)
      const repo = new NotesRepo(db)
      const saved: unknown[] = []
      const result = await importInbox({
        db,
        repo,
        keys,
        attachments: new Attachments(db, {
          get: async () => null,
          put: async () => {
            throw new Error('Free media')
          },
          delete: async () => {},
        }),
        saveLink: async (link) => {
          saved.push(link)
        },
        remote: {
          list: async () =>
            queue.map((sealed, i) => ({
              id: String(i),
              channel: 'extension',
              sealed,
              freeClip: true,
            })),
          remove: async () => {},
        },
      })
      expect(result).toEqual({ imported: 3, failed: 0 })
      expect(saved).toMatchObject([
        { clip: 'note', article: { blocks: article.blocks.filter((b) => 'runs' in b) } },
        { clip: 'note', selection: 'Quote' },
        { clip: 'link', url },
      ])
      expect(JSON.stringify(saved)).not.toContain('cdn.example.org')
    } finally {
      await db.close()
    }
  })

  it('only uses public X variants of the selected poster, preferring 720p', () => {
    const poster = 'https://pbs.twimg.com/amplify_video_thumb/321/img/poster.jpg'
    const video = { type: 'video' as const, url: 'https://x.com/author/status/123', poster }
    const other = { ...video, poster: poster.replace('321', '999') }
    const mp4 = 'https://video.twimg.com/amplify_video/321/vid/avc1/1280x720/clip.mp4?tag=29'
    matchXVideos({ url: video.url, article: { blocks: [video, other] } }, [
      mp4.replace('321', '123'),
      mp4.replace('321', '999').replace('tag=29', 'token=secret'),
      mp4.replace('video.twimg.com', 'video.twimg.com.invalid'),
      mp4.replace('1280x720', '640x360'),
      mp4,
    ])
    expect(video.url).toBe(mp4)
    expect(other.url).toBe('https://x.com/author/status/123')
  })

  it('enforces the same X media hosts on a toolbar save, and rejects fake MP4s', async () => {
    const fetch = vi.fn(
      async () =>
        new Response('<html>not a movie</html>', { headers: { 'content-type': 'video/mp4' } }),
    )
    vi.stubGlobal('fetch', fetch)
    const upload = vi.fn(async () => crypto.randomUUID())
    const result = await collectMedia(
      {
        blocks: [
          image,
          { type: 'video', url: 'https://video.twimg.com/ext_tw_video/123/vid/clip.mp4' },
          {
            type: 'video',
            url: 'https://video.twimg.com/ext_tw_video/123/vid/clip.mp4?token=private',
          },
        ],
      },
      'https://x.com/writer/status/123',
      false,
      upload,
    )
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(upload).not.toHaveBeenCalled()
    expect(JSON.stringify(result)).not.toContain('private')
  })

  it('keeps hosted players dormant at import and bookmarks free of video blocks', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    for (const url of ['https://youtu.be/abcd1234XYZ?t=40', 'https://vimeo.com/12345']) {
      const page = {
        url,
        title: 'Clip',
        description: 'Film',
        site: 'Video',
        text: '',
        selection: '',
      }
      const clip = clipPage(page)
      expect(clip.article?.blocks[0]?.type).toBe('video')
      expect(clipPage(page, 'link').article).toBeUndefined()
      expect(clipPage({ ...page, selection: 'Quote' }).article).toBeUndefined()
      if (!clip.article) throw new Error('No clip')
      expect((await collectMedia(clip.article, url, false, vi.fn())).partial).toBe(false)
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects empty X notes before sealing, including saves outside the popup', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const pairing = { token: 'test', label: 'Test', publicKey: '', pro: true }
    const post = {
      clip: 'note' as const,
      url: 'https://x.com/author/status/123',
      title: 'Article',
      description: 'Metadata',
    }
    await expect(saveLink(pairing, post)).rejects.toMatchObject({ code: 'empty-post' })
    await expect(
      saveLink(pairing, { ...post, source: 'x', url: 'https://twitter.com/i/article/123' }),
    ).rejects.toMatchObject({ code: 'empty-post' })
    expect(fetch).not.toHaveBeenCalled()
    expect(missingContent({ ...post, selection: 'Quote' })).toBeNull()
    expect(missingContent({ ...post, clip: 'link' })).toBeNull()
    expect(missingContent({ ...post, article: { blocks: [image] } })).toBeNull()
    expect(missingContent({ ...post, url: 'https://example.com/status/123' })).toBeNull()
    expect(missingContent({ ...post, url, description: '' })).toBe('empty-page')
    expect(missingContent({ ...post, url, description: post.title })).toBe('empty-page')
  })

  it('loads article images before videos and keeps a poster and the source when a video cannot fit', async () => {
    const video = {
      type: 'video' as const,
      url: 'https://video.twimg.com/amplify_video/movie.mp4',
      poster: 'https://pbs.twimg.com/amplify_video_thumb/frame.jpg',
    }
    const photo = { ...image, url: 'https://pbs.twimg.com/media/photo.jpg' }
    const fetch = vi.fn(async (value: string) =>
      value === video.url
        ? new Response('video', {
            headers: { 'content-type': 'video/mp4', 'content-length': String(25 * 1024 * 1024) },
          })
        : new Response('image', { headers: { 'content-type': 'image/jpeg' } }),
    )
    vi.stubGlobal('fetch', fetch)
    const result = await collectMedia(
      { blocks: [video, photo] },
      'https://x.com/author/status/123',
      false,
      async () => crypto.randomUUID(),
    )
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([video.poster, photo.url, video.url])
    expect(result.partial).toBe(false)
    expect(result.article.blocks).toMatchObject([
      { type: 'video', url: video.url, thumbnail: { mime: 'image/jpeg' } },
      { type: 'image', url: photo.url, file: { mime: 'image/jpeg' } },
    ])
    expect(result.parts).toHaveLength(2)
  })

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
