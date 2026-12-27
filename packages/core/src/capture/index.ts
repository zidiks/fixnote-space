import type { Attachments } from '../attachments'
import { attachmentUrl } from '../attachments'
import { type AccountKeys, DecryptionError, openSealedBox } from '../crypto'
import { clipMarkdown, findClippedNote } from '../links/note'
import { standaloneUrl } from '../links/preview'
import type { NotesRepo } from '../notes/repo'
import type { SqlDriver } from '../platform'
import { type ClipArticle, clipUrl, importArticleMedia, parseArticle } from './article'

/**
 * What a capture channel (the Telegram and Discord bots, the browser extension) seals for the
 * user. JSON, then crypto_box_seal to the account's public key, base64url. Keep in sync with
 * supabase/functions/telegram-bot, supabase/functions/discord-bot and apps/extension.
 */
export type CapturePayload =
  | { v: 1; kind: 'text'; text: string; receivedAt: number }
  | ({ v: 1; kind: 'link'; receivedAt: number } & CapturedLink)
  | ({ v: 2; kind: 'link'; receivedAt: number; clip: 'note'; article: ClipArticle } & CapturedLink)
  | {
      v: 1
      kind: 'voice'
      /** Standard base64. */
      audio: string
      mime: string
      durationSec?: number
      caption?: string
      receivedAt: number
    }
  | { v: 1; kind: 'photo'; image: string; mime: string; caption?: string; receivedAt: number }

/** A page saved from the browser extension, or a link sent to a bot. */
export interface CapturedLink {
  url: string
  /** Explicit extension captures are complete. Never fetch missing fields. */
  clip?: 'note' | 'link'
  title?: string
  description?: string
  site?: string
  /** The page's readable text, as the browser showed it. */
  text?: string
  selection?: string
  /** Structured Web Clipper content. V1 messages never supply this field. */
  article?: ClipArticle
  /** Where it was saved from when that was a social network's own Save / Bookmark: `x`, `reddit`… */
  source?: string
}

const str = (v: unknown, max: number) =>
  typeof v === 'string' && v.trim() ? { ok: true as const, v: v.slice(0, max) } : null

export type ParseCaptureResult =
  | { kind: 'ok'; payload: CapturePayload }
  | { kind: 'future_version' }
  | { kind: 'invalid' }

export function parseCapturePayloadDetailed(json: string): ParseCaptureResult {
  let p: Record<string, unknown>
  try {
    p = JSON.parse(json) as Record<string, unknown>
  } catch {
    return { kind: 'invalid' }
  }
  if (!p || typeof p !== 'object') return { kind: 'invalid' }
  if (typeof p.v === 'number' && p.v > 2) return { kind: 'future_version' }
  const payload = parsePayload(p)
  return payload ? { kind: 'ok', payload } : { kind: 'invalid' }
}

export function parseCapturePayload(json: string): CapturePayload | null {
  const result = parseCapturePayloadDetailed(json)
  return result.kind === 'ok' ? result.payload : null
}

function parsePayload(p: Record<string, unknown>): CapturePayload | null {
  if (typeof p.receivedAt !== 'number' || !Number.isFinite(p.receivedAt)) return null
  if (p.v === 2) {
    if (p.kind !== 'link' || p.clip !== 'note') return null
    const url = clipUrl(p.url)
    const article = parseArticle(p.article)
    if (!url || !article) return null
    return {
      v: 2,
      kind: 'link',
      clip: 'note',
      receivedAt: p.receivedAt,
      url,
      title: str(p.title, 300)?.v,
      site: str(p.site, 100)?.v,
      description: str(p.description, 1000)?.v,
      source: str(p.source, 40)?.v,
      article,
      // The folder picker still consumes a small plain-text sample, without binary references.
      text: article.blocks
        .map((b) => ('runs' in b ? b.runs.map((r) => r.text).join('') : b.alt))
        .join('\n')
        .slice(0, 1500),
    }
  }
  if (p.v !== 1) return null
  const caption = typeof p.caption === 'string' && p.caption.trim() ? { caption: p.caption } : {}
  if (p.kind === 'text' && typeof p.text === 'string') {
    return { v: 1, kind: 'text', text: p.text, receivedAt: p.receivedAt }
  }
  if (p.kind === 'link' && typeof p.url === 'string' && /^https?:\/\//i.test(p.url)) {
    const link: Extract<CapturePayload, { kind: 'link' }> = {
      v: 1,
      kind: 'link',
      url: p.url,
      receivedAt: p.receivedAt,
    }
    if (p.clip === 'note' || p.clip === 'link') link.clip = p.clip
    const fields = [
      ['title', 300],
      ['description', 1000],
      ['site', 100],
      ['text', 200_000],
      ['selection', 10_000],
      ['source', 40],
    ] as const
    for (const [key, max] of fields) {
      if (link.clip === 'link' && key !== 'title') continue
      if (link.clip === 'note' && str(p.selection, 1) && (key === 'text' || key === 'description'))
        continue
      const value = str(p[key], max)
      if (value) link[key] = value.v
    }
    return link
  }
  if (p.kind === 'voice' && typeof p.audio === 'string' && typeof p.mime === 'string') {
    return {
      v: 1,
      kind: 'voice',
      audio: p.audio,
      mime: p.mime,
      receivedAt: p.receivedAt,
      ...(typeof p.durationSec === 'number' ? { durationSec: p.durationSec } : {}),
      ...caption,
    }
  }
  if (p.kind === 'photo' && typeof p.image === 'string' && typeof p.mime === 'string') {
    return {
      v: 1,
      kind: 'photo',
      image: p.image,
      mime: p.mime,
      receivedAt: p.receivedAt,
      ...caption,
    }
  }
  return null
}

export interface InboxItem {
  id: string
  channel: string
  sealed: string
  /** Set by the server, outside the encrypted payload. */
  freeClip?: boolean
}

/** Sealed items on the server, waiting for a device. */
export interface InboxRemote {
  /** Claim a batch for this import. A competing client gets an empty list. */
  list(): Promise<InboxItem[]>
  /** Check ownership after slow work, before writing to local storage. */
  ensureActive?(id: string): Promise<void>
  release?(): Promise<void>
  /** A missing part gets a source link. Network failures must throw so the item is retried. */
  part?(itemId: string, id: string): Promise<string | null>
  remove(id: string): Promise<void>
}

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
const DONE_PREFIX = 'capture.imported.'

interface ImportOptions {
  db: SqlDriver
  keys: AccountKeys
  remote: InboxRemote
  repo: NotesRepo
  attachments: Attachments
  transcribe?: (audio: Blob) => Promise<string>
  /**
   * Where a message goes; a new note without a folder by default. `receivedAt`: when the message
   * was sent, the note's time (not when this device took it in). `channel`: which bot or app.
   */
  save?: (content: string, receivedAt: number, channel: string) => Promise<void>
  /**
   * A link (from the extension, or a message that is only a URL): a link note placed by itself
   * (`links/place.ts`). Without it a link becomes a plain note.
   */
  saveLink?: (
    link: CapturedLink,
    receivedAt: number,
    channel: string,
    beforeWrite: () => Promise<void>,
  ) => Promise<void>
  /** Opens a sealed item (tests); `openSealedBox` with the account's keys by default. */
  open?: (keys: AccountKeys, sealed: string) => string
}

/** Only acknowledge captures after writing them to a persistent local database. */
export async function importInbox(
  opts: ImportOptions,
): Promise<{ imported: number; failed: number }> {
  // A second browser tab may fall back to an in-memory database while OPFS is locked.
  // Consuming a Free delivery there would lose the only copy when that tab closes.
  if (opts.db.storage?.persistent === false) return { imported: 0, failed: 0 }
  const items = await opts.remote.list()
  if (!items.length) return { imported: 0, failed: 0 }
  try {
    return await importBatch(opts, items)
  } finally {
    await opts.remote.release?.()
  }
}

async function importBatch(opts: ImportOptions, items: InboxItem[]) {
  const { db, keys, remote, repo, attachments } = opts
  let imported = 0
  let failed = 0
  for (const item of items) {
    const beforeWrite = async () => {
      await remote.ensureActive?.(item.id)
    }
    await beforeWrite()
    const [done] = await db.query<{ value: string }>('SELECT value FROM kv WHERE key = ?', [
      DONE_PREFIX + item.id,
    ])
    if (done) {
      await remote.remove(item.id)
      await db.execute('DELETE FROM kv WHERE key = ?', [DONE_PREFIX + item.id])
      continue
    }
    let parsed: ParseCaptureResult
    try {
      parsed = parseCapturePayloadDetailed((opts.open ?? openSealedBox)(keys, item.sealed))
    } catch (err) {
      if (!(err instanceof DecryptionError)) throw err
      parsed = { kind: 'invalid' }
    }
    if (parsed.kind === 'future_version') {
      // Leave newer payload versions on the server so an updated client can import them.
      continue
    }
    if (parsed.kind === 'invalid') {
      // Sealed to another key or malformed: it can never be read, so it should not pile up.
      await remote.remove(item.id)
      failed++
      continue
    }
    const payload = parsed.payload
    // The server can restrict uploads and routing, but cannot inspect a sealed clip.
    // Reject forged automatic saves and media before importing any attachments.
    if (
      item.freeClip &&
      (item.channel !== 'extension' ||
        payload.kind !== 'link' ||
        !payload.clip ||
        payload.source ||
        payload.article?.blocks.some((b) => !('runs' in b)))
    ) {
      await remote.remove(item.id)
      failed++
      continue
    }

    try {
      // A message that is only a URL is a link to keep, like one saved from the browser.
      const bare = payload.kind === 'text' ? standaloneUrl(payload.text) : null
      let link: CapturedLink | null = bare ? { url: bare } : null
      if (payload.kind === 'link') {
        if (payload.v === 2)
          await importArticleMedia(payload.article, item.id, keys, remote, attachments)
        const { v: _v, kind: _k, receivedAt: _r, ...rest } = payload
        link = rest
      }

      let content: string
      if (link && opts.saveLink) {
        await beforeWrite()
        await opts.saveLink(link, payload.receivedAt, item.channel, beforeWrite)
        content = ''
      } else if (payload.kind === 'link' && payload.clip === 'note') {
        content = clipMarkdown(payload)
        if (payload.v === 2 && (await findClippedNote(db, content))) content = ''
      } else if (payload.kind === 'link') {
        content = [payload.title ? `# ${payload.title}` : '', payload.url, payload.selection ?? '']
          .filter(Boolean)
          .join('\n\n')
      } else if (payload.kind === 'text') content = payload.text.trim()
      else if (payload.kind === 'photo') {
        const blob = new Blob([bytes(payload.image) as BlobPart], { type: payload.mime })
        const a = await attachments.add(blob, payload.mime)
        content = [`![](${attachmentUrl(a.id)})`, payload.caption?.trim()]
          .filter(Boolean)
          .join('\n\n')
      } else {
        const blob = new Blob([bytes(payload.audio) as BlobPart], { type: payload.mime })
        const a = await attachments.add(blob, payload.mime)
        const transcript = await opts.transcribe?.(blob).catch(() => '')
        content = [payload.caption?.trim(), transcript?.trim(), `![](${attachmentUrl(a.id)})`]
          .filter(Boolean)
          .join('\n\n')
      }
      if (content) {
        await beforeWrite()
        if (opts.save) await opts.save(content, payload.receivedAt, item.channel)
        else await repo.createNote({ content, createdAt: payload.receivedAt })
      }
    } catch {
      // Never let one corrupted item block the rest of the inbox queue.
      failed++
      continue
    }
    await db.execute(
      'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      [DONE_PREFIX + item.id, '1'],
    )
    await remote.remove(item.id)
    await db.execute('DELETE FROM kv WHERE key = ?', [DONE_PREFIX + item.id])
    imported++
  }
  return { imported, failed }
}
