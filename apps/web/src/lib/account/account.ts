import {
  type AccountKeys,
  type AttachmentRemote,
  type AttachmentSource,
  type Attachments,
  accountSource,
  anySource,
  attachmentIds,
  type BlobStore,
  type CapturedLink,
  cryptoReady,
  deriveKeys,
  forgetLocalNotes,
  importInbox,
  type KeyStore,
  makeKeyCheck,
  type NotesRepo,
  newPairingKeys,
  newRecoverySecret,
  openSecretFromDevice,
  type PairingKeys,
  pairingCode,
  phraseToSecret,
  publicKeyB64,
  SharedNotes,
  type SharedSyncReport,
  type SqlDriver,
  SyncEngine,
  sealSecretForDevice,
  unsyncedChanges,
  verifyKeyCheck,
} from '@fixnote/core'
import { i18n } from '@fixnote/i18n'
import { toast } from 'sonner'
import { create } from 'zustand'
import { captureError, track } from '../analytics'
import { refreshCommentEvents, useCommentAlerts } from '../comments/store'
import { conflictHeading } from '../conflict'
import { paid, paymentPending, paymentStarted, showPaymentDialog } from '../payment'
import { isProRequired, toPlanInfo, usePlan } from '../plan'
import {
  clearProtectedDeviceKey,
  detachProtectedFragments,
  loadProtectedValues,
  syncProtectedFragments,
} from '../privacy'
import type { AccountBackend, PairingRequest, Session } from './backend'

export type Phase =
  | 'disabled' // no backend configured in this build
  | 'loading'
  | 'signed-out'
  | 'code-sent'
  | 'new-account' // show the freshly generated phrase
  | 'confirm-phrase' // user re-types a few words
  | 'needs-phrase' // account exists, this device has no key yet
  | 'wrong-account' // local notes belong to another account
  | 'ready'

/** 'free': signed in on Free, so this device only downloads (sync is part of Pro). */
export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error' | 'free'

interface AccountState {
  phase: Phase
  email: string
  /**
   * The account this device's notes belong to, signed in or not ('' when the device is not bound
   * to any). Another account can sign in only after the device is unbound (`unbindDevice`).
   */
  ownerEmail: string
  /** Only while creating an account: the secret behind the phrase on screen. */
  pendingSecret: Uint8Array | null
  sync: { status: SyncStatus; lastSyncedAt: number | null; error: string | null; pending: number }
  /** This device waits for another one to let it in; `code` must match on both screens. */
  pairing: { code: string; status: 'waiting' | 'expired' } | null
  /** Other devices asking this one to let them in. */
  pairingRequests: (PairingRequest & { code: string })[]
  /** Shared notes this account is invited to and has not answered yet. */
  invites: string[]
}

export const useAccount = create<AccountState>()(() => ({
  phase: 'loading',
  email: '',
  ownerEmail: '',
  pendingSecret: null,
  sync: { status: 'idle', lastSyncedAt: null, error: null, pending: 0 },
  pairing: null,
  pairingRequests: [],
  invites: [],
}))

const set = useAccount.setState
const setSync = (patch: Partial<AccountState['sync']>) =>
  set((s) => ({ sync: { ...s.sync, ...patch } }))

interface Deps {
  backend: AccountBackend | null
  db: SqlDriver
  /** The bytes of files, to remove them with the notes. */
  blobs: BlobStore
  keyStore: KeyStore
  attachments: Attachments
  repo: NotesRepo
  /** Speech to text for voice messages from capture channels; may fail (model unavailable). */
  transcribe: (audio: Blob) => Promise<string>
  /** Where a captured message goes (a new note, or today's note). */
  saveCaptured?: (content: string, receivedAt: number, channel: string) => Promise<void>
  /** A captured link (browser extension, or a bare URL sent to a bot): a placed link note. */
  saveLink?: (
    link: CapturedLink,
    receivedAt: number,
    channel: string,
    beforeWrite: () => Promise<void>,
  ) => Promise<void>
  /** Messages from Telegram became notes. */
  onCaptured: (count: number) => void
  /** Refresh UI queries after remote changes arrived. */
  onRemoteChange: () => void
  /** Sync kept a second version of notes changed in the same place on two devices. */
  onConflicts?: (count: number) => void
}

const sharedListeners = new Set<(report: SharedSyncReport) => void>()

/** Calls back after each sync of shared notes (roles changed, access lost, …). */
export function onSharedSync(listener: (report: SharedSyncReport) => void): () => void {
  sharedListeners.add(listener)
  return () => sharedListeners.delete(listener)
}

let deps: Deps | null = null
let keys: AccountKeys | null = null

function clearKeysMemory() {
  if (!keys) return
  for (const val of Object.values(keys)) {
    if (val instanceof Uint8Array) val.fill(0)
  }
  keys = null
}
let session: Session | null = null
let engine: SyncEngine | null = null
let privacyRevision = '0'
let shared: SharedNotes | null = null
let stopWatching: (() => void) | null = null
let debounce: ReturnType<typeof setTimeout> | undefined
let debounceAt = 0
let firstRequestAt = 0
let laterTimer: ReturnType<typeof setTimeout> | undefined
let syncRunning = false
let syncQueued = false
let userKeysVerified = false

const OWNER = 'account.owner'
const OWNER_EMAIL = 'account.email'
const LOCAL_ONLY_KV = 'mode.localOnly'
/** Fast sync for Realtime pulses and structural mutations (folder CRUD, note moves/creation). */
export const FAST_SYNC_DELAY = 200
const SYNC_DELAY = 800
/** Maximum wait while continuous edits keep calling `requestSync`, so syncing is never starved. */
const MAX_SYNC_WAIT = 3500
/**
 * Changes from other devices arrive by themselves (Realtime), so a sync of its own is only a
 * safety net, and rarer still while the app is out of sight (tray, another tab); it catches up
 * when shown. Without Realtime the app asks every minute. Every sync is requests, log lines and
 * traffic on the server, times every open device.
 */
const SYNC_SAFETY = 10 * 60_000
const SYNC_POLL = 60_000
const SYNC_HIDDEN = 15 * 60_000
let lastSyncAt = 0
let live = false

async function kvGet(key: string): Promise<string | null> {
  const [row] = await need().db.query<{ value: string }>('SELECT value FROM kv WHERE key = ?', [
    key,
  ])
  return row?.value ?? null
}

async function kvSet(key: string, value: string) {
  await need().db.execute(
    'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    [key, value],
  )
}

async function kvDelete(key: string) {
  await need().db.execute('DELETE FROM kv WHERE key = ?', [key])
}

function need(): Deps {
  if (!deps) throw new Error('Account is not initialized')
  return deps
}

function backend(): AccountBackend {
  const b = need().backend
  if (!b) throw new Error('No sync backend configured')
  return b
}

const isOffline = (err: unknown) =>
  !navigator.onLine ||
  err instanceof TypeError ||
  /fetch|network|failed to fetch|load failed/i.test(
    err instanceof Error ? err.message : String(err),
  )

// ── Lifecycle ────────────────────────────────────────────────────────────────

export async function initAccount(d: Deps) {
  deps = d
  userKeysVerified = false
  if (!d.backend) {
    set({ phase: 'disabled' })
    return
  }
  await cryptoReady()
  // Respect desktop "Only on this device" immediately at boot, before initLlm finishes loading kv.
  localOnlyBoot =
    localOnly() ||
    (typeof window !== 'undefined' &&
      '__TAURI_INTERNALS__' in window &&
      (await kvGet(LOCAL_ONLY_KV).catch(() => null)) === 'on')
  if (localOnlyBoot) {
    if (await resumeOffline().catch(() => false)) return
    set({ phase: 'signed-out', ownerEmail: await boundEmail().catch(() => '') })
    return
  }
  try {
    const s = await d.backend.getSession()
    if (s) await resolveSession(s)
    else set({ phase: 'signed-out', ownerEmail: await boundEmail() })
  } catch {
    // Offline with a token that needs a refresh: the session is still stored, it just cannot be
    // checked now. The device's own account goes on (its key is on the device); sync waits for the
    // network, and a session that turns out to have ended signs out then (`checkSession`).
    if (await resumeOffline().catch(() => false)) return
    set({ phase: 'signed-out', ownerEmail: await boundEmail().catch(() => '') })
  }
}

/** Starts as the account this device is bound to, without the server. False when it cannot. */
async function resumeOffline(): Promise<boolean> {
  const owner = await kvGet(OWNER)
  if (!owner || !(await need().keyStore.load())) return false
  await resolveSession({ userId: owner, email: (await kvGet(OWNER_EMAIL)) ?? '' })
  return useAccount.getState().phase === 'ready'
}

/**
 * A request failed as if offline while the browser says it is online: perhaps the session ended
 * (its refresh token was refused) and supabase-js has no token to send. Then this device is signed
 * out, keeping its notes and key, as on a start without a session.
 */
async function checkSession() {
  if (!navigator.onLine || !session) return
  let s: Session | null
  try {
    s = await backend().getSession()
  } catch {
    return
  }
  if (s) return
  stopWatching?.()
  stopWatching = null
  clearTimeout(debounce)
  debounce = undefined
  debounceAt = 0
  firstRequestAt = 0
  clearTimeout(laterTimer)
  laterTimer = undefined
  engine = null
  shared = null
  clearKeysMemory()
  session = null
  userKeysVerified = false
  backend().requireSession?.(false)
  useCommentAlerts.getState().clear()
  set({
    phase: 'signed-out',
    email: '',
    sync: { status: 'idle', lastSyncedAt: null, error: null, pending: 0 },
    ownerEmail: await boundEmail(),
  })
}

/** The email of the account this device is bound to, or ''. */
async function boundEmail(): Promise<string> {
  return (await kvGet(OWNER)) ? ((await kvGet(OWNER_EMAIL)) ?? '') : ''
}

/**
 * Publishes `public_key` and `key_check` when the server row is missing. If another device
 * published the row concurrently, verifies that it matches `k`; transient network errors rethrow.
 */
async function publishMissingUserKeys(k: AccountKeys): Promise<boolean> {
  try {
    await backend().createUserKeys({ publicKey: publicKeyB64(k), keyCheck: makeKeyCheck(k) })
    return true
  } catch (err) {
    const existing = await backend()
      .getUserKeys()
      .catch(() => null)
    if (existing) return verifyKeyCheck(k, existing.keyCheck)
    throw err
  }
}

/** Ensures a bound device's key is present on the server and matches `user_keys`. */
async function ensureBoundUserKeys(k: AccountKeys): Promise<boolean> {
  const row = await backend().getUserKeys()
  if (row) {
    if (!verifyKeyCheck(k, row.keyCheck)) return false
    userKeysVerified = true
    return true
  }
  const ok = await publishMissingUserKeys(k)
  if (ok) userKeysVerified = true
  return ok
}

async function lockForWrongKey() {
  stopWatching?.()
  stopWatching = null
  clearTimeout(debounce)
  debounce = undefined
  debounceAt = 0
  firstRequestAt = 0
  clearTimeout(laterTimer)
  laterTimer = undefined
  engine = null
  shared = null
  clearKeysMemory()
  userKeysVerified = false
  backend().requireSession?.(false)
  useCommentAlerts.getState().clear()
  await need()
    .keyStore.clear()
    .catch(() => undefined)
  set({
    phase: 'needs-phrase',
    sync: { status: 'idle', lastSyncedAt: null, error: null, pending: 0 },
  })
}

/** After sign-in (or on start with a stored session): decide which step the user is at. */
async function resolveSession(s: Session) {
  session = s
  userKeysVerified = false
  set({ email: s.email })
  const owner = await kvGet(OWNER)
  if (owner && owner !== s.userId) {
    set({ phase: 'wrong-account', ownerEmail: (await kvGet(OWNER_EMAIL)) ?? '' })
    return
  }
  const stored = await need()
    .keyStore.load()
    .catch(() => null)
  if (stored) {
    const k = deriveKeys(stored)
    const boundToThisAccount = owner === s.userId
    if (!isLocalOnlyMode()) {
      try {
        const row = await backend().getUserKeys()
        if (row) {
          if (!verifyKeyCheck(k, row.keyCheck)) {
            // The account's keys changed elsewhere; the stored secret no longer opens anything.
            await need().keyStore.clear()
            set({ phase: 'needs-phrase' })
            return
          }
          userKeysVerified = true
        } else if (boundToThisAccount) {
          // Device is already bound to this account and encrypting with `k`, but its server
          // `user_keys` row is missing. Publish it now so invites and other devices work.
          const ok = await publishMissingUserKeys(k)
          if (!ok) {
            await need().keyStore.clear()
            set({ phase: 'needs-phrase' })
            return
          }
          userKeysVerified = true
        } else {
          // Stale secret left in the key store (e.g. OS keychain after DB wipe / unbind) for a
          // brand-new account: never reuse another account's key.
          await need()
            .keyStore.clear()
            .catch(() => undefined)
          set({ phase: 'new-account', pendingSecret: newRecoverySecret() })
          return
        }
      } catch (err) {
        // Offline start: only trust an already-bound device's key (and verify/publish on sync).
        if (!boundToThisAccount) throw err
      }
    }
    await becomeReady(k)
    return
  }
  if (isLocalOnlyMode()) {
    set({ phase: 'signed-out', ownerEmail: await boundEmail().catch(() => '') })
    return
  }
  const row = await backend().getUserKeys()
  if (row) set({ phase: 'needs-phrase' })
  else set({ phase: 'new-account', pendingSecret: newRecoverySecret() })
}

async function becomeReady(k: AccountKeys) {
  keys = k
  if (session) {
    await kvSet(OWNER, session.userId)
    await kvSet(OWNER_EMAIL, session.email)
    set({ ownerEmail: session.email })
  }
  engine = new SyncEngine(need().db, backend().remote, k, {
    conflictHeading,
    readProtectedValues: loadProtectedValues,
  })
  // Lazily load the ProseMirror/Yjs projector so NoteView/editor stays code-split at startup.
  const sharedProjector = session ? (await import('../shared/projector')).projector : null
  shared =
    session && sharedProjector
      ? new SharedNotes({
          db: need().db,
          repo: need().repo,
          keys: k,
          remote: backend().shared(session.userId),
          projector: sharedProjector,
          userId: session.userId,
          detachProtected: (sharedId, content) =>
            detachProtectedFragments(need().db, sharedId, content),
          readProtectedValues: loadProtectedValues,
        })
      : null
  backend().requireSession?.(Boolean(session))
  set({ phase: 'ready', pendingSecret: null })
  if (isLocalOnlyMode()) {
    setSync({ status: 'idle', error: null })
    return
  }
  startWatching()
  // The plan first, so a Free account does not try to push.
  void refreshPlan(true).then(runSync)
}

function startWatching() {
  stopWatching?.()
  if (isLocalOnlyMode()) return
  live = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const schedule = (delayOverride?: number) => {
    clearTimeout(timer)
    if (stopped || isLocalOnlyMode()) return
    const every = document.hidden ? SYNC_HIDDEN : live ? SYNC_SAFETY : SYNC_POLL
    const wait = delayOverride ?? Math.max(10_000, every - (Date.now() - lastSyncAt))
    timer = setTimeout(() => {
      if (stopped || isLocalOnlyMode()) return
      const currentEvery = document.hidden ? SYNC_HIDDEN : live ? SYNC_SAFETY : SYNC_POLL
      if (Date.now() - lastSyncAt >= currentEvery) {
        requestSync()
        schedule(currentEvery)
        return
      }
      schedule()
    }, wait)
  }
  const unsubscribe = session
    ? backend().subscribe(
        session.userId,
        () => requestSync(FAST_SYNC_DELAY),
        (on) => {
          // Back after a break: what was missed meanwhile.
          if (on && !live) requestSync(FAST_SYNC_DELAY)
          live = on
          schedule()
        },
      )
    : () => undefined
  schedule()
  const online = () => {
    if (!isLocalOnlyMode()) requestSync()
  }
  const shown = () => {
    if (isLocalOnlyMode()) return
    if (!document.hidden && Date.now() - lastSyncAt >= SYNC_POLL) requestSync()
    schedule()
  }
  const focused = () => {
    if (!isLocalOnlyMode() && !document.hidden && Date.now() - lastSyncAt >= SYNC_POLL)
      requestSync()
  }
  window.addEventListener('online', online)
  window.addEventListener('focus', focused)
  document.addEventListener('visibilitychange', shown)
  stopWatching = () => {
    stopped = true
    unsubscribe()
    clearTimeout(timer)
    window.removeEventListener('online', online)
    window.removeEventListener('focus', focused)
    document.removeEventListener('visibilitychange', shown)
  }
}

// ── Sign-in steps ────────────────────────────────────────────────────────────

export async function sendCode(email: string) {
  await backend().sendCode(email.trim(), i18n.resolvedLanguage ?? 'en')
  set({ phase: 'code-sent', email: email.trim() })
}

export async function verifyCode(code: string) {
  const s = await backend().verifyCode(useAccount.getState().email, code.trim())
  await resolveSession(s)
}

/** Showing the recovery phrase: a code to the account's email first. */
export async function sendPhraseCode() {
  await backend().sendCheckCode(useAccount.getState().email, i18n.resolvedLanguage ?? 'en')
}

export async function checkPhraseCode(code: string): Promise<boolean> {
  return backend().checkCode(useAccount.getState().email, code.trim())
}

export function backToEmail() {
  set({ phase: 'signed-out' })
}

export function phraseSaved() {
  set({ phase: 'confirm-phrase' })
}

export function backToPhrase() {
  set({ phase: 'new-account' })
}

/** New account: publish the public key and key check, keep the secret on this device. */
export async function finishNewAccount() {
  const secret = useAccount.getState().pendingSecret
  if (!secret) throw new Error('No pending secret')
  const k = deriveKeys(secret)
  await backend().createUserKeys({ publicKey: publicKeyB64(k), keyCheck: makeKeyCheck(k) })
  await need().keyStore.save(secret)
  userKeysVerified = true
  await becomeReady(k)
}

/** Existing account on a new device. */
export async function unlockWithPhrase(phrase: string): Promise<'ok' | 'invalid' | 'wrong'> {
  const secret = phraseToSecret(phrase)
  if (!secret) return 'invalid'
  const k = deriveKeys(secret)
  const row = await backend().getUserKeys()
  if (!row || !verifyKeyCheck(k, row.keyCheck)) return 'wrong'
  await need().keyStore.save(secret)
  userKeysVerified = true
  await becomeReady(k)
  return 'ok'
}

// ── Adding a device without the phrase ───────────────────────────────────────

const PAIRING_POLL = 2000
const PAIRING_TTL = 10 * 60_000
let pairingRun = 0

/** A short name for this device (the other device's prompt, a live-editing cursor). */
export function deviceLabel(): string {
  const ua = navigator.userAgent
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad/.test(ua)
        ? 'iOS'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : ''
  const app =
    '__TAURI_INTERNALS__' in window
      ? 'Fixnote'
      : /Edg\//.test(ua)
        ? 'Edge'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Chrome\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : ''
  return [app, os].filter(Boolean).join(' · ')
}

/**
 * New device, signed in but without the key: ask a device that is set up to let it in. Resolves
 * when this device is unlocked, or when the request expired or was declined.
 */
export async function startPairing(): Promise<'ok' | 'expired' | 'cancelled'> {
  const run = ++pairingRun
  const k: PairingKeys = newPairingKeys()
  const id = await backend().createPairing(k.publicKey, deviceLabel())
  set({ pairing: { code: pairingCode(k.publicKey), status: 'waiting' } })
  const started = Date.now()
  try {
    while (run === pairingRun && Date.now() - started < PAIRING_TTL) {
      await new Promise((r) => setTimeout(r, PAIRING_POLL))
      if (run !== pairingRun) break
      const row = await backend().getPairing(id)
      if (!row) {
        // Declined on the other device (or expired and cleaned up).
        set({ pairing: { code: '', status: 'expired' } })
        return 'expired'
      }
      if (!row.sealedSecret) continue
      const secret = openSecretFromDevice(row.sealedSecret, k)
      const derived = deriveKeys(secret)
      const keysRow = await backend().getUserKeys()
      if (!keysRow || !verifyKeyCheck(derived, keysRow.keyCheck)) throw new Error('wrong key')
      await backend()
        .deletePairing(id)
        .catch(() => undefined)
      await need().keyStore.save(secret)
      set({ pairing: null })
      userKeysVerified = true
      await becomeReady(derived)
      return 'ok'
    }
  } catch (err) {
    set({ pairing: null })
    throw err
  }
  await backend()
    .deletePairing(id)
    .catch(() => undefined)
  if (run !== pairingRun) return 'cancelled'
  set({ pairing: { code: '', status: 'expired' } })
  return 'expired'
}

export function cancelPairing() {
  pairingRun++
  set({ pairing: null })
}

/** Set-up device: lets the asking device in by sealing the account secret to its one-time key. */
export async function approvePairing(request: PairingRequest) {
  if (!keys) throw new Error('Account is locked')
  await backend().approvePairing(request.id, sealSecretForDevice(keys.secret, request.ephemeralKey))
  set((s) => ({ pairingRequests: s.pairingRequests.filter((r) => r.id !== request.id) }))
}

export async function declinePairing(request: PairingRequest) {
  await backend().deletePairing(request.id)
  set((s) => ({ pairingRequests: s.pairingRequests.filter((r) => r.id !== request.id) }))
}

async function refreshPairingRequests() {
  const requests = await backend().pendingPairings()
  set({ pairingRequests: requests.map((r) => ({ ...r, code: pairingCode(r.ephemeralKey) })) })
}

/** Changes on this device the server does not have yet; tries a sync first when signed in. */
export async function unsyncedLocalChanges(): Promise<number> {
  if (engine) await runSync().catch(() => undefined)
  return unsyncedChanges(need().db)
}

/**
 * Unbinds the device from its account: the notes leave this device (the account keeps them,
 * encrypted), and any account can sign in afterwards. The app starts over.
 */
export async function unbindDevice() {
  await forgetLocalNotes(need().db, need().blobs)
  await clearProtectedDeviceKey()
  await import('../platform')
    .then((m) => m.platform.secrets.delete('llm-api-key'))
    .catch(() => undefined)
  try {
    localStorage.removeItem('fixnote.approvedApps')
  } catch {
    // Storage unavailable
  }
  await need()
    .keyStore.clear()
    .catch(() => undefined)
  clearKeysMemory()
  set({ pairingRequests: [] })
  await kvDelete(OWNER)
  await kvDelete(OWNER_EMAIL)
  location.reload()
}

/** Sends a sign-in code to the account the device is bound to (signing out another one first). */
export async function signInAsOwner() {
  const owner = useAccount.getState().ownerEmail
  if (useAccount.getState().phase === 'wrong-account') await signOut()
  if (owner) await sendCode(owner)
}

/** Signs out. The notes stay on this device, which stays bound to the account. */
export async function signOut() {
  cancelPairing()
  stopWatching?.()
  stopWatching = null
  clearTimeout(debounce)
  debounce = undefined
  debounceAt = 0
  firstRequestAt = 0
  clearTimeout(laterTimer)
  laterTimer = undefined
  engine = null
  shared = null
  clearKeysMemory()
  session = null
  userKeysVerified = false
  backend().requireSession?.(false)
  await need()
    .keyStore.clear()
    .catch(() => undefined)
  await backend().signOut()
  usePlan.setState({ info: null })
  useCommentAlerts.getState().clear()
  planFetchedAt = 0
  set({
    phase: 'signed-out',
    email: '',
    pendingSecret: null,
    pairingRequests: [],
    sync: { status: 'idle', lastSyncedAt: null, error: null, pending: 0 },
    invites: [],
    ownerEmail: await boundEmail(),
  })
}

/** The unlocked account's recovery secret, for "show recovery phrase". */
export function currentSecret(): Uint8Array | null {
  return keys?.secret ?? null
}

// ── Sync ─────────────────────────────────────────────────────────────────────

let localOnly: () => boolean = () => false
let localOnlyBoot = false
const isLocalOnlyMode = () => localOnly() || localOnlyBoot

/** The desktop "only on this device" switch (lives with the AI settings). */
export function setLocalOnlyCheck(check: () => boolean) {
  localOnly = check
}

/** Disconnects Realtime/sync immediately when entering local-only, and resumes on exit. */
export function onLocalOnlyChanged(on: boolean) {
  localOnlyBoot = on
  if (on) {
    stopWatching?.()
    stopWatching = null
    clearTimeout(debounce)
    debounce = undefined
    debounceAt = 0
    firstRequestAt = 0
    clearTimeout(laterTimer)
    laterTimer = undefined
    useCommentAlerts.getState().clear()
    setSync({ status: 'idle', error: null })
    return
  }
  if (engine) {
    startWatching()
    void refreshPlan(true).then(runSync)
  } else if (deps) {
    void initAccount(deps)
  }
}

/**
 * Syncs soon, batching bursts of edits. Earliest deadline wins so a slower background delay
 * (e.g. shared note typing pause) never pushes back an urgent Realtime pulse or folder/move sync,
 * and continuous edits flush within `MAX_SYNC_WAIT`.
 */
export function requestSync(delay = SYNC_DELAY) {
  if (!engine || isLocalOnlyMode()) return
  const now = Date.now()
  if (!firstRequestAt) firstRequestAt = now
  const maxDeadline = firstRequestAt + MAX_SYNC_WAIT
  const target = Math.min(now + delay, maxDeadline)
  // Never push an already-scheduled earlier sync further out.
  if (debounce !== undefined && debounceAt <= target) return
  clearTimeout(debounce)
  debounceAt = target
  const wait = Math.max(0, target - now)
  debounce = setTimeout(() => {
    debounce = undefined
    debounceAt = 0
    firstRequestAt = 0
    void runSync()
  }, wait)
}

/** Schedules a deferred follow-up sync (e.g. after undo grace period) without delaying active syncs. */
export function scheduleLaterSync(delay: number) {
  if (!engine || isLocalOnlyMode()) return
  clearTimeout(laterTimer)
  laterTimer = setTimeout(() => {
    laterTimer = undefined
    requestSync(FAST_SYNC_DELAY)
  }, delay)
}

const PLAN_EVERY = 5 * 60_000
let planFetchedAt = 0

/**
 * Asks the server for the account's plan (at most every few minutes unless `force`). Offline the
 * last known plan stays; signed out there is none.
 */
export async function refreshPlan(force = false) {
  if (isLocalOnlyMode()) return
  const b = deps?.backend
  if (!b || !session) {
    usePlan.setState({ info: null })
    return
  }
  if (!force && Date.now() - planFetchedAt < PLAN_EVERY) return
  planFetchedAt = Date.now()
  try {
    const info = toPlanInfo(await b.plan())
    usePlan.setState({ info })
    if (info.filesDeleteAt) void keepFilesHere()
  } catch {
    planFetchedAt = 0
  }
}

let keptFilesFor: string | null = null

/**
 * The server copy of the files is going (Free, never paid): fetch the ones this device does not
 * have, once per session, so every file the notes use stays on the device.
 */
async function keepFilesHere() {
  const source = attachmentSource()
  const d = deps
  if (!source || !d || !session || keptFilesFor === session.userId) return
  keptFilesFor = session.userId
  try {
    const ids = new Set((await d.repo.allContents()).flatMap(attachmentIds))
    await d.attachments.keepLocal([...ids], source)
  } catch {
    keptFilesFor = null
  }
}

/** Starts the free trial; Pro is on right away, and this device starts sending its notes. */
export async function startTrial() {
  await backend().startTrial()
  await refreshPlan(true)
  void runSync()
}

/**
 * Opens the payment page for Pro in the browser. From the desktop app (`app`), Suby sends the
 * browser back to a page that opens the app again (lib/payment.ts). While the payment may still
 * come through, the plan is read again whenever the app comes back to the front.
 */
export async function startCheckout(
  plan: 'month' | 'year',
  open: (url: string) => Promise<void>,
  app: boolean,
) {
  track('checkout_started')
  try {
    const url = await backend().checkout(plan, app)
    paymentStarted()
    if (url) {
      await open(url)
      track('checkout_opened')
    }
  } catch (err) {
    track('checkout_failed')
    captureError('billing', err, { handled: true, fingerprint: 'billing:checkout_failed' })
    throw err
  }
  await refreshPlan(true)
}

if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => {
    if (paymentPending() && !paid()) void refreshPlan(true)
  })
}

/**
 * Back from the payment page: `?billing=…` on the web, `fixnote://billing/…` in the desktop app.
 * A payment started here shows the dialog (checking, then the welcome); any other return only
 * reads the plan again.
 */
export function paymentReturned(result: 'success' | 'cancel') {
  if (paymentPending()) track(result === 'cancel' ? 'checkout_cancelled' : 'checkout_returned')
  if (result === 'cancel') {
    if (paymentPending()) toast(i18n.t('plan.canceledTitle'))
    return
  }
  if (paymentPending()) showPaymentDialog()
  for (const delay of [0, 1500, 5000]) setTimeout(() => void refreshPlan(true), delay)
}

export async function runSync() {
  const e = engine
  if (!e) return
  if (syncRunning) {
    syncQueued = true
    return
  }
  syncRunning = true
  try {
    do {
      syncQueued = false
      await runSyncOnce(e)
    } while (syncQueued && engine === e && !isLocalOnlyMode())
  } finally {
    syncRunning = false
  }
}

async function runSyncOnce(e: SyncEngine) {
  lastSyncAt = Date.now()
  // "Only on this device": nothing is sent or fetched, the account just stays signed in.
  if (isLocalOnlyMode()) {
    setSync({ status: 'idle', error: null })
    return
  }
  // Background retries shouldn't inflate the number of interruptions.
  const wasError = useAccount.getState().sync.status === 'error'
  setSync({ status: 'syncing' })
  // On Free this device only downloads; the server would refuse its changes anyway.
  const push = usePlan.getState().info?.plan !== 'free'
  try {
    if (!userKeysVerified && keys && session) {
      const ok = await ensureBoundUserKeys(keys)
      if (!ok) {
        await lockForWrongKey()
        return
      }
    }
    // A stale room permission or a missing file must not stop the membership pull.
    await syncProtectedFragments(need().db, push).catch(() => undefined)
    const report = await e.sync({ push })
    // Notes shared with other people: their own channel, merged as Yjs documents.
    const sharedReport = shared ? await shared.sync() : null
    let sharedChanged = false
    if (sharedReport) {
      const invites = sharedReport.invites
      const invitesChanged = invites.join() !== useAccount.getState().invites.join()
      if (invitesChanged) set({ invites })
      for (const listener of sharedListeners) listener(sharedReport)
      sharedChanged = Boolean(
        sharedReport.added.length ||
          sharedReport.removed.length ||
          sharedReport.roles.length ||
          sharedReport.folders ||
          sharedReport.pulled ||
          sharedReport.linked ||
          invitesChanged,
      )
    }
    const coreChanged = Boolean(
      report.pulled ||
        report.merged ||
        report.conflictCopies ||
        report.dailiesMerged ||
        sharedChanged,
    )
    // Refresh UI immediately once local SQLite has the synced notes/folders, without waiting for
    // slower background calls (pairing, comment events, capture inbox, attachment uploads).
    if (coreChanged) need().onRemoteChange()
    if (report.conflictCopies) need().onConflicts?.(report.conflictCopies)
    if (sharedReport?.hasPending) requestSync(FAST_SYNC_DELAY)
    const [privacy] = await need().db.query<{ value: string }>(
      "SELECT value FROM kv WHERE key = 'privacy.revision'",
    )
    if (privacy && privacy.value !== privacyRevision) {
      privacyRevision = privacy.value
      const { refreshAfterProtection } = await import('../assistant/assistant')
      await refreshAfterProtection().catch(() => undefined)
    }
    await refreshPairingRequests().catch(() => undefined)
    await refreshCommentEvents(shared).catch(() => undefined)
    // Images go after the notes that use them; another device fetches them when shown.
    const sync = attachmentSync()
    if (sync) {
      // Messages sent to the bot become notes here, then go up with the next sync.
      const d = need()
      const captured = await importInbox({
        db: d.db,
        keys: sync.keys,
        remote: backend().inbox(),
        repo: d.repo,
        attachments: d.attachments,
        transcribe: d.transcribe,
        ...(d.saveCaptured ? { save: d.saveCaptured } : {}),
        ...(d.saveLink ? { saveLink: d.saveLink } : {}),
      })
      if (captured.imported) {
        d.onCaptured(captured.imported)
        d.onRemoteChange()
        requestSync(FAST_SYNC_DELAY)
      }
      if (push) await d.attachments.uploadPending(sync.keys, sync.remote)
      // Files of shared notes go up under the note for every member, on any plan of one's own.
      if (shared) await shared.pushFiles(d.attachments).catch(() => 0)
    }
    void refreshPlan()
    setSync({
      status: push ? 'idle' : 'free',
      lastSyncedAt: Date.now(),
      error: null,
      pending: (await e.pendingCount()) + (await need().attachments.pendingCount()),
    })
    if (wasError) track('sync_recovered')
  } catch (err) {
    if (isProRequired(err)) {
      // Pro ended since the plan was last read: from now on this device only downloads.
      await refreshPlan(true)
      setSync({ status: 'free', error: null, pending: await e.pendingCount().catch(() => 0) })
      return
    }
    const offline = isOffline(err)
    if (!offline && !wasError) {
      track('sync_failed')
      captureError('sync', err, { handled: true, fingerprint: 'sync:failed' })
    }
    setSync({
      status: offline ? 'offline' : 'error',
      error: err instanceof Error ? err.message : String(err),
      pending: await e.pendingCount().catch(() => 0),
    })
    if (offline) await checkSession()
  }
}

/** Capture channel settings (Telegram), when signed in and unlocked. */
/** Settings → Billing: the subscription through the server, when signed in. */
export function billingApi() {
  return session ? (deps?.backend?.billing ?? null) : null
}

/** The server as the signed-in account, also while this device is locked; null when signed out. */
export function sessionBackend() {
  return session ? (deps?.backend ?? null) : null
}

export function captureBackend() {
  return engine ? (deps?.backend ?? null) : null
}

/** Keys and storage for attachments, when signed in and unlocked. */
/**
 * Where a file this device lacks is fetched from: the account's own copy, else the copy under a
 * shared note that uses it (sealed with the note key). Undefined when signed out or locked.
 */
export function attachmentSource(): AttachmentSource | undefined {
  if (isLocalOnlyMode()) return undefined
  const sync = attachmentSync()
  if (!sync) return undefined
  return anySource(accountSource(sync.keys, sync.remote), shared?.fileSource())
}

export function attachmentSync(): { keys: AccountKeys; remote: AttachmentRemote } | undefined {
  if (isLocalOnlyMode()) return undefined
  const b = deps?.backend
  if (!b || !keys || !session || !engine) return undefined
  return { keys, remote: b.attachments(session.userId) }
}

/** Backend, keys and local files for shared links, when signed in and unlocked. */
export function shareContext() {
  if (isLocalOnlyMode()) return null
  const b = deps?.backend
  if (!b || !keys || !session || !engine) return null
  return { backend: b, keys, attachments: deps?.attachments as Attachments }
}

/** Shared notes and the backend for their live editing, when signed in and unlocked. */
export function sharedContext() {
  if (isLocalOnlyMode()) return null
  const b = deps?.backend
  if (!b || !keys || !session || !engine || !shared) return null
  return { backend: b, shared, userId: session.userId, email: session.email }
}

/**
 * Fetches cloud E2EE revision history for a note (shared or personal) on demand and merges it
 * into local SQLite. Fails softly offline or on older servers.
 */
export async function fetchCloudNoteHistory(
  noteId: string,
  sharedId: string | null,
): Promise<number> {
  if (isLocalOnlyMode() || !navigator.onLine) return 0
  try {
    if (sharedId && shared) return await shared.fetchRevisions(sharedId)
    if (engine) {
      const push = usePlan.getState().info?.plan !== 'free'
      return await engine.fetchRevisions(noteId, { push })
    }
  } catch {
    // Offline or older server without revision tables: local history still shows.
  }
  return 0
}

/** Reads a page for a link card or bookmark enrichment through the server, or null when signed out. */
export async function fetchPageViaServer(url: string, opts?: { includeBody?: boolean }) {
  if (isLocalOnlyMode()) return null
  const b = deps?.backend
  return b ? b.fetchPage(url, opts) : null
}

/** Endpoint for the assistant, or null when signed out / not configured. */
export async function chatTransport() {
  if (isLocalOnlyMode()) return null
  const b = deps?.backend
  return b ? b.chatTransport() : null
}
