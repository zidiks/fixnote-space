// The client and the anonymous ingestion endpoint share the same closed vocabulary.
// No arbitrary strings, identifiers from Fixnote, URLs, exception details or DOM data.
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
export type Batch = {
  session: string
  journey: string
  locale: 'en' | 'ru' | 'es'
  platform: 'web' | 'desktop'
  version: string
  events: Metric[]
}
export const batchLimit = 20
export const windowMs = 90 * 86400000
export function isRandomId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
  )
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function oneOf(value: unknown, choices: readonly string[]) {
  return typeof value === 'string' && choices.includes(value)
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

export function validBatch(value: unknown): value is Batch {
  return (
    record(value) &&
    Object.keys(value).length === 6 &&
    isRandomId(value.session) &&
    isRandomId(value.journey) &&
    value.session !== value.journey &&
    typeof value.version === 'string' &&
    /^\d{1,3}\.\d{1,3}\.\d{1,4}$/.test(value.version) &&
    oneOf(value.locale, ['en', 'es', 'ru']) &&
    oneOf(value.platform, ['web', 'desktop']) &&
    Array.isArray(value.events) &&
    value.events.length > 0 &&
    value.events.length <= batchLimit &&
    value.events.every((e, i, events) => validMetric(e) && (i === 0 || e.seq > events[i - 1].seq))
  )
}
