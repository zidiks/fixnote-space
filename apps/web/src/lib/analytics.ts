import { currentLanguage, releases } from '@fixnote/i18n'
import { create } from 'zustand'
import {
  type Action,
  type Batch,
  batchLimit,
  type Fields,
  isRandomId,
  type Metric,
  repeatable,
  validBatch,
  validMetric,
  windowMs,
} from '../../../../supabase/functions/_shared/app-metrics'
import { env } from './env'

const choiceKey = 'fixnote.usage.v2'
const promptKey = `${choiceKey}.shown`
const journeyKey = 'fixnote.journey.v2'
const idleMs = 30 * 60 * 1000
const version = releases[0]?.version ?? '0.0.0'
const server = env.supabaseUrl
const endpoint =
  server &&
  (import.meta.env.PROD ||
    (import.meta.env.VITE_APP_METRICS_TEST === 'true' && server === 'https://stub.invalid'))
    ? `${server.replace(/\/$/, '')}/functions/v1/app-metrics`
    : null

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
  ['import_started', 'import_completed', 'import_partial', 'import_failed'],
  ['export_started', 'export_saved', 'export_cancelled', 'export_failed'],
] as const satisfies readonly (readonly Action[])[]

let platform: Batch['platform'] = 'web'
let session = ''
let journey = ''
let period = -1
let arrival:
  | { name: 'landing_arrived' | 'desktop_arrived'; handoff: string; expires: number }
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
let timer: ReturnType<typeof setTimeout> | undefined
let blocked = false
const pending = new Set<AbortController>()
const starts = new Map<Action, number>()
const previous = new Map<Action, number>()

function resetJourney() {
  clearSession()
  journey = ''
  period = -1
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
function resumeJourney(current: number) {
  period = current
  try {
    const [window, candidate] = (localStorage.getItem(journeyKey) ?? '').split(':')
    if (String(current) === window && isRandomId(candidate)) journey = candidate
  } catch {}
  if (!journey) {
    journey = crypto.randomUUID()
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
      enqueue('account_linked', { account_alias: result.alias })
    })
    .catch(() => {})
    .finally(() => {
      clearTimeout(timeout)
      if (linkController === controller) linkController = undefined
    })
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

function acceptHandoff(name: 'landing_arrived' | 'desktop_arrived', handoff: string) {
  if (!isRandomId(handoff) || handled.has(handoff) || readChoice() === 'decline') return
  if (handled.size >= 32) handled.clear()
  handled.add(handoff)
  const now = Date.now()
  arrival = {
    name,
    handoff,
    expires: Math.min(now + idleMs, (Math.floor(now / windowMs) + 1) * windowMs - 1),
  }
  recordArrival()
}

function recordArrival() {
  if (!arrival || !useAnalytics.getState().enabled) return
  const { name, handoff, expires } = arrival
  arrival = undefined
  if (Date.now() > expires || (name === 'desktop_arrived') !== (platform === 'desktop')) return
  startIfNeeded(Date.now())
  enqueue(name, { handoff })
}

export function takeLandingHandoff() {
  if (!location.hash.startsWith('#fn_visit=')) return
  const handoff = location.hash.slice('#fn_visit='.length)
  history.replaceState(history.state, '', location.pathname + location.search)
  acceptHandoff('landing_arrived', handoff)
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
  starts.clear()
  previous.clear()
  session = ''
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
  if (!endpoint || !queue.length || !useAnalytics.getState().enabled) return
  if (readChoice() !== 'allow') {
    syncConsent(useAnalytics.getState().available)
    return
  }
  if (pending.size >= 3) return
  const batch: Batch = {
    session,
    journey,
    platform,
    version,
    locale: currentLanguage(),
    events: queue.splice(0, batchLimit),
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
      if (queue.length && timer === undefined) flush()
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
  if (session && now - last >= idleMs) {
    flush()
    clearSession()
  }
  if (!session) {
    session = crypto.randomUUID()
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
