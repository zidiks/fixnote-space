// The client and the anonymous ingestion endpoint share the same closed vocabulary.
// No note content, transcripts, credentials, emails, URLs with queries, or OS user paths.
export const actions = [
  'session_started',
  'landing_arrived',
  'desktop_arrived',
  'account_linked',
  'screen_viewed',
  'settings_viewed',
  'assistant_opened',
  'layout_chosen',
  'unexpected_error',
  'action_repeated',
  'gift_viewed',
  'gift_ready',
  'gift_unavailable',
  'gift_retry',
  'gift_open_app',
  'gift_closed',
  'gift_reopened',
  'gift_removed',
  'gift_claim_clicked',
  'gift_claimed',
  'gift_claim_failed',
  'email_started',
  'send_code_clicked',
  'email_invalid',
  'code_sent',
  'send_code_failed',
  'code_started',
  'verify_code_clicked',
  'code_verified',
  'verify_code_failed',
  'resend_code_clicked',
  'code_resent',
  'resend_code_failed',
  'email_changed',
  'setup_started',
  'setup_continue',
  'setup_back',
  'setup_invalid',
  'setup_failed',
  'account_created',
  'account_unlocked',
  'unlock_failed',
  'note_created',
  'note_create_failed',
  'note_opened',
  'note_edited',
  'note_save_failed',
  'search_started',
  'search_empty',
  'search_result_opened',
  'share_opened',
  'share_created',
  'share_failed',
  'share_invited',
  'share_invite_failed',
  'ai_requested',
  'ai_completed',
  'ai_cancelled',
  'ai_failed',
  'ai_refused',
  'mcp_setup_started',
  'mcp_connected',
  'mcp_failed',
  'mcp_remote_enabled',
  'mcp_link_copied',
  'sync_failed',
  'sync_recovered',
  'upgrade_viewed',
  'checkout_started',
  'checkout_opened',
  'checkout_failed',
  'checkout_returned',
  'checkout_cancelled',
  'checkout_paid',
  'checkout_expired',
  'capture_started',
  'capture_linked',
  'capture_failed',
  'trial_offer_viewed',
  'trial_started',
  'trial_failed',
  'voice_started',
  'voice_completed',
  'voice_cancelled',
  'voice_failed',
  'call_started',
  'call_completed',
  'call_cancelled',
  'call_failed',
  'tidy_started',
  'tidy_applied',
  'tidy_failed',
  'import_started',
  'import_completed',
  'import_failed',
  'import_partial',
  'import_undone',
  'export_started',
  'export_saved',
  'export_cancelled',
  'export_failed',
] as const
export type Action = (typeof actions)[number]
export const repeatable = [
  'send_code_clicked',
  'resend_code_clicked',
  'verify_code_clicked',
  'setup_continue',
  'gift_retry',
  'gift_claim_clicked',
  'ai_requested',
  'checkout_started',
  'mcp_setup_started',
] as const satisfies readonly Action[]
export const osValues = ['macos', 'windows', 'linux', 'ios', 'android', 'unknown'] as const
export type AppOs = (typeof osValues)[number]
export const deviceTypeValues = ['desktop', 'mobile', 'tablet'] as const
export type AppDeviceType = (typeof deviceTypeValues)[number]
export const browserValues = [
  'chrome',
  'safari',
  'firefox',
  'edge',
  'webkit',
  'webview2',
  'other',
] as const
export type AppBrowser = (typeof browserValues)[number]
export const planValues = ['signed_out', 'free', 'trial', 'pro'] as const
export type AppPlan = (typeof planValues)[number]
export const themeValues = ['light', 'dark', 'system'] as const
export type AppTheme = (typeof themeValues)[number]
export const layoutValues = ['assistant', 'notes'] as const
export type AppLayout = (typeof layoutValues)[number]
export const errorAreas = [
  'unhandled',
  'rejection',
  'render',
  'call',
  'voice',
  'speech',
  'ai',
  'sync',
  'db',
  'storage',
  'billing',
  'mcp',
  'share',
  'import',
  'export',
  'auth',
  'other',
] as const
export type ErrorArea = (typeof errorAreas)[number]

const fields = {
  flow: ['gift', 'account'],
  step: ['loading', 'email', 'code', 'setup', 'confirm', 'unlock', 'claim', 'done', 'blocked'],
  channel: ['x_paid', 'other'],
  creative: ['ny27_a', 'ny27_b', 'ny27_c'],
  screen: ['home', 'folder', 'note', 'tidy', 'today', 'overview', 'links', 'skills'],
  section: [
    'general',
    'shortcuts',
    'account',
    'plan',
    'integrations',
    'mcp',
    'voice',
    'ai',
    'data',
    'advanced',
  ],
  layout: ['assistant', 'notes'],
  repeated: repeatable,
  duration: ['under_1s', '1_3s', '3_10s', '10_30s', 'over_30s'],
} as const
export type Fields = { -readonly [K in keyof typeof fields]?: (typeof fields)[K][number] }
export type Metric = Fields & {
  name: Action
  seq: number
  handoff?: string
  account_alias?: string
}
export type ErrorFrame = {
  function: string
  filename: string
  lineno?: number
  colno?: number
  chunk_id?: string
  in_app: boolean
}
export type ErrorReport = {
  type: string
  message: string
  area: ErrorArea
  handled: boolean
  screen?: Fields['screen']
  fingerprint?: string
  frames?: ErrorFrame[]
}
export type Batch = {
  session: string
  journey: string
  locale: 'en' | 'ru' | 'es'
  platform: 'web' | 'desktop'
  version: string
  os?: AppOs
  device_type?: AppDeviceType
  browser?: AppBrowser
  plan?: AppPlan
  theme?: AppTheme
  layout?: AppLayout
  viewport_w?: number
  viewport_h?: number
  account?: string
  site_visitor?: string
  events: Metric[]
  errors?: ErrorReport[]
}
export const batchLimit = 20
export const errorBatchLimit = 5
export const maxErrorFrames = 16
export const windowMs = 90 * 86400000

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g
const WIN_USER_PATH_RE = /[A-Za-z]:\\Users\\[^\\\s"'`<>]+/gi
const UNIX_USER_PATH_RE = /\/(?:Users|home)\/[^/\s"'`<>]+/g
const URL_QUERY_RE = /(https?:\/\/[^\s?#"'`<>]+)[?#][^\s"'`<>]*/gi
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 32 || code === 127) return true
  }
  return false
}

function stripControlChars(value: string, replacement: string): string {
  let out = ''
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    out += code < 32 || code === 127 ? replacement : value[i]
  }
  return out
}

/** Strips emails, tokens, OS home paths, URL query/hash strings, and UUIDs from error text. */
export function sanitizeErrorMessage(raw: string): string {
  const cleaned = stripControlChars(raw, ' ')
    .replace(BEARER_RE, 'Bearer <redacted>')
    .replace(JWT_RE, '<jwt>')
    .replace(EMAIL_RE, '<email>')
    .replace(WIN_USER_PATH_RE, '<user-dir>')
    .replace(UNIX_USER_PATH_RE, '<user-dir>')
    .replace(URL_QUERY_RE, '$1')
    .replace(UUID_RE, '<id>')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned.slice(0, 240)
}

/** Keeps only bundle-relative or origin+pathname locations without queries, hashes, or user paths. */
export function sanitizeStackFilename(raw: string): string {
  const clean = stripControlChars(raw, '').trim()
  if (!clean) return '<anonymous>'
  const noQuery = clean.split(/[?#]/, 1)[0] ?? ''
  const redacted = noQuery
    .replace(WIN_USER_PATH_RE, '<user-dir>')
    .replace(UNIX_USER_PATH_RE, '<user-dir>')
  if (/^(?:https?|tauri):\/\//i.test(redacted)) {
    try {
      const u = new URL(redacted)
      return `${u.origin}${u.pathname}`.slice(0, 180)
    } catch {
      return '<unknown>'
    }
  }
  if (/^file:\/\//i.test(redacted) || /^[A-Za-z]:\\/.test(redacted)) {
    const base = redacted.split(/[\\/]/).pop() || '<file>'
    return base.slice(0, 180)
  }
  return redacted.slice(0, 180) || '<anonymous>'
}

export function isRandomId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
  )
}

export function isUuidV7(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
  )
}

/** Accepts RFC 9562 UUIDv7 (required by PostHog `$session_id`) and legacy UUIDv4 sessions. */
export function isSessionId(value: unknown): value is string {
  return isUuidV7(value) || isRandomId(value)
}

/** Generates an RFC 9562 UUIDv7 whose 48-bit timestamp prefix satisfies PostHog `$session_id`. */
export function makeUuidV7(nowMs = Date.now()): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  const ts = Math.max(0, Math.floor(nowMs))
  bytes[0] = Math.floor(ts / 2 ** 40) & 0xff
  bytes[1] = Math.floor(ts / 2 ** 32) & 0xff
  bytes[2] = (ts >>> 24) & 0xff
  bytes[3] = (ts >>> 16) & 0xff
  bytes[4] = (ts >>> 8) & 0xff
  bytes[5] = ts & 0xff
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  let hex = ''
  for (let i = 0; i < 16; i++) hex += (bytes[i] ?? 0).toString(16).padStart(2, '0')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function oneOf(value: unknown, choices: readonly string[]) {
  return typeof value === 'string' && choices.includes(value)
}

function safeLine(value: unknown): boolean {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000
  )
}

export function validErrorFrame(value: unknown): value is ErrorFrame {
  if (!record(value)) return false
  if (
    typeof value.function !== 'string' ||
    value.function.length === 0 ||
    value.function.length > 120 ||
    hasControlChar(value.function)
  )
    return false
  if (
    typeof value.filename !== 'string' ||
    value.filename.length === 0 ||
    value.filename.length > 180 ||
    hasControlChar(value.filename) ||
    /[?#]/.test(value.filename)
  )
    return false
  if (typeof value.in_app !== 'boolean') return false
  if (value.lineno !== undefined && !safeLine(value.lineno)) return false
  if (value.colno !== undefined && !safeLine(value.colno)) return false
  if (
    value.chunk_id !== undefined &&
    (typeof value.chunk_id !== 'string' || !/^[0-9a-f-]{8,64}$/i.test(value.chunk_id))
  )
    return false
  return Object.keys(value).every(
    (k) =>
      k === 'function' ||
      k === 'filename' ||
      k === 'lineno' ||
      k === 'colno' ||
      k === 'chunk_id' ||
      k === 'in_app',
  )
}

export function validErrorReport(value: unknown): value is ErrorReport {
  if (!record(value)) return false
  if (typeof value.type !== 'string' || !/^[A-Za-z][A-Za-z0-9_$.-]{0,63}$/.test(value.type))
    return false
  if (
    typeof value.message !== 'string' ||
    value.message.length > 240 ||
    hasControlChar(value.message)
  )
    return false
  if (!oneOf(value.area, errorAreas)) return false
  if (typeof value.handled !== 'boolean') return false
  if (value.screen !== undefined && !oneOf(value.screen, fields.screen)) return false
  if (
    value.fingerprint !== undefined &&
    (typeof value.fingerprint !== 'string' || !/^[A-Za-z0-9_.:/-]{1,80}$/.test(value.fingerprint))
  )
    return false
  if (
    value.frames !== undefined &&
    (!Array.isArray(value.frames) ||
      value.frames.length > maxErrorFrames ||
      !value.frames.every(validErrorFrame))
  )
    return false
  return Object.keys(value).every(
    (k) =>
      k === 'type' ||
      k === 'message' ||
      k === 'area' ||
      k === 'handled' ||
      k === 'screen' ||
      k === 'fingerprint' ||
      k === 'frames',
  )
}

export function validMetric(value: unknown): value is Metric {
  if (
    !record(value) ||
    !oneOf(value.name, actions) ||
    typeof value.seq !== 'number' ||
    !Number.isSafeInteger(value.seq) ||
    value.seq < 1 ||
    value.seq > 1000000
  )
    return false
  const transfer =
    value.name === 'landing_arrived' ||
    value.name === 'desktop_arrived' ||
    value.name === 'gift_open_app'
  if (
    transfer !== Object.hasOwn(value, 'handoff') ||
    (value.name === 'account_linked') !== Object.hasOwn(value, 'account_alias')
  )
    return false
  return Object.entries(value).every(
    ([key, item]) =>
      key === 'name' ||
      key === 'seq' ||
      ((key === 'handoff' || key === 'account_alias') && isRandomId(item)) ||
      (Object.hasOwn(fields, key) && oneOf(item, fields[key as keyof Fields])),
  )
}

const batchKeys = new Set([
  'session',
  'journey',
  'locale',
  'platform',
  'version',
  'os',
  'device_type',
  'browser',
  'plan',
  'theme',
  'layout',
  'viewport_w',
  'viewport_h',
  'account',
  'site_visitor',
  'events',
  'errors',
])

function safeViewport(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 200 && value <= 8000
}

export function validBatch(value: unknown): value is Batch {
  if (!record(value)) return false
  if (!Object.keys(value).every((k) => batchKeys.has(k))) return false
  if (
    !isSessionId(value.session) ||
    !isRandomId(value.journey) ||
    value.session === value.journey ||
    typeof value.version !== 'string' ||
    !/^\d{1,3}\.\d{1,3}\.\d{1,4}$/.test(value.version) ||
    !oneOf(value.locale, ['en', 'es', 'ru']) ||
    !oneOf(value.platform, ['web', 'desktop'])
  )
    return false
  if (value.os !== undefined && !oneOf(value.os, osValues)) return false
  if (value.device_type !== undefined && !oneOf(value.device_type, deviceTypeValues)) return false
  if (value.browser !== undefined && !oneOf(value.browser, browserValues)) return false
  if (value.plan !== undefined && !oneOf(value.plan, planValues)) return false
  if (value.theme !== undefined && !oneOf(value.theme, themeValues)) return false
  if (value.layout !== undefined && !oneOf(value.layout, layoutValues)) return false
  if (value.viewport_w !== undefined && !safeViewport(value.viewport_w)) return false
  if (value.viewport_h !== undefined && !safeViewport(value.viewport_h)) return false
  if (
    value.account !== undefined &&
    (!isRandomId(value.account) ||
      value.account === value.session ||
      value.account === value.journey)
  )
    return false
  if (
    value.site_visitor !== undefined &&
    (!isRandomId(value.site_visitor) ||
      value.site_visitor === value.session ||
      value.site_visitor === value.journey)
  )
    return false
  if (!Array.isArray(value.events) || value.events.length > batchLimit) return false
  if (
    value.errors !== undefined &&
    (!Array.isArray(value.errors) ||
      value.errors.length > errorBatchLimit ||
      !value.errors.every(validErrorReport))
  )
    return false
  const errorCount = value.errors?.length ?? 0
  if (value.events.length + errorCount === 0) return false
  return value.events.every(
    (e, i, events) => validMetric(e) && (i === 0 || e.seq > events[i - 1].seq),
  )
}
