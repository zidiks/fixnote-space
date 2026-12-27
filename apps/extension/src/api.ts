import sodium from 'libsodium-wrappers'
import { type Article, isArticle } from './article'
import { FUNCTIONS_URL } from './config'
import { missingContent, textClip } from './extract'
import { collectMedia } from './media'

/**
 * The extension's side of functions/capture-extension. Pages are sealed here, in the browser, to
 * the account's public key (crypto_box_seal), exactly as CapturePayload in
 * packages/core/src/capture expects; the server stores what it cannot read.
 */

export interface Pairing {
  token: string
  publicKey: string
  pro: boolean
  label: string
}

export interface LinkPayload {
  url: string
  clip?: 'note' | 'link'
  title?: string
  description?: string
  site?: string
  text?: string
  selection?: string
  article?: Article
  /** Saved with a social network's own Save button: `x`, `reddit`… */
  source?: string
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code)
  }
}

async function post(path: string, body: object, token?: string): Promise<Record<string, unknown>> {
  const res = await fetch(`${FUNCTIONS_URL}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { 'x-fixnote-token': token } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  })
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok)
    throw new ApiError(res.status, typeof data.error === 'string' ? data.error : 'failed')
  return data
}

export async function decodePublicKey(publicKey: string): Promise<Uint8Array> {
  await sodium.ready
  const v = sodium.base64_variants.URLSAFE_NO_PADDING
  let key: Uint8Array
  try {
    key = sodium.from_base64(publicKey, v)
  } catch {
    throw new ApiError(0, 'invalid-key')
  }
  if (key.byteLength !== sodium.crypto_box_PUBLICKEYBYTES) {
    throw new ApiError(0, 'invalid-key')
  }
  return key
}

export async function refreshKey(p: Pairing): Promise<Pairing> {
  const data = await post('key', {}, p.token)
  if (typeof data.publicKey === 'string' && data.publicKey !== p.publicKey) {
    throw new ApiError(409, 'key-mismatch')
  }
  return {
    ...p,
    pro: data.pro === true,
  }
}

export async function unpair(p: Pairing): Promise<void> {
  await post('unpair', {}, p.token).catch((err) => {
    if (!(err instanceof ApiError && err.code === 'not-paired')) throw err
  })
}

const LINK_KEYS: readonly (keyof LinkPayload)[] = [
  'url',
  'clip',
  'title',
  'description',
  'site',
  'text',
  'selection',
  'source',
]

/** The JSON a device opens: CapturePayload of kind `link`. */
export function linkPayload(link: LinkPayload, receivedAt: number): string {
  const clean: Record<string, string> = {}
  for (const k of LINK_KEYS) {
    const v = link[k]
    if (typeof v === 'string' && v.trim()) clean[k] = v
  }
  return JSON.stringify({ ...clean, v: 1, kind: 'link', receivedAt })
}

export async function seal(publicKey: string, message: string): Promise<string> {
  const key = await decodePublicKey(publicKey)
  const v = sodium.base64_variants.URLSAFE_NO_PADDING
  return sodium.to_base64(sodium.crypto_box_seal(sodium.from_string(message), key), v)
}

// Leave space for the encrypted file references within the 1.5M base64url character envelope.
function fitArticle(article: Article): Article | null {
  const fits = (value: Article) => new TextEncoder().encode(JSON.stringify(value)).length <= 1000000
  if (fits(article)) return article
  // Thousands of long tracking URLs or individually styled words can dwarf the actual text.
  const simpler = {
    ...article,
    truncated: true,
    blocks: article.blocks.map((block) =>
      'runs' in block
        ? { ...block, runs: [{ text: block.runs.map((run) => run.text).join('') }] }
        : block,
    ),
  }
  return fits(simpler) ? simpler : null
}

export async function saveLink(p: Pairing, input: LinkPayload): Promise<{ partial: boolean }> {
  if (!p.pro && input.source) throw new ApiError(402, 'needs-pro')
  const link = p.pro ? input : textClip(input)
  if (!p.pro && input.article && !link.article && !link.text?.trim() && !link.selection?.trim())
    throw new ApiError(402, 'media-only')
  const mode = p.pro ? undefined : 'manual-text'
  const receivedAt = Date.now()
  const rich = link.clip === 'note' && !link.selection && link.article
  const article = rich && link.url.length <= 4096 && isArticle(rich) && fitArticle(rich)
  if (article) {
    const key = await decodePublicKey(p.publicKey)
    const media = !p.pro
      ? { article, parts: [], partial: false }
      : await collectMedia(article, link.url, !!link.source, async (bytes) => {
          const sealed = sodium.to_base64(
            sodium.crypto_box_seal(bytes, key),
            sodium.base64_variants.URLSAFE_NO_PADDING,
          )
          try {
            const { id } = await post('part', { sealed }, p.token)
            return typeof id === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
              ? id
              : null
          } catch (error) {
            if (error instanceof ApiError && [401, 402].includes(error.status)) throw error
            // A full media queue must not cost the user the article. The final save still
            // checks the pairing and plan and reports any submission failure.
            return null
          }
        })
    const body = JSON.stringify({
      v: 2,
      kind: 'link',
      clip: 'note',
      receivedAt,
      url: link.url,
      title: link.title,
      site: link.site,
      description: link.description,
      source: link.source,
      article: media.article,
    })
    const sealed = await seal(p.publicKey, body)
    await post('save', { sealed, parts: media.parts, mode }, p.token)
    return { partial: media.partial || !!article.truncated }
  }
  // The plain-text fallback must not silently turn an unreadable post into a blank note.
  const { article: _article, ...plain } = link
  const missing = missingContent(plain)
  if (missing) throw new ApiError(0, missing)
  const sealed = await seal(p.publicKey, linkPayload(plain, receivedAt))
  await post('save', { sealed, mode }, p.token)
  return { partial: !!rich }
}
