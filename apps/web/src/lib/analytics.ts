import { currentLanguage, releases } from '@fixnote/i18n'
import { create } from 'zustand'
import {
  type Action,
  type AppBrowser,
  type AppDeviceType,
  type AppLayout,
  type AppOs,
  type AppPlan,
  type AppTheme,
  type Batch,
  batchLimit,
  type ErrorArea,
  type ErrorFrame,
  type ErrorReport,
  errorBatchLimit,
  type Fields,
  isRandomId,
  type Metric,
  makeUuidV7,
  maxErrorFrames,
  repeatable,
  sanitizeErrorMessage,
  sanitizeStackFilename,
  validBatch,
  validErrorReport,
  validMetric,
  windowMs,
} from '../../../../supabase/functions/_shared/app-metrics'
import { env } from './env'

const choiceKey = 'fixnote.usage.v2'
const promptKey = `${choiceKey}.shown`
const journeyKey = 'fixnote.journey.v2'
const idleMs = 30 * 60 * 1000
/** PostHog `$session_id` sessions must finish within 24h of the UUIDv7 start timestamp. */
const maxSessionMs = 23 * 60 * 60 * 1000
const errorDedupeMs = 60 * 1000
const errorRateLimit = 10
const version = releases[0]?.version ?? '0.0.0'
const server = env.supabaseUrl
const endpoint =
  server &&
  (import.meta.env.PROD ||
    (import.meta.env.VITE_APP_METRICS_TEST === 'true' && server === 'https://stub.invalid'))
    ? `${server.replace(/\/$/, '')}/functions/v1/app-metrics`
    : null

function detectOs(): AppOs {
  if (typeof navigator === 'undefined') return 'unknown'
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  const raw =
    `${nav.userAgentData?.platform ?? ''} ${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase()
  if (/iphone|ipad|ipod/.test(raw)) return 'ios'
  if (/android/.test(raw)) return 'android'
  if (/mac|darwin/.test(raw)) return 'macos'
  if (/win/.test(raw)) return 'windows'
  if (/linux|x11/.test(raw)) return 'linux'
  return 'unknown'
}

const os: AppOs = detectOs()

function detectDeviceType(kind: Batch['platform']): AppDeviceType {
  if (kind === 'desktop') return 'desktop'
  if (os === 'ios' || os === 'android') {
    if (typeof window !== 'undefined' && window.innerWidth >= 768) return 'tablet'
    return 'mobile'
  }
  if (typeof window !== 'undefined' && window.innerWidth > 0) {
    if (window.innerWidth < 640) return 'mobile'
    if (window.innerWidth < 1024) return 'tablet'
  }
  return 'desktop'
}

function detectBrowser(kind: Batch['platform']): AppBrowser {
  if (kind === 'desktop') {
    if (os === 'windows') return 'webview2'
    if (os === 'macos' || os === 'linux') return 'webkit'
    return 'other'
  }
  if (typeof navigator === 'undefined') return 'other'
  const ua = (navigator.userAgent ?? '').toLowerCase()
  if (ua.includes('edg/')) return 'edge'
  if (ua.includes('firefox/') || ua.includes('fxios/')) return 'firefox'
  if (ua.includes('chrome/') || ua.includes('crios/') || ua.includes('chromium/')) return 'chrome'
  if (ua.includes('safari/')) return 'safari'
  return 'other'
}

function bucketViewport(): { viewport_w?: number; viewport_h?: number } {
  if (typeof window === 'undefined') return {}
  const round = (n: number) => Math.round(n / 100) * 100
  const w = round(window.innerWidth || 0)
  const h = round(window.innerHeight || 0)
  return {
    ...(w >= 200 && w <= 8000 ? { viewport_w: w } : {}),
    ...(h >= 200 && h <= 8000 ? { viewport_h: h } : {}),
  }
}

type Choice = 'allow' | 'decline' | 'unknown'
type State = { choice: Choice; available: boolean; enabled: boolean }
export const useAnalytics = create<State>()(() => ({
  choice: 'unknown',
  available: false,
  enabled: false,
}))
export const useAnalyticsEnabled = () => useAnalytics((s) => s.enabled)

// Seeing the question never changes consent. Settings remains available without an answer.
export function wasAnalyticsPromptShown() {
  try {
    return localStorage.getItem(promptKey) === '1'
  } catch {
    return false
  }
}

export function markAnalyticsPromptShown() {
  try {
    localStorage.setItem(promptKey, '1')
  } catch {}
}

function readChoice(): Choice {
  try {
    const value = localStorage.getItem(choiceKey)
    if (value === 'allow' || value === 'decline') return value
    // Permission to measure one session never permits joining visits.
    if (localStorage.getItem('fixnote.usage.v1') === 'decline') return 'decline'
  } catch {}
  return 'unknown'
}

function duration(ms: number): Fields['duration'] {
  if (ms < 1000) return 'under_1s'
  if (ms < 3000) return '1_3s'
  if (ms < 10000) return '3_10s'
  if (ms < 30000) return '10_30s'
  return 'over_30s'
}

// Measure only explicit operations. No activity listeners for keystrokes or pointer coordinates.
const operations = [
  ['gift_viewed', 'gift_ready', 'gift_unavailable'],
  ['send_code_clicked', 'code_sent', 'send_code_failed', 'email_invalid'],
  ['resend_code_clicked', 'code_resent', 'resend_code_failed'],
  ['verify_code_clicked', 'code_verified', 'verify_code_failed'],
  ['gift_claim_clicked', 'gift_claimed', 'gift_claim_failed'],
  ['ai_requested', 'ai_completed', 'ai_failed', 'ai_refused', 'ai_cancelled'],
  ['checkout_started', 'checkout_opened', 'checkout_failed'],
  ['mcp_setup_started', 'mcp_connected', 'mcp_failed'],
  ['capture_started', 'capture_linked', 'capture_failed'],
  ['voice_started', 'voice_completed', 'voice_failed', 'voice_cancelled'],
  ['call_started', 'call_completed', 'call_failed', 'call_cancelled'],
  ['import_started', 'import_completed', 'import_partial', 'import_failed'],
  ['export_started', 'export_saved', 'export_cancelled', 'export_failed'],
] as const satisfies readonly (readonly Action[])[]

let platform: Batch['platform'] = 'web'
let session = ''
let sessionStartedAt = 0
let journey = ''
let period = -1
let accountAlias = ''
let appMeta: { plan?: AppPlan; theme?: AppTheme; layout?: AppLayout } = {}
let pendingSiteVisitor: string | undefined
let arrival:
  | {
      name: 'landing_arrived' | 'desktop_arrived'
      handoff: string
      visitor?: string
      expires: number
    }
  | undefined
const handled = new Set<string>()
type LinkRequest = (signal: AbortSignal) => Promise<{ alias: string; period: number } | null>
let requestLink: LinkRequest | null = null
let linkController: AbortController | undefined
let linked = false
let retryAfter = 0
let last = 0
let seq = 0
let context: Fields = {}
let queue: Metric[] = []
let errorQueue: ErrorReport[] = []
let timer: ReturnType<typeof setTimeout> | undefined
let blocked = false
const pending = new Set<AbortController>()
const starts = new Map<Action, number>()
const previous = new Map<Action, number>()
const recentErrors = new Map<string, number>()
let errorWindowStart = 0
let errorWindowCount = 0

function resetJourney() {
  clearSession()
  journey = ''
  period = -1
  accountAlias = ''
  pendingSiteVisitor = undefined
  linked = false
  retryAfter = 0
  linkController?.abort()
  linkController = undefined
}

function forgetJourney() {
  resetJourney()
  try {
    localStorage.removeItem(journeyKey)
  } catch {}
}

// Only called with permission. Fixed UTC windows match the server so a device
// identifier cannot bridge consecutive rotations of an account alias.
function resumeJourney(current: number, preferred?: string) {
  period = current
  try {
    const [window, candidate] = (localStorage.getItem(journeyKey) ?? '').split(':')
    if (String(current) === window && isRandomId(candidate)) journey = candidate
  } catch {}
  if (!journey) {
    journey =
      preferred && isRandomId(preferred) && preferred !== session ? preferred : crypto.randomUUID()
    try {
      localStorage.setItem(journeyKey, `${current}:${journey}`)
    } catch {}
  }
}

function linkIfReady() {
  if (
    linked ||
    !journey ||
    !requestLink ||
    linkController ||
    Date.now() < retryAfter ||
    !useAnalytics.getState().enabled
  )
    return
  const controller = new AbortController()
  linkController = controller
  const timeout = setTimeout(() => controller.abort(), 8000)
  retryAfter = Date.now() + 60000
  void requestLink(controller.signal)
    .then((result) => {
      if (
        !result ||
        controller.signal.aborted ||
        period !== result.period ||
        period !== Math.floor(Date.now() / windowMs) ||
        !isRandomId(result.alias) ||
        !useAnalytics.getState().enabled ||
        !session
      )
        return
      linked = true
      accountAlias = result.alias
      enqueue('account_linked', { account_alias: result.alias })
    })
    .catch(() => {})
    .finally(() => {
      clearTimeout(timeout)
      if (linkController === controller) linkController = undefined
    })
}

/** Updates non-PII bounded app context (plan tier, theme, layout) attached to outgoing batches. */
export function setAnalyticsMeta(next: {
  plan?: AppPlan | undefined
  theme?: AppTheme | undefined
  layout?: AppLayout | undefined
}) {
  appMeta = {
    ...(next.plan ? { plan: next.plan } : {}),
    ...(next.theme ? { theme: next.theme } : {}),
    ...(next.layout ? { layout: next.layout } : {}),
  }
}

/** The authenticated lookup is separate from the event transport. It accepts no account parameter. */
export function setAnalyticsAccount(request: LinkRequest | null) {
  if (requestLink && !request) {
    flush()
    forgetJourney()
  }
  requestLink = request
  linkIfReady()
}

function acceptHandoff(
  name: 'landing_arrived' | 'desktop_arrived',
  handoff: string,
  visitor?: string,
) {
  if (!isRandomId(handoff) || handled.has(handoff) || readChoice() === 'decline') return
  if (handled.size >= 32) handled.clear()
  handled.add(handoff)
  const now = Date.now()
  arrival = {
    name,
    handoff,
    ...(visitor && isRandomId(visitor) && visitor !== handoff ? { visitor } : {}),
    expires: Math.min(now + idleMs, (Math.floor(now / windowMs) + 1) * windowMs - 1),
  }
  recordArrival()
}

function recordArrival() {
  if (!arrival || !useAnalytics.getState().enabled) return
  const { name, handoff, visitor, expires } = arrival
  arrival = undefined
  if (Date.now() > expires || (name === 'desktop_arrived') !== (platform === 'desktop')) return
  const now = Date.now()
  const current = Math.floor(now / windowMs)
  if (name === 'landing_arrived' && visitor && isRandomId(visitor)) {
    if (period !== current) {
      flush()
      resetJourney()
      resumeJourney(current, visitor)
    } else if (!journey) {
      resumeJourney(current, visitor)
    }
    if (visitor !== journey) {
      pendingSiteVisitor = visitor
    }
  }
  startIfNeeded(now)
  enqueue(name, { handoff })
}

export function takeLandingHandoff() {
  if (!location.hash.startsWith('#fn_visit=')) return
  const raw = location.hash.slice('#fn_visit='.length)
  history.replaceState(history.state, '', location.pathname + location.search)
  const [handoff, visitor] = raw.split('.')
  if (!handoff) return
  acceptHandoff('landing_arrived', handoff, visitor)
}

export function takeDesktopHandoff(id: string) {
  acceptHandoff('desktop_arrived', id)
}

export function makeDesktopHandoff() {
  if (platform !== 'web' || !useAnalytics.getState().enabled || readChoice() !== 'allow')
    return null
  startIfNeeded(Date.now())
  const handoff = crypto.randomUUID()
  enqueue('gift_open_app', { flow: 'gift', handoff })
  flush()
  return handoff
}

function clearSession() {
  clearTimeout(timer)
  timer = undefined
  queue = []
  errorQueue = []
  starts.clear()
  previous.clear()
  recentErrors.clear()
  errorWindowStart = 0
  errorWindowCount = 0
  session = ''
  sessionStartedAt = 0
  context = {}
  seq = 0
  last = 0
}

function syncConsent(available: boolean, choice = readChoice()) {
  if (blocked) choice = 'decline'
  const enabled = available && choice === 'allow'
  if (!enabled) {
    resetJourney()
    if (choice === 'decline' || useAnalytics.getState().enabled) {
      arrival = undefined
      if (choice !== 'allow') forgetJourney()
    }
    for (const controller of pending) controller.abort()
    pending.clear()
  }
  useAnalytics.setState({ available, choice, enabled })
  if (enabled) recordArrival()
}

export function chooseAnalytics(choice: 'allow' | 'decline') {
  const available = useAnalytics.getState().available
  if (choice === 'allow' && !available) return false
  try {
    localStorage.setItem(choiceKey, choice)
    if (readChoice() === choice) {
      blocked = false
      syncConsent(available, choice)
      return true
    }
  } catch {}
  // If the quota was exceeded, removing a stale grant can still succeed.
  try {
    localStorage.removeItem(choiceKey)
  } catch {}
  blocked = true
  syncConsent(available, 'decline')
  return false
}

function flush() {
  clearTimeout(timer)
  timer = undefined
  if (!endpoint || (!queue.length && !errorQueue.length) || !useAnalytics.getState().enabled) return
  if (readChoice() !== 'allow') {
    syncConsent(useAnalytics.getState().available)
    return
  }
  if (pending.size >= 3) return
  const eventsBatch = queue.splice(0, batchLimit)
  const errorsBatch = errorQueue.splice(0, errorBatchLimit)
  const includeAccount =
    accountAlias && accountAlias !== session && accountAlias !== journey ? accountAlias : undefined
  const includeSiteVisitor =
    pendingSiteVisitor &&
    pendingSiteVisitor !== session &&
    pendingSiteVisitor !== journey &&
    (includeAccount || eventsBatch.some((e) => e.name === 'account_linked'))
      ? pendingSiteVisitor
      : undefined
  if (includeSiteVisitor) pendingSiteVisitor = undefined
  const batch: Batch = {
    session,
    journey,
    platform,
    os,
    device_type: detectDeviceType(platform),
    browser: detectBrowser(platform),
    ...bucketViewport(),
    ...(appMeta.plan ? { plan: appMeta.plan } : {}),
    ...(appMeta.theme ? { theme: appMeta.theme } : {}),
    ...(appMeta.layout ? { layout: appMeta.layout } : {}),
    version,
    locale: currentLanguage(),
    ...(includeAccount ? { account: includeAccount } : {}),
    ...(includeSiteVisitor ? { site_visitor: includeSiteVisitor } : {}),
    events: eventsBatch,
    ...(errorsBatch.length ? { errors: errorsBatch } : {}),
  }
  if (!validBatch(batch)) return
  const controller = new AbortController()
  pending.add(controller)
  const timeout = setTimeout(() => controller.abort(), 10000)
  // Never use the authenticated Supabase client, durable queues, external SDKs or retries.
  void fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.supabaseAnonKey}` },
    body: JSON.stringify(batch),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    keepalive: true,
    signal: controller.signal,
  })
    .catch(() => {})
    .finally(() => {
      clearTimeout(timeout)
      pending.delete(controller)
      if ((queue.length || errorQueue.length) && timer === undefined) flush()
    })
}

function enqueue(name: Action, fields: Fields & Pick<Metric, 'handoff' | 'account_alias'>) {
  // Keep at most two waiting batches in RAM during a network stall.
  if (queue.length >= batchLimit * 2) return
  const event: Metric = { ...context, ...fields, name, seq: seq + 1 }
  if (!validMetric(event)) return
  seq++
  queue.push(event)
  if (queue.length >= batchLimit) flush()
  else timer ??= setTimeout(flush, 800)
}

function startIfNeeded(now: number) {
  const current = Math.floor(now / windowMs)
  if (period !== current) {
    flush()
    resetJourney()
    resumeJourney(current)
  }
  if (session && (now - last >= idleMs || now - sessionStartedAt >= maxSessionMs)) {
    flush()
    clearSession()
  }
  if (!session) {
    // Shift UUIDv7 timestamp back 2 s so small client/server clock skew still satisfies PostHog's
    // `$session_id` rule (session timestamp <= first event timestamp).
    session = makeUuidV7(now - 2000)
    sessionStartedAt = now
    enqueue('session_started', {})
  }
  last = now
  linkIfReady()
}

export function setGiftContext(channel: 'x_paid' | 'other', creative?: string | null) {
  if (!useAnalytics.getState().enabled) return
  startIfNeeded(Date.now())
  context = { channel }
  if (
    channel === 'x_paid' &&
    (creative === 'ny27_a' || creative === 'ny27_b' || creative === 'ny27_c')
  ) {
    context.creative = creative
  }
}

export function track(name: Action, fields: Fields = {}) {
  if (!useAnalytics.getState().enabled) return
  const now = Date.now()
  startIfNeeded(now)
  for (const [begin, ...end] of operations) {
    if (name === begin) starts.set(begin, now)
    else if ((end as Action[]).includes(name)) {
      const t = starts.get(begin)
      if (t !== undefined) fields = { ...fields, duration: duration(now - t) }
      starts.delete(begin)
    }
  }
  // An immediate repeat is a friction signal, not proof of frustration.
  const repeated = repeatable.find((action) => action === name)
  if (repeated) {
    const t = previous.get(repeated)
    if (t !== undefined && now - t < 10000) enqueue('action_repeated', { ...fields, repeated })
    previous.set(repeated, now)
  }
  enqueue(name, fields)
}

const V8_FRAME =
  /^\s*at\s+(?:async\s+)?(?:(.+?)\s+\()?((?:https?|tauri|file|blob|capacitor):\/\/.+?|\/.+?):(\d+):(\d+)\)?\s*$/
const SAFARI_FRAME =
  /^\s*(?:([^@\s]+)@)?((?:https?|tauri|file|blob|capacitor):\/\/.+?|\/.+?):(\d+):(\d+)\s*$/
const IN_APP_RE =
  /^(?:https:\/\/app\.fixnote\.space\/|https?:\/\/tauri\.localhost\/|tauri:\/\/localhost\/|https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/|\/?(?:assets|src)\/)/i

interface ParsedFrame {
  fn: string
  rawFilename: string
  lineno: number
  colno: number
}

function parseStackLines(stack: string): ParsedFrame[] {
  const frames: ParsedFrame[] = []
  for (const line of stack.split('\n')) {
    const m = V8_FRAME.exec(line) ?? SAFARI_FRAME.exec(line)
    if (!m) continue
    const fn = (m[1]?.trim() || '<anonymous>').slice(0, 120)
    const rawFilename = m[2]?.trim()
    const lineno = Number.parseInt(m[3] ?? '', 10)
    const colno = Number.parseInt(m[4] ?? '', 10)
    if (!rawFilename || !Number.isSafeInteger(lineno) || !Number.isSafeInteger(colno)) continue
    frames.push({ fn, rawFilename, lineno, colno })
  }
  return frames
}

function posthogChunkIdMap(): Map<string, string> {
  const map = new Map<string, string>()
  const raw = (globalThis as { _posthogChunkIds?: Record<string, string> })._posthogChunkIds
  if (!raw || typeof raw !== 'object') return map
  for (const [stack, chunkId] of Object.entries(raw)) {
    if (typeof chunkId !== 'string' || !/^[0-9a-f-]{8,64}$/i.test(chunkId)) continue
    for (const frame of parseStackLines(stack)) {
      map.set(frame.rawFilename, chunkId)
      map.set(sanitizeStackFilename(frame.rawFilename), chunkId)
    }
  }
  return map
}

function extractFrames(stack: string | undefined): ErrorFrame[] {
  if (!stack) return []
  const chunkIds = posthogChunkIdMap()
  const parsed = parseStackLines(stack).slice(0, maxErrorFrames)
  // PostHog Error Tracking expects frames ordered outermost → throwing frame (innermost last).
  return parsed.reverse().map((f) => {
    const filename = sanitizeStackFilename(f.rawFilename)
    const chunkId = chunkIds.get(f.rawFilename) ?? chunkIds.get(filename)
    const inApp = IN_APP_RE.test(filename) && !filename.includes('node_modules')
    return {
      function: f.fn,
      filename,
      lineno: f.lineno,
      colno: f.colno,
      ...(chunkId ? { chunk_id: chunkId } : {}),
      in_app: inApp,
    }
  })
}

function normalizeErrorType(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_$.-]/g, '').slice(0, 64)
  return cleaned && /^[A-Za-z]/.test(cleaned) ? cleaned : 'Error'
}

/**
 * Captures a sanitized technical error for PostHog Error Tracking when the user opted in.
 * Strips emails, tokens, OS user paths, URL queries/hashes and UUIDs; never sends note content.
 */
export function captureError(
  area: ErrorArea,
  err: unknown,
  opts?: { handled?: boolean; screen?: Fields['screen']; fingerprint?: string },
) {
  if (!useAnalytics.getState().enabled) return
  const now = Date.now()
  const errorObj = err instanceof Error ? err : null
  const type = normalizeErrorType(
    errorObj?.name ||
      (typeof err === 'object' && err && 'name' in err
        ? String((err as { name: unknown }).name)
        : 'Error'),
  )
  const rawMessage = errorObj
    ? errorObj.message
    : typeof err === 'string'
      ? err
      : err && typeof err === 'object' && 'message' in err
        ? String((err as { message: unknown }).message)
        : String(err ?? 'Unknown error')
  const message = sanitizeErrorMessage(rawMessage) || type
  const frames = extractFrames(errorObj?.stack)
  const top = frames.at(-1)
  const dedupeKey = `${area}|${opts?.fingerprint ?? ''}|${type}|${message}|${top?.filename ?? ''}:${top?.lineno ?? ''}`

  const report: ErrorReport = {
    type,
    message,
    area,
    handled: opts?.handled ?? true,
    ...(opts?.screen ? { screen: opts.screen } : {}),
    ...(opts?.fingerprint ? { fingerprint: opts.fingerprint } : {}),
    ...(frames.length ? { frames } : {}),
  }
  if (!validErrorReport(report)) return

  startIfNeeded(now)
  if (now - errorWindowStart >= errorDedupeMs) {
    errorWindowStart = now
    errorWindowCount = 0
  }
  if (errorWindowCount >= errorRateLimit) return
  const prev = recentErrors.get(dedupeKey)
  if (prev !== undefined && now - prev < errorDedupeMs) return
  if (recentErrors.size >= 64) recentErrors.clear()
  recentErrors.set(dedupeKey, now)

  if (errorQueue.length >= errorBatchLimit * 2) return
  errorWindowCount++
  errorQueue.push(report)
  if (errorQueue.length >= errorBatchLimit) flush()
  else timer ??= setTimeout(flush, 800)
}

/** Called only once the local-only preference is known. A mode change takes effect synchronously. */
export function configureAnalytics(kind: Batch['platform'], allowed: boolean) {
  platform = kind
  syncConsent(
    !!endpoint &&
      !!env.supabaseAnonKey &&
      allowed &&
      typeof globalThis.crypto?.randomUUID === 'function',
  )
}

export function listenForAnalyticsChanges() {
  const sync = () => syncConsent(useAnalytics.getState().available)
  const storage = (e: StorageEvent) => {
    if (e.key === journeyKey && e.newValue === null) resetJourney()
    if (e.key === choiceKey || e.key === null) sync()
  }
  const visibility = () => {
    if (document.visibilityState === 'hidden') flush()
    else sync()
  }
  window.addEventListener('storage', storage)
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', visibility)
  return () => {
    window.removeEventListener('storage', storage)
    window.removeEventListener('pagehide', flush)
    document.removeEventListener('visibilitychange', visibility)
  }
}
