/**
 * End-to-end encryption. The server only ever sees ciphertext, wrapped keys and a public key.
 *
 * Secret: 16 random bytes, shown to the user once as a 12-word BIP39 recovery phrase.
 * Master key = BLAKE2b(secret). Subkeys are derived with crypto_kdf so each purpose has its own key.
 * Every push encrypts the note with a fresh data key (XChaCha20-Poly1305); the data key is wrapped
 * with the wrap key. Ciphertexts are bound to their row id (associated data), so the server cannot
 * swap one note's content into another.
 */
import { entropyToMnemonic, mnemonicToEntropy, validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { deflateSync, inflateSync } from 'fflate'
import sodium from 'libsodium-wrappers'

const VERSION = 'v1'
const VERSION_DEFLATE = 'v2'
const MAX_INFLATED_BYTES = 16 * 1024 * 1024
const KEY_CHECK_PLAINTEXT = 'fixnote-key-check-v1'

export interface AccountKeys {
  /** 16 bytes; the recovery phrase encodes exactly this. Keep it in the OS keychain only. */
  readonly secret: Uint8Array
  readonly wrapKey: Uint8Array
  readonly folderKey: Uint8Array
  readonly checkKey: Uint8Array
  /** Derives each shared link's key, so any device of the account can show or update the link. */
  readonly shareKey: Uint8Array
  readonly box: { publicKey: Uint8Array; privateKey: Uint8Array }
}

export class DecryptionError extends Error {
  constructor(what: string) {
    super(`Could not decrypt ${what}: wrong key or tampered data`)
    this.name = 'DecryptionError'
  }
}

/** libsodium loads a wasm module; await once before any other call. */
export async function cryptoReady(): Promise<void> {
  await sodium.ready
}

const b64 = (bytes: Uint8Array) =>
  sodium.to_base64(bytes, sodium.base64_variants.URLSAFE_NO_PADDING)
const unb64 = (text: string) => sodium.from_base64(text, sodium.base64_variants.URLSAFE_NO_PADDING)

function seal(key: Uint8Array, plaintext: Uint8Array, ad: string): string {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES)
  const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, ad, null, nonce, key)
  return `${VERSION}.${b64(nonce)}.${b64(ct)}`
}

function sealCompressed(key: Uint8Array, plaintext: Uint8Array, ad: string): string {
  const compressed = deflateSync(plaintext, { level: 6 })
  if (compressed.byteLength + 16 < plaintext.byteLength) {
    const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES)
    const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
      compressed,
      `${ad}:v2`,
      null,
      nonce,
      key,
    )
    return `${VERSION_DEFLATE}.${b64(nonce)}.${b64(ct)}`
  }
  return seal(key, plaintext, ad)
}

function open(key: Uint8Array, sealed: string, ad: string, what: string): Uint8Array {
  const parts = sealed.split('.')
  if (parts.length !== 3) throw new DecryptionError(what)
  const [version, nonce, ct] = parts
  if (version !== VERSION || !nonce || !ct) throw new DecryptionError(what)
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, unb64(ct), ad, unb64(nonce), key)
  } catch {
    throw new DecryptionError(what)
  }
}

function openCompressed(key: Uint8Array, sealed: string, ad: string, what: string): Uint8Array {
  const parts = sealed.split('.')
  if (parts.length !== 3) throw new DecryptionError(what)
  const [version, nonce, ct] = parts
  if (!nonce || !ct) throw new DecryptionError(what)
  if (version === VERSION) {
    try {
      return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        unb64(ct),
        ad,
        unb64(nonce),
        key,
      )
    } catch {
      throw new DecryptionError(what)
    }
  }
  if (version === VERSION_DEFLATE) {
    try {
      const compressed = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        unb64(ct),
        `${ad}:v2`,
        unb64(nonce),
        key,
      )
      const out = inflateSync(compressed)
      if (out.byteLength > MAX_INFLATED_BYTES) throw new DecryptionError(what)
      return out
    } catch {
      throw new DecryptionError(what)
    }
  }
  throw new DecryptionError(what)
}

// ── Recovery phrase ──────────────────────────────────────────────────────────

export function newRecoverySecret(): Uint8Array {
  return sodium.randombytes_buf(16)
}

export function secretToPhrase(secret: Uint8Array): string {
  return entropyToMnemonic(secret, wordlist)
}

/** Accepts any spacing, commas, line breaks and case. Returns null for an invalid phrase. */
export function phraseToSecret(input: string): Uint8Array | null {
  const phrase = input
    .normalize('NFKD')
    .toLowerCase()
    .split(/[\s,;.]+/)
    .filter(Boolean)
    .join(' ')
  if (phrase.split(' ').length !== 12 || !validateMnemonic(phrase, wordlist)) return null
  return mnemonicToEntropy(phrase, wordlist)
}

/** The BIP39 English list, for autocomplete while typing a phrase. */
export const PHRASE_WORDS: readonly string[] = wordlist

// ── Keys ─────────────────────────────────────────────────────────────────────

export function deriveKeys(secret: Uint8Array): AccountKeys {
  if (secret.length !== 16) throw new Error('Recovery secret must be 16 bytes')
  const master = sodium.crypto_generichash(32, secret, sodium.from_string('fixnote/master/v1'))
  const sub = (id: number, ctx: string) => sodium.crypto_kdf_derive_from_key(32, id, ctx, master)
  const box = sodium.crypto_box_seed_keypair(sub(4, 'fn_box__'))
  return {
    secret,
    wrapKey: sub(1, 'fn_wrap_'),
    folderKey: sub(2, 'fn_fold_'),
    checkKey: sub(3, 'fn_check'),
    shareKey: sub(5, 'fn_share'),
    box: { publicKey: box.publicKey, privateKey: box.privateKey },
  }
}

export function publicKeyB64(keys: AccountKeys): string {
  return b64(keys.box.publicKey)
}

/** Stored on the server so another device can tell a right phrase from a wrong one. */
export function makeKeyCheck(keys: AccountKeys): string {
  return seal(keys.checkKey, sodium.from_string(KEY_CHECK_PLAINTEXT), 'key-check')
}

export function verifyKeyCheck(keys: AccountKeys, check: string): boolean {
  try {
    return (
      sodium.to_string(open(keys.checkKey, check, 'key-check', 'key check')) === KEY_CHECK_PLAINTEXT
    )
  } catch {
    return false
  }
}

// ── Rows ─────────────────────────────────────────────────────────────────────

export interface SealedNote {
  wrappedKey: string
  ciphertext: string
}

export function encryptNote(keys: AccountKeys, noteId: string, plaintext: string): SealedNote {
  const dataKey = sodium.randombytes_buf(32)
  return {
    wrappedKey: seal(keys.wrapKey, dataKey, `dk:${noteId}`),
    ciphertext: seal(dataKey, sodium.from_string(plaintext), `note:${noteId}`),
  }
}

export function decryptNote(keys: AccountKeys, noteId: string, sealed: SealedNote): string {
  const dataKey = open(keys.wrapKey, sealed.wrappedKey, `dk:${noteId}`, `note ${noteId} key`)
  return sodium.to_string(open(dataKey, sealed.ciphertext, `note:${noteId}`, `note ${noteId}`))
}

/** Seals a personal note's revision content with a fresh data key bound to note + revision id. */
export function encryptNoteRevision(
  keys: AccountKeys,
  noteId: string,
  revisionId: string,
  plaintext: string,
): SealedNote {
  const dataKey = sodium.randombytes_buf(32)
  return {
    wrappedKey: seal(keys.wrapKey, dataKey, `rdk:${noteId}:${revisionId}`),
    ciphertext: sealCompressed(
      dataKey,
      sodium.from_string(plaintext),
      `rev:${noteId}:${revisionId}`,
    ),
  }
}

export function decryptNoteRevision(
  keys: AccountKeys,
  noteId: string,
  revisionId: string,
  sealed: SealedNote,
): string {
  const dataKey = open(
    keys.wrapKey,
    sealed.wrappedKey,
    `rdk:${noteId}:${revisionId}`,
    `revision ${revisionId} key`,
  )
  return sodium.to_string(
    openCompressed(
      dataKey,
      sealed.ciphertext,
      `rev:${noteId}:${revisionId}`,
      `revision ${revisionId}`,
    ),
  )
}

export function encryptFolderName(keys: AccountKeys, folderId: string, name: string): string {
  return seal(keys.folderKey, sodium.from_string(name), `folder:${folderId}`)
}

export function decryptFolderName(keys: AccountKeys, folderId: string, sealed: string): string {
  return sodium.to_string(open(keys.folderKey, sealed, `folder:${folderId}`, `folder ${folderId}`))
}

export function encryptLinkFolderName(keys: AccountKeys, folderId: string, name: string): string {
  return seal(keys.folderKey, sodium.from_string(name), `link-folder:${folderId}`)
}

export function decryptLinkFolderName(keys: AccountKeys, folderId: string, sealed: string): string {
  return sodium.to_string(
    open(keys.folderKey, sealed, `link-folder:${folderId}`, `link folder ${folderId}`),
  )
}

export interface ProtectedFragmentIdentity {
  readonly noteId: string
  readonly fragmentId: string
  readonly audience: 'personal' | 'members'
}

function fragmentAssociatedData(fragment: ProtectedFragmentIdentity): string {
  return JSON.stringify([
    'fixnote/protected-fragment/v1',
    fragment.noteId,
    fragment.fragmentId,
    fragment.audience,
  ])
}

/** Seal before persisting. The caller selects a personal key or the shared note's key. */
export function sealProtectedFragment(
  key: Uint8Array,
  fragment: ProtectedFragmentIdentity,
  markdown: string,
): string {
  return seal(key, sodium.from_string(markdown), fragmentAssociatedData(fragment))
}

/** The expected identity comes from the current note and reference, never from the payload. */
export function openProtectedFragment(
  key: Uint8Array,
  fragment: ProtectedFragmentIdentity,
  ciphertext: string,
): string {
  return sodium.to_string(
    open(key, ciphertext, fragmentAssociatedData(fragment), 'protected fragment'),
  )
}

// ── Attachments ──────────────────────────────────────────────────────────────

const ATTACHMENT_VERSION = 1

/** Repeated clips on any device of this account should name the same file. Never use a
 * page-supplied id (or expose the public file's digest as a storage path). */
export async function verifiedClipFileId(
  keys: AccountKeys,
  mime: string,
  bytes: Uint8Array<ArrayBuffer>,
  expectedDigest: string,
): Promise<string | null> {
  const digest = sodium.to_hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
  if (digest !== expectedDigest) return null
  const input = sodium.from_string(`clip-file:v1:${mime}:${digest}`)
  return `clip_${sodium.to_hex(sodium.crypto_generichash(16, input, keys.shareKey))}`
}

/**
 * An attachment as stored on the server: one opaque blob. A fresh data key per file, wrapped with
 * the account key; the type travels inside the ciphertext. Layout:
 * [version][2-byte wrapped-key length][wrapped key][nonce][ciphertext of (4-byte header length,
 * JSON header, bytes)], both parts bound to the attachment id.
 */
export function encryptAttachment(
  keys: AccountKeys,
  id: string,
  mime: string,
  bytes: Uint8Array,
): Uint8Array {
  return sealFile(keys.wrapKey, `ak:${id}`, id, mime, bytes)
}

export function decryptAttachment(
  keys: AccountKeys,
  id: string,
  blob: Uint8Array,
): { mime: string; bytes: Uint8Array } {
  return openFile(keys.wrapKey, `ak:${id}`, id, blob)
}

/**
 * A file of a shared note, for every member: the same layout as `encryptAttachment`, the data key
 * wrapped with the note key instead of the account key and bound to the note and the file.
 */
export function encryptSharedAttachment(
  noteKey: string,
  sharedId: string,
  id: string,
  mime: string,
  bytes: Uint8Array,
): Uint8Array {
  return sealFile(noteKeyBytes(noteKey), `sk:${sharedId}:${id}`, id, mime, bytes)
}

export function decryptSharedAttachment(
  noteKey: string,
  sharedId: string,
  id: string,
  blob: Uint8Array,
): { mime: string; bytes: Uint8Array } {
  return openFile(noteKeyBytes(noteKey), `sk:${sharedId}:${id}`, id, blob)
}

function sealFile(
  wrapKey: Uint8Array,
  wrapAd: string,
  id: string,
  mime: string,
  bytes: Uint8Array,
): Uint8Array {
  const dataKey = sodium.randombytes_buf(32)
  const wrapped = sodium.from_string(seal(wrapKey, dataKey, wrapAd))
  const header = sodium.from_string(JSON.stringify({ mime }))
  const plain = new Uint8Array(4 + header.length + bytes.length)
  new DataView(plain.buffer).setUint32(0, header.length)
  plain.set(header, 4)
  plain.set(bytes, 4 + header.length)
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES)
  const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    plain,
    `att:${id}`,
    null,
    nonce,
    dataKey,
  )
  const out = new Uint8Array(3 + wrapped.length + nonce.length + ct.length)
  out[0] = ATTACHMENT_VERSION
  new DataView(out.buffer).setUint16(1, wrapped.length)
  out.set(wrapped, 3)
  out.set(nonce, 3 + wrapped.length)
  out.set(ct, 3 + wrapped.length + nonce.length)
  return out
}

function openFile(
  wrapKey: Uint8Array,
  wrapAd: string,
  id: string,
  blob: Uint8Array,
): { mime: string; bytes: Uint8Array } {
  const what = `attachment ${id}`
  if (blob.length < 3 || blob[0] !== ATTACHMENT_VERSION) throw new DecryptionError(what)
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength)
  const wrappedLength = view.getUint16(1)
  const nonceLength = sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES
  if (blob.length < 3 + wrappedLength + nonceLength) throw new DecryptionError(what)
  const wrapped = sodium.to_string(blob.subarray(3, 3 + wrappedLength))
  const dataKey = open(wrapKey, wrapped, wrapAd, what)
  const nonce = blob.subarray(3 + wrappedLength, 3 + wrappedLength + nonceLength)
  let plain: Uint8Array
  try {
    plain = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      blob.subarray(3 + wrappedLength + nonceLength),
      `att:${id}`,
      nonce,
      dataKey,
    )
  } catch {
    throw new DecryptionError(what)
  }
  if (plain.length < 4) throw new DecryptionError(what)
  const headerLength = new DataView(plain.buffer, plain.byteOffset, plain.byteLength).getUint32(0)
  if (headerLength > plain.length - 4) throw new DecryptionError(what)
  let header: { mime?: string }
  try {
    header = JSON.parse(sodium.to_string(plain.subarray(4, 4 + headerLength))) as {
      mime?: string
    }
  } catch {
    throw new DecryptionError(what)
  }
  return {
    mime: typeof header?.mime === 'string' ? header.mime : 'application/octet-stream',
    bytes: plain.slice(4 + headerLength),
  }
}

// ── Adding a device ──────────────────────────────────────────────────────────

export interface PairingKeys {
  publicKey: string
  privateKey: Uint8Array
  raw: Uint8Array
}

/** One-time X25519 keys of a device waiting to be let in. */
export function newPairingKeys(): PairingKeys {
  const kp = sodium.crypto_box_keypair()
  return { publicKey: b64(kp.publicKey), privateKey: kp.privateKey, raw: kp.publicKey }
}

/**
 * Six digits both devices show for the same one-time key. If they differ, someone replaced the
 * key on the way; the user must not approve.
 */
export function pairingCode(publicKey: string): string {
  const hash = sodium.crypto_generichash(8, unb64(publicKey), sodium.from_string('fixnote-pairing'))
  const n = new DataView(hash.buffer, hash.byteOffset, hash.byteLength).getUint32(0) % 1_000_000
  const digits = String(n).padStart(6, '0')
  return `${digits.slice(0, 3)} ${digits.slice(3)}`
}

/** The approving device seals the account secret to the new device's one-time key. */
export function sealSecretForDevice(secret: Uint8Array, publicKey: string): string {
  return b64(sodium.crypto_box_seal(secret, unb64(publicKey)))
}

export function openSecretFromDevice(sealed: string, keys: PairingKeys): Uint8Array {
  try {
    return sodium.crypto_box_seal_open(unb64(sealed), keys.raw, keys.privateKey)
  } catch {
    throw new DecryptionError('pairing secret')
  }
}

/** Seals a message to an account's public key, as capture channels do (for tests and dev tools). */
export function sealToPublicKey(publicKey: string, message: string): string {
  return b64(sodium.crypto_box_seal(sodium.from_string(message), unb64(publicKey)))
}

/** Opens a binary capture sealed to this account's public key. */
export function openSealedBytes(keys: AccountKeys, sealedB64: string): Uint8Array {
  try {
    return sodium.crypto_box_seal_open(unb64(sealedB64), keys.box.publicKey, keys.box.privateKey)
  } catch {
    throw new DecryptionError('sealed message')
  }
}

/** Opens a UTF-8 message sealed to this account, e.g. by the Telegram bot. */
export function openSealedBox(keys: AccountKeys, sealedB64: string): string {
  try {
    return sodium.to_string(openSealedBytes(keys, sealedB64))
  } catch {
    throw new DecryptionError('sealed message')
  }
}

// ── Shared links ─────────────────────────────────────────────────────────────
// A shared note is a copy sealed with a key that lives only in the link's #fragment, which the
// browser never sends to a server. The server stores the ciphertext under a random id.

/** 16 random bytes: the id a link is stored under. */
export function newShareId(): string {
  return b64(sodium.randombytes_buf(16))
}

/** The link's key for a share id, in link form (base64url). */
export function shareLinkKey(keys: AccountKeys, shareId: string): string {
  return b64(sodium.crypto_generichash(32, sodium.from_string(`share:${shareId}`), keys.shareKey))
}

export function sealShare(linkKey: string, shareId: string, plaintext: string): string {
  return seal(unb64(linkKey), sodium.from_string(plaintext), `share:${shareId}`)
}

export function openShare(linkKey: string, shareId: string, sealed: string): string {
  let key: Uint8Array
  try {
    key = unb64(linkKey)
  } catch {
    throw new DecryptionError('shared note')
  }
  if (key.length !== 32) throw new DecryptionError('shared note')
  return sodium.to_string(open(key, sealed, `share:${shareId}`, 'shared note'))
}

// ── Live editing ─────────────────────────────────────────────────────────────
// A room is one shared note edited live. Every message on the wire is sealed with the note's key,
// which only its members hold, so the relay (Supabase Realtime) sees ciphertext only.

/** One message for a room: nonce and ciphertext, bound to the room id. */
export function sealRoomMessage(key: Uint8Array, roomId: string, data: Uint8Array): Uint8Array {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES)
  const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    data,
    `room:${roomId}`,
    null,
    nonce,
    key,
  )
  const out = new Uint8Array(nonce.length + ct.length)
  out.set(nonce)
  out.set(ct, nonce.length)
  return out
}

/** The message, or null when it was not sealed with this room's key (or was tampered with). */
export function openRoomMessage(
  key: Uint8Array,
  roomId: string,
  sealed: Uint8Array,
): Uint8Array | null {
  const n = sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES
  if (sealed.length <= n) return null
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      sealed.subarray(n),
      `room:${roomId}`,
      sealed.subarray(0, n),
      key,
    )
  } catch {
    return null
  }
}

// ── Shared notes ─────────────────────────────────────────────────────────────
// A shared note has its own random key. Each member gets it sealed to their public key (so only
// they can open it); the note's Yjs state and its live-editing messages are sealed with it.

/** A new shared note's key (base64url). */
export function newNoteKey(): string {
  return b64(sodium.randombytes_buf(32))
}

/** The raw bytes of a shared note's key, e.g. for its live-editing room. */
export function noteKeyBytes(noteKey: string): Uint8Array {
  return unb64(noteKey)
}

/** A shared note's Yjs state, sealed for the server, bound to the note's id. */
export function sealSharedState(noteKey: string, sharedId: string, state: Uint8Array): string {
  return seal(unb64(noteKey), state, `shared:${sharedId}`)
}

export function openSharedState(noteKey: string, sharedId: string, sealed: string): Uint8Array {
  return open(unb64(noteKey), sealed, `shared:${sharedId}`, 'shared note')
}

/** A shared note's revision Markdown sealed with the note key, bound to note + revision id. */
export function sealSharedRevision(
  noteKey: string,
  sharedId: string,
  revisionId: string,
  plaintext: string,
): string {
  return sealCompressed(
    unb64(noteKey),
    sodium.from_string(plaintext),
    `srev:${sharedId}:${revisionId}`,
  )
}

export function openSharedRevision(
  noteKey: string,
  sharedId: string,
  revisionId: string,
  sealed: string,
): string {
  return sodium.to_string(
    openCompressed(unb64(noteKey), sealed, `srev:${sharedId}:${revisionId}`, 'shared revision'),
  )
}

// ── Shared folders ───────────────────────────────────────────────────────────
// A shared folder has its own key (sealed to each member like a note key). It seals the folder's
// name and the key of each note in the folder, so a member reads every note with one key.

/** A shared folder's name, sealed with the folder key, bound to the folder's owner-side id. */
export function sealFolderShareName(folderKey: string, originId: string, name: string): string {
  return seal(unb64(folderKey), sodium.from_string(name), `folder-name:${originId}`)
}

export function openFolderShareName(folderKey: string, originId: string, sealed: string): string {
  return sodium.to_string(
    open(unb64(folderKey), sealed, `folder-name:${originId}`, 'shared folder name'),
  )
}

/** Wraps a shared note/folder key for the owner with the account's symmetric wrapKey (server cannot forge). */
export function sealOwnerKey(keys: AccountKeys, originId: string, sharedKey: string): string {
  return seal(keys.wrapKey, unb64(sharedKey), `owner-key:${originId}`)
}

/** Opens an owner-wrapped key (v1 symmetric, authentic) or falls back to legacy crypto_box_seal. */
export function openOwnerOrBoxKey(
  keys: AccountKeys,
  originId: string,
  wrappedKey: string,
): { key: string; authentic: boolean } {
  if (wrappedKey.startsWith(`${VERSION}.`)) {
    return {
      key: b64(open(keys.wrapKey, wrappedKey, `owner-key:${originId}`, 'owner shared key')),
      authentic: true,
    }
  }
  return { key: openSealedBox(keys, wrappedKey), authentic: false }
}

/** A note's key sealed with its shared folder's key (bound to noteId when provided). */
export function sealKeyForFolder(
  folderKey: string,
  folderId: string,
  noteKey: string,
  noteId?: string,
): string {
  const ad = noteId ? `folder-key:${folderId}:${noteId}` : `folder-key:${folderId}`
  return seal(unb64(folderKey), unb64(noteKey), ad)
}

export function openKeyFromFolder(
  folderKey: string,
  folderId: string,
  sealed: string,
  noteId?: string,
): string {
  const fk = unb64(folderKey)
  if (noteId) {
    try {
      return b64(open(fk, sealed, `folder-key:${folderId}:${noteId}`, 'folder note key'))
    } catch {
      // Legacy ciphertexts created before note-id AAD binding fall back to folder-only AAD.
    }
  }
  return b64(open(fk, sealed, `folder-key:${folderId}`, 'folder note key'))
}
