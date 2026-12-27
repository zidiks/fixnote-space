import {
  type Attachments,
  type BlobStore,
  cryptoReady,
  deriveKeys,
  type KeyStore,
  makeKeyCheck,
  type NotesRepo,
  newRecoverySecret,
  publicKeyB64,
  type SqlDriver,
  verifyKeyCheck,
} from '@fixnote/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountBackend, Session, UserKeysRow } from './backend'

vi.mock('../shared/projector', () => ({
  projector: null,
}))

vi.mock('../comments/store', () => ({
  refreshCommentEvents: vi.fn(async () => undefined),
  useCommentAlerts: {
    getState: () => ({ clear: vi.fn() }),
  },
}))

vi.mock('../privacy', () => ({
  clearProtectedDeviceKey: vi.fn(async () => undefined),
  detachProtectedFragments: vi.fn(async () => undefined),
  loadProtectedValues: vi.fn(async () => []),
  syncProtectedFragments: vi.fn(async () => undefined),
}))

import { initAccount, runSync, signOut, unbindDevice, useAccount } from './account'

function makeDb(initialKv: Record<string, string> = {}): {
  db: SqlDriver
  kv: Map<string, string>
} {
  const kv = new Map(Object.entries(initialKv))
  const db: SqlDriver = {
    async execute(sql, params = []) {
      const normalized = sql.trim().toUpperCase()
      if (normalized.startsWith('INSERT INTO KV')) {
        kv.set(String(params[0]), String(params[1]))
      } else if (normalized.startsWith('DELETE FROM KV')) {
        kv.delete(String(params[0]))
      }
      return { rowsAffected: 1 }
    },
    async query<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
      if (sql.includes('FROM kv WHERE key = ?')) {
        const value = kv.get(String(params[0]))
        return (value !== undefined ? [{ value }] : []) as T[]
      }
      if (sql.includes("FROM kv WHERE key = 'privacy.revision'")) {
        const value = kv.get('privacy.revision')
        return (value !== undefined ? [{ value }] : []) as T[]
      }
      if (sql.includes('COUNT(*)')) {
        return [{ n: 0, count: 0 }] as T[]
      }
      return [] as T[]
    },
    async transaction<T>(fn: (tx: SqlDriver) => Promise<T>): Promise<T> {
      return fn(db)
    },
    async close() {},
  }
  return { db, kv }
}

function makeKeyStore(initial: Uint8Array | null) {
  let value = initial
  const load = vi.fn(async () => value)
  const save = vi.fn(async (secret: Uint8Array) => {
    value = secret
  })
  const clear = vi.fn(async () => {
    value = null
  })
  const store: KeyStore = { load, save, clear }
  return { store, load, save, clear, current: () => value }
}

function makeBackend(
  session: Session | null,
  overrides: {
    getUserKeys?: () => Promise<UserKeysRow | null>
    createUserKeys?: (row: UserKeysRow) => Promise<void>
  } = {},
) {
  const createUserKeys = vi.fn(overrides.createUserKeys ?? (async () => undefined))
  const getUserKeys = vi.fn(overrides.getUserKeys ?? (async () => null))
  const backend = {
    getSession: vi.fn(async () => session),
    sendCode: vi.fn(async () => undefined),
    verifyCode: vi.fn(async () => {
      throw new Error('unused')
    }),
    signOut: vi.fn(async () => undefined),
    getUserKeys,
    createUserKeys,
    remote: {
      pull: vi.fn(async () => ({ folders: [], notes: [], cursor: 0, hasMore: false })),
      pushFolder: vi.fn(async () => ({ ok: true as const, version: 1, seq: 1 })),
      pushNote: vi.fn(async () => ({ ok: true as const, version: 1, seq: 1 })),
      pullNoteRevisions: vi.fn(async () => ({ revisions: [], cursor: 0, hasMore: false })),
      pushNoteRevision: vi.fn(async () => ({ ok: true as const, seq: 1 })),
      pullLinkFolders: vi.fn(async () => ({ folders: [], items: [], cursor: 0, hasMore: false })),
      pushLinkFolder: vi.fn(async () => ({ ok: true as const, version: 1, seq: 1 })),
      pushLinkFolderItem: vi.fn(async () => ({ ok: true as const, version: 1, seq: 1 })),
    },
    attachments: vi.fn(() => ({
      upload: vi.fn(async () => undefined),
      download: vi.fn(async () => null),
    })),
    shared: vi.fn(() => ({}) as never),
    subscribe: vi.fn(() => () => undefined),
    inbox: () => ({
      list: vi.fn(async () => []),
      remove: vi.fn(async () => undefined),
    }),
    pendingPairings: vi.fn(async () => []),
    plan: vi.fn(async () => ({ plan: 'pro' })),
    requireSession: vi.fn(),
  } as unknown as AccountBackend

  return { backend, getUserKeys, createUserKeys }
}

function makeDeps(backend: AccountBackend, db: SqlDriver, keyStore: KeyStore) {
  const blobs: BlobStore = {
    put: vi.fn(async () => undefined),
    get: vi.fn(async () => null),
    delete: vi.fn(async () => undefined),
  }
  const attachments = {
    pendingCount: vi.fn(async () => 0),
    uploadPending: vi.fn(async () => undefined),
    keepLocal: vi.fn(async () => undefined),
  } as unknown as Attachments
  const repo = {
    allContents: vi.fn(async () => []),
  } as unknown as NotesRepo
  return {
    backend,
    db,
    blobs,
    keyStore,
    attachments,
    repo,
    transcribe: vi.fn(async () => ''),
    onCaptured: vi.fn(),
    onRemoteChange: vi.fn(),
  }
}

describe('account user_keys recovery and unbindDevice', () => {
  beforeEach(async () => {
    await cryptoReady()
    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    vi.stubGlobal('navigator', { onLine: true, userAgent: 'Mozilla/5.0' })
    vi.stubGlobal('location', { reload: vi.fn() })
  })

  afterEach(async () => {
    await signOut().catch(() => undefined)
    vi.unstubAllGlobals()
  })

  it('publishes missing user_keys for an already-bound device on startup', async () => {
    const secret = newRecoverySecret()
    const expectedKeys = deriveKeys(secret)
    const { db } = makeDb({
      'account.owner': 'user-1',
      'account.email': 'lead.generator.pl@gmail.com',
    })
    const ks = makeKeyStore(secret)
    const { backend, createUserKeys } = makeBackend({
      userId: 'user-1',
      email: 'lead.generator.pl@gmail.com',
    })

    await initAccount(makeDeps(backend, db, ks.store))

    expect(useAccount.getState().phase).toBe('ready')
    expect(createUserKeys).toHaveBeenCalledTimes(1)
    const published = createUserKeys.mock.calls[0]?.[0]
    expect(published?.publicKey).toBe(publicKeyB64(expectedKeys))
    expect(published && verifyKeyCheck(expectedKeys, published.keyCheck)).toBe(true)
  })

  it('clears a stale keychain secret instead of reusing it for a brand-new account', async () => {
    const staleSecret = newRecoverySecret()
    const { db } = makeDb()
    const ks = makeKeyStore(staleSecret)
    const { backend, createUserKeys } = makeBackend({
      userId: 'user-2',
      email: 'fresh@example.com',
    })

    await initAccount(makeDeps(backend, db, ks.store))

    expect(useAccount.getState().phase).toBe('new-account')
    expect(ks.clear).toHaveBeenCalledTimes(1)
    expect(ks.current()).toBeNull()
    expect(createUserKeys).not.toHaveBeenCalled()
    expect(useAccount.getState().pendingSecret).not.toEqual(staleSecret)
  })

  it('publishes missing user_keys on the next sync after an offline startup', async () => {
    const secret = newRecoverySecret()
    const expectedKeys = deriveKeys(secret)
    const { db } = makeDb({
      'account.owner': 'user-1',
      'account.email': 'offline@example.com',
    })
    const ks = makeKeyStore(secret)
    let online = false
    const { backend, createUserKeys } = makeBackend(
      { userId: 'user-1', email: 'offline@example.com' },
      {
        getUserKeys: async () => {
          if (!online) throw new TypeError('Failed to fetch')
          return null
        },
      },
    )

    await initAccount(makeDeps(backend, db, ks.store))
    // Let the initial startup sync attempt run while still offline.
    await new Promise((r) => setTimeout(r, 0))
    expect(useAccount.getState().phase).toBe('ready')
    expect(createUserKeys).not.toHaveBeenCalled()

    online = true
    await runSync()

    expect(createUserKeys).toHaveBeenCalledTimes(1)
    const published = createUserKeys.mock.calls[0]?.[0]
    expect(published?.publicKey).toBe(publicKeyB64(expectedKeys))
    expect(published && verifyKeyCheck(expectedKeys, published.keyCheck)).toBe(true)
  })

  it('asks for the recovery phrase if a concurrent publish used a different key', async () => {
    const localSecret = newRecoverySecret()
    const otherKeys = deriveKeys(newRecoverySecret())
    const { db } = makeDb({
      'account.owner': 'user-1',
      'account.email': 'race@example.com',
    })
    const ks = makeKeyStore(localSecret)
    let created = false
    const { backend } = makeBackend(
      { userId: 'user-1', email: 'race@example.com' },
      {
        getUserKeys: async () =>
          created
            ? { publicKey: publicKeyB64(otherKeys), keyCheck: makeKeyCheck(otherKeys) }
            : null,
        createUserKeys: async () => {
          created = true
          throw new Error('duplicate key value violates unique constraint')
        },
      },
    )

    await initAccount(makeDeps(backend, db, ks.store))

    expect(useAccount.getState().phase).toBe('needs-phrase')
    expect(ks.clear).toHaveBeenCalledTimes(1)
  })

  it('clears the key store when unbinding a device', async () => {
    const secret = newRecoverySecret()
    const { db, kv } = makeDb({
      'account.owner': 'user-1',
      'account.email': 'old@example.com',
    })
    const ks = makeKeyStore(secret)
    const { backend } = makeBackend(null)

    await initAccount(makeDeps(backend, db, ks.store))
    await unbindDevice()

    expect(ks.clear).toHaveBeenCalledTimes(1)
    expect(ks.current()).toBeNull()
    expect(kv.has('account.owner')).toBe(false)
    expect(kv.has('account.email')).toBe(false)
    expect(location.reload).toHaveBeenCalledTimes(1)
  })
})
