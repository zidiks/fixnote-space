import { timingSafeEqual } from './auth.ts'

const MAX_SKEW_SEC = 300

function decodeBase64(b64: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i] as number)
  return btoa(bin)
}

function stripWebhookPrefix(secret: string): string {
  return secret
    .trim()
    .replace(/^v1,/, '')
    .replace(/^whsec_/, '')
}

/**
 * Verifies a Standard Webhooks / Svix signature (`webhook-*` for Supabase Auth Hooks or
 * `svix-*` for Resend Webhooks). Zero external dependencies.
 */
export async function verifyStandardWebhook(
  rawBody: string,
  headers: Headers,
  secret: string,
  nowMs = Date.now(),
): Promise<boolean> {
  const cleanedSecret = stripWebhookPrefix(secret)
  if (!cleanedSecret) return false

  const id = headers.get('webhook-id') ?? headers.get('svix-id') ?? ''
  const timestamp = headers.get('webhook-timestamp') ?? headers.get('svix-timestamp') ?? ''
  const signature = headers.get('webhook-signature') ?? headers.get('svix-signature') ?? ''
  if (!id || !timestamp || !signature) return false

  const tsSec = Number(timestamp)
  if (!Number.isFinite(tsSec) || Math.abs(Math.floor(nowMs / 1000) - tsSec) > MAX_SKEW_SEC) {
    return false
  }

  const keyBytes = decodeBase64(cleanedSecret)
  if (!keyBytes || keyBytes.length === 0) return false

  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`)
  const expected = encodeBase64(new Uint8Array(await crypto.subtle.sign('HMAC', key, signed)))

  // Signature header can list multiple space-separated entries like "v1,<b64> v1,<b64>".
  for (const part of signature.trim().split(/\s+/)) {
    const comma = part.indexOf(',')
    if (comma <= 0) continue
    const version = part.slice(0, comma)
    const sig = part.slice(comma + 1)
    if (version === 'v1' && timingSafeEqual(sig, expected)) return true
  }
  return false
}

/** Signs a payload using the Standard Webhooks v1 HMAC-SHA256 format (used in tests). */
export async function signStandardWebhook(
  rawBody: string,
  id: string,
  timestampSec: number,
  secret: string,
): Promise<string> {
  const keyBytes = decodeBase64(stripWebhookPrefix(secret))
  if (!keyBytes) throw new Error('Invalid webhook secret')
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signed = new TextEncoder().encode(`${id}.${timestampSec}.${rawBody}`)
  return `v1,${encodeBase64(new Uint8Array(await crypto.subtle.sign('HMAC', key, signed)))}`
}
