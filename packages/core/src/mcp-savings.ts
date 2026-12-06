import type { TokenSavingsEvent } from './agent/notes-tools'
import type { SqlDriver } from './platform'

export const MCP_SAVINGS_KEY = 'mcp.savings.v1'
export const MCP_SAVINGS_RECAP_AT_KEY = 'mcp.savings.recap_at'
export const MCP_SAVINGS_RECAP_MUTED_KEY = 'mcp.savings.recap_muted'

/** Minimum cumulative tokens & events before the quiet summary row appears in Settings. */
export const SAVINGS_SETTINGS_MIN_TOKENS = 5_000
export const SAVINGS_SETTINGS_MIN_EVENTS = 3

/** Minimum 7-day tokens & cooldown before auto-showing the weekly recap modal. */
export const SAVINGS_WEEKLY_MODAL_MIN_TOKENS = 15_000
export const SAVINGS_WEEKLY_COOLDOWN_MS = 7 * 86_400_000

const MAX_DAYS_KEPT = 90
const CHARS_PER_TOKEN = 3.8
/** Rough equivalent for human-readable scale (~500 tokens ≈ 1 dense page of text). */
const TOKENS_PER_PAGE = 500

interface RawBucket {
  events: number
  editChars: number
  ocrChars: number
  selectiveChars: number
  dailyChars: number
  skillChars: number
}

interface StoredSavings {
  days: Record<string, RawBucket>
  allTime: RawBucket
}

export interface SavingsBreakdown {
  editTokens: number
  ocrTokens: number
  selectiveTokens: number
  dailyTokens: number
  skillTokens: number
}

export interface SavingsPeriodSummary {
  totalTokens: number
  events: number
  pagesEquivalent: number
  breakdown: SavingsBreakdown
}

export interface McpSavingsSummary {
  week: SavingsPeriodSummary
  allTime: SavingsPeriodSummary
  /** Only true once meaningful savings exist (>= 5K tokens & >= 3 events). */
  showInSettings: boolean
  /** True at most once every 7 days when weekly savings cross >= 15K tokens and popups aren't muted. */
  shouldAutoShowRecap: boolean
  recapMuted: boolean
}

const emptyBucket = (): RawBucket => ({
  events: 0,
  editChars: 0,
  ocrChars: 0,
  selectiveChars: 0,
  dailyChars: 0,
  skillChars: 0,
})

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function addBucket(target: RawBucket, src: RawBucket) {
  target.events += src.events
  target.editChars += src.editChars
  target.ocrChars += src.ocrChars
  target.selectiveChars += src.selectiveChars
  target.dailyChars += src.dailyChars
  target.skillChars += src.skillChars
}

function toTokens(chars: number): number {
  return chars > 0 ? Math.round(chars / CHARS_PER_TOKEN) : 0
}

function summarizeBucket(b: RawBucket): SavingsPeriodSummary {
  const breakdown: SavingsBreakdown = {
    editTokens: toTokens(b.editChars),
    ocrTokens: toTokens(b.ocrChars),
    selectiveTokens: toTokens(b.selectiveChars),
    dailyTokens: toTokens(b.dailyChars),
    skillTokens: toTokens(b.skillChars),
  }
  const totalTokens =
    breakdown.editTokens +
    breakdown.ocrTokens +
    breakdown.selectiveTokens +
    breakdown.dailyTokens +
    breakdown.skillTokens
  return {
    totalTokens,
    events: b.events,
    pagesEquivalent: Math.max(1, Math.round(totalTokens / TOKENS_PER_PAGE)),
    breakdown,
  }
}

function parseStored(raw: string | null | undefined): StoredSavings {
  if (!raw) return { days: {}, allTime: emptyBucket() }
  try {
    const parsed = JSON.parse(raw) as Partial<StoredSavings>
    const allTime: RawBucket = { ...emptyBucket(), ...(parsed.allTime ?? {}) }
    const days: Record<string, RawBucket> = {}
    if (parsed.days && typeof parsed.days === 'object') {
      for (const [k, v] of Object.entries(parsed.days)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(k) && v && typeof v === 'object') {
          days[k] = { ...emptyBucket(), ...v }
        }
      }
    }
    return { days, allTime }
  } catch {
    return { days: {}, allTime: emptyBucket() }
  }
}

async function kvGet(db: SqlDriver, key: string): Promise<string | null> {
  const [row] = await db.query<{ value: string }>('SELECT value FROM kv WHERE key = ?', [key])
  return row?.value ?? null
}

async function kvSet(db: SqlDriver, key: string, value: string): Promise<void> {
  await db.execute(
    'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    [key, value],
  )
}

/**
 * Records a conservative, local-only token-savings event in SQLite `kv`.
 * Never stores note content, titles, or query text — only aggregate character counts per day.
 */
export async function recordMcpSavings(
  db: SqlDriver,
  event: TokenSavingsEvent,
  now = Date.now(),
): Promise<void> {
  if (event.savedChars <= 0) return
  const stored = parseStored(await kvGet(db, MCP_SAVINGS_KEY))
  const day = utcDay(now)
  const bucket = stored.days[day] ?? emptyBucket()

  const apply = (b: RawBucket) => {
    b.events += 1
    switch (event.category) {
      case 'edit_note':
        b.editChars += event.savedChars
        break
      case 'ocr':
        b.ocrChars += event.savedChars
        break
      case 'selective_read':
        b.selectiveChars += event.savedChars
        break
      case 'daily_append':
        b.dailyChars += event.savedChars
        break
      case 'skills':
        b.skillChars += event.savedChars
        break
    }
  }

  apply(bucket)
  apply(stored.allTime)
  stored.days[day] = bucket

  // Trim daily history to last 90 days so kv row stays tiny.
  const keys = Object.keys(stored.days).sort()
  while (keys.length > MAX_DAYS_KEPT) {
    const oldest = keys.shift()
    if (oldest) delete stored.days[oldest]
  }

  await kvSet(db, MCP_SAVINGS_KEY, JSON.stringify(stored))
}

/** Reads 7-day and all-time MCP token savings plus UI visibility flags. */
export async function readMcpSavings(db: SqlDriver, now = Date.now()): Promise<McpSavingsSummary> {
  const [raw, lastShownRaw, mutedRaw] = await Promise.all([
    kvGet(db, MCP_SAVINGS_KEY),
    kvGet(db, MCP_SAVINGS_RECAP_AT_KEY),
    kvGet(db, MCP_SAVINGS_RECAP_MUTED_KEY),
  ])
  const stored = parseStored(raw)

  const weekBucket = emptyBucket()
  for (let i = 0; i < 7; i++) {
    const day = utcDay(now - i * 86_400_000)
    const b = stored.days[day]
    if (b) addBucket(weekBucket, b)
  }

  const week = summarizeBucket(weekBucket)
  const allTime = summarizeBucket(stored.allTime)
  const recapMuted = mutedRaw === '1'
  const lastShownAt = Number(lastShownRaw ?? 0) || 0

  const showInSettings =
    allTime.totalTokens >= SAVINGS_SETTINGS_MIN_TOKENS &&
    allTime.events >= SAVINGS_SETTINGS_MIN_EVENTS

  const shouldAutoShowRecap =
    !recapMuted &&
    week.totalTokens >= SAVINGS_WEEKLY_MODAL_MIN_TOKENS &&
    week.events >= SAVINGS_SETTINGS_MIN_EVENTS &&
    now - lastShownAt >= SAVINGS_WEEKLY_COOLDOWN_MS

  return { week, allTime, showInSettings, shouldAutoShowRecap, recapMuted }
}

export async function markMcpRecapShown(db: SqlDriver, now = Date.now()): Promise<void> {
  await kvSet(db, MCP_SAVINGS_RECAP_AT_KEY, String(now))
}

export async function setMcpRecapMuted(db: SqlDriver, muted: boolean): Promise<void> {
  await kvSet(db, MCP_SAVINGS_RECAP_MUTED_KEY, muted ? '1' : '0')
}
