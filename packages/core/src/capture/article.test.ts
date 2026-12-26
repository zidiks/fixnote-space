import sodium from 'libsodium-wrappers'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { APP_FENCE_RE } from '../apps'
import { Attachments, attachmentIds } from '../attachments'
import { cryptoReady, deriveKeys, publicKeyB64, sealToPublicKey } from '../crypto'
import { prepareDatabase } from '../db/migrate'
import { clipMarkdown, linkUrlOf } from '../links/note'
import { NotesRepo } from '../notes/repo'
import { sha256Hex } from '../skills'
import { createMemoryDriver } from '../testing/memory-driver'
import { type InboxRemote, importInbox, parseCapturePayloadDetailed } from './index'

beforeAll(cryptoReady)

const page = {
  v: 2,
  kind: 'link',
  clip: 'note',
  url: 'https://x.com/i/article/123?utm_source=feed',
  title: 'Field notes',
  receivedAt: 123,
}
const paragraph = (text: string) => ({ type: 'paragraph', runs: [{ text }] })

async function fixture() {
  const keys = deriveKeys(new Uint8Array(16).fill(3))
  const db = await createMemoryDriver()
  await prepareDatabase(db)
  const repo = new NotesRepo(db)
  const blobs = new Map<string, Blob>()
  const attachments = new Attachments(db, {
    put: async (k, b) => void blobs.set(k, b),
    get: async (k) => blobs.get(k) ?? null,
    delete: async (k) => void blobs.delete(k),
  })
  const parts = new Map<string, string>()
  async function file(mime: string, size = 8) {
    const bytes = new Uint8Array(size).fill(0xff)
    bytes[0] = 0
    if (mime === 'video/mp4' && size >= 16)
      bytes.set([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109])
    const ids = []
    const chunk = 1024 * 1024
    for (let offset = 0; offset < size; offset += chunk) {
      const sealed = sodium.crypto_box_seal(
        bytes.subarray(offset, offset + chunk),
        keys.box.publicKey,
      )
      const id = crypto.randomUUID()
      parts.set(id, sodium.to_base64(sealed, sodium.base64_variants.URLSAFE_NO_PADDING))
      ids.push(id)
    }
    return { mime, size, parts: ids, sha256: await sha256Hex(bytes) }
  }
  const getPart = async (_item: string, id: string) => parts.get(id) ?? null
  const part = vi.fn(getPart)
  const remove = vi.fn(async (_id: string) => {})
  const clip = (article: object) => {
    const sealed = sealToPublicKey(publicKeyB64(keys), JSON.stringify({ ...page, article }))
    const item = { id: crypto.randomUUID(), channel: 'extension', sealed }
    const remote: InboxRemote = { list: async () => [item], part, remove }
    return { db, keys, remote, repo, attachments }
  }
  const contents = async () =>
    (await db.query<{ content: string }>('SELECT content FROM notes')).map((n) => n.content)
  return { clip, file, part, getPart, remove, contents, attachments, blobs }
}

describe('Web Clipper articles', () => {
  it('passes safe, ordered content and a text sample to the normal folder picker', async () => {
    const { clip, file, part } = await fixture()
    const picture = {
      type: 'image',
      url: 'https://cdn.test/p',
      alt: 'Photo',
      file: await file('image/jpeg'),
    }
    const opts = clip({
      author: 'A. Writer',
      date: '2026-01-02',
      blocks: [
        { type: 'heading', level: 2, runs: [{ text: 'Start' }] },
        {
          type: 'paragraph',
          runs: [
            { text: 'First ', bold: true },
            { text: 'link', href: 'https://example.test/a(b)', italic: true },
          ],
        },
        picture,
        { type: 'quote', runs: [{ text: 'Quote' }] },
        { type: 'list', ordered: true, runs: [{ text: 'One' }] },
        { type: 'list', ordered: true, runs: [{ text: 'Two' }] },
        picture,
        paragraph('x'.repeat(65_000)),
      ],
    })
    let markdown = ''
    const result = await importInbox({
      ...opts,
      saveLink: async (link, receivedAt, channel) => {
        expect([receivedAt, channel]).toEqual([123, 'extension'])
        expect(link.text).toMatch(/^Start\nFirst link\nPhoto/)
        markdown = clipMarkdown(link)
      },
    })
    expect(result).toEqual({ imported: 1, failed: 0 })
    expect(linkUrlOf(markdown)).toBeNull()
    expect(part).toHaveBeenCalledTimes(1)
    expect(attachmentIds(markdown)).toHaveLength(1)
    expect(markdown.replace(/attachment:[\w-]+/g, 'attachment:ID')).toEqual(
      [
        '# Field notes',
        '[x.com](https://x.com/i/article/123)',
        'A. Writer · 2026-01-02',
        '## Start',
        '**First** [_link_](https://example.test/a%28b%29)',
        '![Photo](attachment:ID)',
        '> Quote',
        '1. One\n2. Two',
        '![Photo](attachment:ID)',
        `${'x'.repeat(65_000)}\n`,
      ].join('\n\n'),
    )
  })

  it('retries network failures, reassembles binary media, reuses synced attachments on resave', async () => {
    const { clip, file, part, getPart, remove, contents, attachments, blobs } = await fixture()
    const audio = { type: 'audio', url: 'https://cdn.test/a', file: await file('audio/ogg') }
    const size = 1024 * 1024 + 30
    const video = { type: 'video', url: 'https://cdn.test/v', file: await file('video/mp4', size) }
    const opts = clip({ blocks: [audio, video] })
    part.mockImplementationOnce(getPart).mockRejectedValueOnce(new Error('offline'))
    expect(await importInbox(opts)).toEqual({ imported: 0, failed: 1 })
    expect(remove).not.toHaveBeenCalled()
    expect(blobs.size).toBe(0)
    expect(await importInbox(opts)).toEqual({ imported: 1, failed: 0 })
    const [note = ''] = await contents()
    const [a = '', v = ''] = attachmentIds(note)
    expect(note).toContain(`![](attachment:${a})\n\n[video.mp4](attachment:${v})`)
    expect((await attachments.load(v))?.size).toBe(size)
    expect((await attachments.local(a))?.bytes).toEqual(new Uint8Array(8).fill(255).fill(0, 0, 1))
    expect(
      await attachments.uploadPending(opts.keys, {
        upload: async () => {},
        download: async () => null,
      }),
    ).toBe(2)
    const again = clip({ blocks: [audio, { ...video, file: await file('video/mp4', size) }] })
    await importInbox(again)
    expect(await contents()).toEqual([note])
    expect(blobs.size).toBe(2)
    expect(await attachments.pendingCount()).toBe(0)
  })

  it('uses the same opaque id across devices of the same account only', async () => {
    const first = await fixture()
    const second = await fixture()
    const keys = deriveKeys(new Uint8Array(16).fill(3))
    const other = deriveKeys(new Uint8Array(16).fill(5))
    const bytes = new Uint8Array([0, 1, 2, 255])
    const hash = await sha256Hex(bytes)
    const stored = await first.attachments.addCaptured(keys, bytes, 'image/png', hash)
    const same = await second.attachments.addCaptured(keys, bytes, 'image/png', hash)
    const separate = await second.attachments.addCaptured(other, bytes, 'image/png', hash)
    expect(stored?.id).toMatch(/^clip_[a-f0-9]{32}$/)
    expect(same?.id).toBe(stored?.id)
    expect(separate?.id).not.toBe(stored?.id)
    expect(await first.attachments.addCaptured(keys, bytes.reverse(), 'image/png', hash)).toBeNull()
    expect((await first.attachments.local(stored?.id ?? ''))?.bytes[0]).toBe(0)
  })

  it('keeps links for invalid or missing files and the local preview for a streaming video', async () => {
    const { clip, file, contents, blobs } = await fixture()
    const image = await file('image/png')
    const corrupt = { ...image, sha256: '0'.repeat(64), localId: 'stolen' }
    const missing = { ...image, parts: [crypto.randomUUID()] }
    const thumbnail = await file('image/jpeg')
    const opts = clip({
      blocks: [
        { type: 'image', url: 'https://cdn.test/1', file: corrupt },
        { type: 'image', url: 'https://cdn.test/2', file: missing },
        { type: 'video', url: 'https://x.com/clip', thumbnail },
      ],
    })
    expect(await importInbox(opts)).toEqual({ imported: 1, failed: 0 })
    const [note = ''] = await contents()
    expect(note).toContain('[cdn.test](https://cdn.test/1)\n\n[cdn.test](https://cdn.test/2)')
    expect(note).toMatch(
      /!\[\]\(attachment:[\w-]+\) \[Video\]\(https:\/\/x\.com\/clip "fixnote-video"\)/,
    )
    expect(attachmentIds(note)).toHaveLength(1)
    expect(note).not.toContain('stolen')
    expect(blobs.size).toBe(1)
  })

  it('never promotes markup, unsafe destinations or file names from the page into active content', async () => {
    const { clip, contents, part } = await fixture()
    const dangerous = '```fixnote-app\n<script>run()</script>\n```\n![bad](attachment:private)'
    const opts = clip({
      author: dangerous,
      blocks: [
        paragraph(dangerous),
        { type: 'paragraph', runs: [{ text: '!' }, { text: 'link', href: 'https://ex.test/x' }] },
        { type: 'code', runs: [{ text: dangerous }] },
        { type: 'paragraph', runs: [{ text: 'click', href: 'javascript:alert()' }] },
        { type: 'image', url: 'https://user:pass@example.org/private' },
        { type: 'image', url: 'attachment:stolen' },
      ],
    })
    await importInbox(opts)
    const [note = ''] = await contents()
    expect(note).toContain('click')
    expect(note).not.toContain('![link](')
    expect(note).not.toMatch(APP_FENCE_RE)
    expect(note).not.toMatch(/javascript:|user:pass|stolen/)
    expect(attachmentIds(note)).toEqual([])
    expect(part).not.toHaveBeenCalled()
  })

  it('distinguishes unsupported future formats from malformed or oversized articles', () => {
    const parse = (payload: unknown) => parseCapturePayloadDetailed(JSON.stringify(payload)).kind
    expect(parse({ ...page, v: 3 })).toBe('future_version')
    expect(parse(null)).toBe('invalid')
    const article = { blocks: [paragraph('text')] }
    expect(parse({ ...page, clip: 'link', article })).toBe('invalid')
    expect(parse({ ...page, url: 'https://a:b@g.example', article })).toBe('invalid')
    const oversized = { blocks: [paragraph('a'.repeat(200_001))] }
    expect(parse({ ...page, article: oversized })).toBe('invalid')
  })
})
