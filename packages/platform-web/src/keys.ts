import type { KeyStore, SecretStore } from '@fixnote/core'

/**
 * Browser key storage. A non-extractable AES-GCM key is created by WebCrypto and stored in
 * IndexedDB as a CryptoKey object: scripts can use it to encrypt and decrypt but can never read its
 * bytes. The recovery secret is stored only encrypted under that key.
 */
const DB = 'fixnote-keys'
const STORE = 'keys'
const RECORD = 'recovery-secret'

interface Stored {
  wrappingKey: CryptoKey
  iv: Uint8Array
  sealed: ArrayBuffer
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => {
      const db = req.result
      db.onclose = () => {
        if (dbPromise === opening) dbPromise = null
      }
      db.onversionchange = () => {
        db.close()
        if (dbPromise === opening) dbPromise = null
      }
      resolve(db)
    }
    req.onerror = () => {
      if (dbPromise === opening) dbPromise = null
      reject(req.error)
    }
  })
  dbPromise = opening
  return opening
}

async function run<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb()
  return await new Promise<T>((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function loadRecord(record: string): Promise<Uint8Array | null> {
  const stored = await run<Stored | undefined>('readonly', (s) => s.get(record))
  if (!stored) return null
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: stored.iv as BufferSource },
    stored.wrappingKey,
    stored.sealed,
  )
  return new Uint8Array(plain)
}

async function saveRecord(record: string, secret: Uint8Array) {
  const wrappingKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    wrappingKey,
    secret as BufferSource,
  )
  await run('readwrite', (s) => s.put({ wrappingKey, iv, sealed } satisfies Stored, record))
}

export const webKeyStore: KeyStore = {
  load: () => loadRecord(RECORD),
  save: (secret) => saveRecord(RECORD, secret),
  clear: async () => {
    await run('readwrite', (s) => s.delete(RECORD))
  },
}

/** Other secrets (an LLM API key), sealed the same way. */
export const webSecretStore: SecretStore = {
  get: async (name) => {
    const bytes = await loadRecord(`secret:${name}`)
    return bytes ? new TextDecoder().decode(bytes) : null
  },
  set: (name, value) => saveRecord(`secret:${name}`, new TextEncoder().encode(value)),
  delete: async (name) => {
    await run('readwrite', (s) => s.delete(`secret:${name}`))
  },
}
