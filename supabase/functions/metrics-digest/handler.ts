/**
 * metrics-digest: the daily report in Telegram. pg_cron calls it at 09:00 Minsk; it sends the
 * numbers of the day before once (`metrics_claim` in *_metrics.sql), so it needs no key: a second
 * call that day does nothing. Mondays add the signup weeks (funnel, activation, retention) as a
 * separate message so the daily report + 14-day chart always fit on one screen.
 *
 * Counts only. The server never had note content, and the report names no account or email:
 * the chat it goes to could leak too. Site stats and trend charts are optional: when they fail,
 * the text report still goes out.
 */

import { timingSafeEqual } from '../_shared/auth.ts'
import type { TrendPoint } from './chart.ts'

export interface DayStats {
  registration?: { started: number; confirmed: number; completed: number; synced: number }
  accounts: number
  signups: number
  active_day: number
  active_7: number
  active_7_before: number
  pro: number
  paid_pro?: number
  trialing: number
  trials: number
  first_paid: number
  renewed: number
  canceled: number
  card_payments: { currency: string; count: number; sum: number }[]
  suby_payments: number
  notes_new: number
  notes_changed: number
  notes_accounts: number
  ai_requests: number
  ai_hard: number
  ai_accounts: number
  shared_new: number
  shared_total: number
  links_new: number
  capture_new: Record<string, number>
  capture_total: Record<string, number>
}

export interface ProductSeriesPoint {
  day: string
  signups: number
  active_day: number
}

export interface SiteSeriesPoint {
  day: string
  visits: number | null
  downloads: number | null
}

export interface Cohort {
  week: string
  signups: number
  trial: number
  paid: number
  renewed: number
  canceled: number
  notes5: number
  devices2: number
  ai: number
  capture: number
  /** Accounts active in week 1, 2, ... after the signup week. */
  retention: number[]
}

/**
 * The site, from Cloudflare: visits from Web Analytics (no cookies, so every visitor), and clicks
 * on Download from eyeball GET 302 requests to /download/<platform>. A part that could not be read is null.
 */
export interface SiteStats {
  visits: number | null
  pageviews: number | null
  /** Referring sites and countries, most visits first; '' is a visit without a referrer. */
  referrers: [string, number][]
  countries: [string, number][]
  /** Requests to /download/<platform> by platform (windows, mac-arm, mac-intel). */
  downloads: Record<string, number> | null
}

export interface AuthOtpDayStats {
  sent_existing: number
  sent_new: number
  blocked: number
  bounces: number
  complaints: number
}

export interface Engagement {
  views: number
  active: number
  pricing: number
  engaged: number
  /** Consented unique site visitors from PostHog `$pageview` (unsampled floor when Cloudflare RUM samples 0). */
  siteVisitors?: number
  /** Exact server-side 302 installer downloads from the landing Worker (`installer_download`). */
  installerDownloads?: Record<string, number>
}
export interface DigestDeps {
  /** Validates a single-use `x-cron-ticket` header via `consume_cron_ticket` (optional in tests). */
  verifyTicket?(ticket: string): Promise<boolean>
  overview?(day: string, stats: DayStats, cohorts: Cohort[] | null): Promise<void>
  engagement?(day: string): Promise<Engagement | null>
  now: number
  /** False when the report of that day was already sent; true when claimed for this run. */
  claim(day: string): Promise<boolean>
  /** Lets a later call send the day again (the message did not go out). */
  release(day: string): Promise<void>
  day(day: string): Promise<DayStats>
  cohorts(day: string): Promise<Cohort[]>
  site(day: string): Promise<SiteStats | null>
  /** Daily Auth OTP volume, blocks & bounces (optional; omitted if migration not applied yet). */
  authOtp?(day: string): Promise<AuthOtpDayStats | null>
  /** Last N Minsk days of product signups & DAU for the trend chart (optional). */
  series?: (day: string, days: number) => Promise<ProductSeriesPoint[]>
  /** Last N Minsk days of site visits & download clicks for the trend chart (optional). */
  siteSeries?: (day: string, days: number) => Promise<SiteSeriesPoint[]>
  /** Renders a PNG chart from merged trend points (optional). */
  renderChart?: (points: TrendPoint[]) => Promise<Uint8Array | null>
  /** Null when the bot is not set up. */
  send: ((text: string) => Promise<void>) | null
  /** Sends a PNG photo with a caption (optional; falls back to `send`). */
  sendPhoto?: ((photo: Uint8Array, caption: string) => Promise<void>) | null
  /** The chat the report goes to: the only one whose commands are answered. */
  chatId: string | null
  /** Telegram sends it with every update (setWebhook's `secret_token`); null: no commands. */
  webhookSecret: string | null
}

const MINSK = 3 * 3600_000
const DAY = 86_400_000
const TREND_DAYS = 14
const MAX_CAPTION = 1024

/** The day the report is about (yesterday in Minsk) and whether today is a Monday there. */
export function reportDay(now: number): { day: string; monday: boolean } {
  const today = new Date(now + MINSK)
  return {
    day: new Date(now + MINSK - DAY).toISOString().slice(0, 10),
    monday: today.getUTCDay() === 1,
  }
}

const minskDate = (now: number) => new Date(now + MINSK).toISOString().slice(0, 10)
const minskTime = (now: number) => new Date(now + MINSK).toISOString().slice(11, 16)

/**
 * pg_cron's daily call sends yesterday once. A message to the bot (a Telegram webhook, told
 * apart by its secret header) asks for a report any time: it never claims a day, so the daily
 * reports go on as planned.
 */
export async function handle(req: Request, deps: DigestDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  if (!deps.send) return new Response('Not configured', { status: 503 })
  const secret = req.headers.get('x-telegram-bot-api-secret-token')
  if (secret !== null) return command(req, secret, deps)

  if (deps.verifyTicket) {
    const ticket = req.headers.get('x-cron-ticket')?.trim() ?? ''
    if (!ticket || !(await deps.verifyTicket(ticket))) {
      return new Response('Unauthorized', { status: 401 })
    }
  }

  const { day, monday } = reportDay(deps.now)
  const claimed = await deps.claim(day)
  if (!claimed) return Response.json({ skipped: true })
  let summarySent = false
  try {
    const { stats, cohorts } = await sendReport(deps, day, monday, {}, () => {
      summarySent = true
    })
    // Only the claimed daily report exports. Never unlock a delivered Telegram report on failure.
    try {
      await deps.overview?.(day, stats, cohorts)
    } catch {
      console.error('metrics-digest: overview delivery failed')
    }
    return Response.json({ sent: day })
  } catch (e) {
    if (!summarySent) {
      await deps.release(day).catch(() => undefined)
    }
    console.error('metrics-digest failed', e instanceof Error ? e.message : String(e))
    return new Response('Failed', { status: 500 })
  }
}

export function mergeSeries(product: ProductSeriesPoint[], site: SiteSeriesPoint[]): TrendPoint[] {
  const siteByDay = new Map(site.map((s) => [s.day, s]))
  const days = new Set<string>([...product.map((p) => p.day), ...site.map((s) => s.day)])
  const productByDay = new Map(product.map((p) => [p.day, p]))
  return [...days].sort().map((day) => {
    const p = productByDay.get(day)
    const s = siteByDay.get(day)
    return {
      day,
      visits: s ? s.visits : null,
      downloads: s ? s.downloads : null,
      active_day: p?.active_day ?? 0,
      signups: p?.signups ?? 0,
    }
  })
}

/**
 * Reconciles Cloudflare RUM (1:10 adaptive sampling on small traffic can drop a day to 0 while
 * hourly series, country slices, or PostHog saw real visitors) and prefers exact Worker-counted
 * installer downloads when available.
 */
export function reconcileSite(
  day: string,
  site: SiteStats | null,
  trend: readonly TrendPoint[],
  engagement: Engagement | null,
): SiteStats | null {
  const seriesVisits = trend.find((p) => p.day === day)?.visits ?? null
  const phVisitors = engagement?.siteVisitors ?? null
  const workerDownloads = engagement?.installerDownloads ?? null
  if (!site && !workerDownloads && !(phVisitors && phVisitors > 0)) return null
  const countriesSum = (site?.countries ?? []).reduce((s, [, n]) => s + Math.max(0, n), 0)
  const referrersSum = (site?.referrers ?? []).reduce((s, [, n]) => s + Math.max(0, n), 0)
  const candidates = [
    site?.visits,
    seriesVisits,
    phVisitors,
    countriesSum || null,
    referrersSum || null,
  ].filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  const visits = candidates.length ? Math.max(...candidates) : null
  return {
    visits,
    pageviews: site?.pageviews ?? null,
    referrers: (site?.referrers ?? []).filter(([, n]) => n > 0),
    countries: (site?.countries ?? []).filter(([name, n]) => Boolean(name) && n > 0),
    downloads: workerDownloads ?? site?.downloads ?? null,
  }
}

async function sendReport(
  deps: DigestDeps,
  day: string,
  withCohorts: boolean,
  options: FormatOptions,
  onSummarySent?: () => void,
) {
  const send = deps.send as (text: string) => Promise<void>
  const [stats, cohorts, site, productSeries, siteSeries, engagement, authOtp] = await Promise.all([
    deps.day(day),
    // The cohort RPC excludes the week containing its argument. Use Monday, not Sunday.
    withCohorts ? deps.cohorts(minskDate(deps.now)) : Promise.resolve(null),
    deps.site(day).catch(() => null),
    deps.series ? deps.series(day, TREND_DAYS).catch(() => []) : Promise.resolve([]),
    deps.siteSeries ? deps.siteSeries(day, TREND_DAYS).catch(() => []) : Promise.resolve([]),
    deps.engagement?.(day).catch(() => null) ?? null,
    deps.authOtp ? deps.authOtp(day).catch(() => null) : Promise.resolve(null),
  ])

  const trend = mergeSeries(productSeries, siteSeries)
  const effectiveSite = reconcileSite(day, site, trend, engagement)
  // Keep the chart's final day aligned with the reconciled caption numbers so the graph and text
  // never contradict each other (e.g. 10 on the chart and 0 in the caption).
  const lastTrend = trend.find((p) => p.day === day)
  if (lastTrend && effectiveSite) {
    if (effectiveSite.visits !== null) lastTrend.visits = effectiveSite.visits
    if (effectiveSite.downloads) {
      const totalDl = Object.values(effectiveSite.downloads).reduce((a, b) => a + b, 0)
      lastTrend.downloads = totalDl
    }
  }
  const summary = formatDigest(day, stats, effectiveSite, null, {
    ...options,
    trend,
    authOtp,
    engagement,
  })

  let photoSent = false
  if (deps.sendPhoto && deps.renderChart && trend.length >= 2 && summary.length <= MAX_CAPTION) {
    const png = await deps.renderChart(trend).catch(() => null)
    if (png) {
      photoSent = await deps
        .sendPhoto(png, summary)
        .then(() => true)
        .catch((e: unknown) => {
          console.error(
            'metrics-digest sendPhoto failed, falling back to text',
            e instanceof Error ? e.message : String(e),
          )
          return false
        })
    }
  }
  if (!photoSent) {
    await send(summary)
  }
  onSummarySent?.()

  if (cohorts) {
    const cohortsText = formatCohorts(cohorts)
    if (cohortsText) await send(cohortsText)
  }
  return { stats, cohorts }
}

export const HELP = [
  'Отчёт по запросу (плановые в 9:00 не сбиваются):',
  '/today — сегодня до этой минуты',
  '/yesterday — вчера целиком',
  '/week — вчера + когорты по неделям',
].join('\n')

async function command(req: Request, secret: string, deps: DigestDeps): Promise<Response> {
  if (!deps.webhookSecret || !timingSafeEqual(secret, deps.webhookSecret)) {
    return new Response('Forbidden', { status: 403 })
  }
  let update: { message?: { chat?: { id?: number | string }; text?: string } }
  try {
    update = await req.json()
  } catch {
    return new Response('ok')
  }
  const message = update.message
  // Anyone can find the bot: only the report's own chat gets an answer.
  if (!message?.chat?.id || String(message.chat.id) !== deps.chatId) return new Response('ok')
  const name = (message.text ?? '').trim().split(/\s+/)[0]?.replace(/@.*$/, '').toLowerCase()
  const send = deps.send as (text: string) => Promise<void>
  const yesterday = reportDay(deps.now).day
  const asked: Record<string, [string, boolean, FormatOptions] | undefined> = {
    '/today': [minskDate(deps.now), false, { until: minskTime(deps.now) }],
    '/yesterday': [yesterday, false, {}],
    '/week': [yesterday, true, {}],
  }
  const what = name ? asked[name] : undefined
  try {
    if (!what) {
      await send(HELP)
      return new Response('ok')
    }
    const [day, withCohorts, options] = what
    await sendReport(deps, day, withCohorts, options)
  } catch (e) {
    console.error('metrics-digest command failed', e instanceof Error ? e.message : String(e))
    await send('Не получилось собрать отчёт, подробности в логах функции.').catch(() => undefined)
  }
  // Always 200: Telegram would send the same update again otherwise.
  return new Response('ok')
}

const num = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
const pct = (part: number, whole: number) => (whole ? `${Math.round((part * 100) / whole)}%` : '—')
const pct1 = (part: number, whole: number) =>
  whole ? `${((part * 100) / whole).toFixed(1)}%` : '—'
const signed = (n: number) => (n > 0 ? `+${num(n)}` : num(n))

/** Delta of `current` vs the average of the previous up-to-7 days in `trend`. */
function avgDelta(values: number[], current: number): string {
  const prev = values.slice(-8, -1)
  if (prev.length < 3) return ''
  const avg = prev.reduce((a, b) => a + b, 0) / prev.length
  if (avg < 1) return ''
  const change = Math.round(((current - avg) * 100) / avg)
  return ` (${signed(change)}%)`
}

const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const MONTHS = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
]

function dayTitle(day: string): string {
  const d = new Date(`${day}T00:00:00Z`)
  return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

const shortDate = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`

export interface FormatOptions {
  /** The day is not over: the time (Minsk) the numbers go up to. */
  until?: string
  /** Optional 14-day trend points for computing 7-day average deltas. */
  trend?: TrendPoint[]
  /** Optional daily Auth OTP stats (shown when any blocks/bounces/sends occurred). */
  engagement?: Engagement | null
  authOtp?: AuthOtpDayStats | null
}

export function formatCohorts(cohorts: Cohort[]): string | null {
  const weeks = cohorts.filter((c) => c.signups > 0)
  if (!weeks.length) return null
  const out: string[] = ['🗓 Когорты по неделям']
  for (const c of weeks) {
    out.push(
      '',
      `${shortDate(c.week)}: ${num(c.signups)} → триал ${num(c.trial)} (${pct(c.trial, c.signups)})` +
        ` → оплата ${num(c.paid)} (${pct(c.paid, c.signups)}) · продл. ${num(c.renewed)} · отмен ${num(c.canceled)}`,
      `  1-я нед: 5+ зам ${pct(c.notes5, c.signups)} · 2 сессии ${pct(c.devices2, c.signups)}` +
        ` · AI ${pct(c.ai, c.signups)} · захват ${pct(c.capture, c.signups)}`,
    )
    if (c.retention.length) {
      out.push(
        `  retention: ${c.retention.map((n, i) => `W${i + 1} ${pct(n, c.signups)}`).join(' · ')}`,
      )
    }
  }
  return out.join('\n')
}

export function formatDigest(
  day: string,
  s: DayStats,
  site: SiteStats | null,
  cohorts: Cohort[] | null,
  options: FormatOptions = {},
): string {
  const trend = options.trend ?? []
  const out: string[] = [
    `📊 Fixnote · ${dayTitle(day)}${options.until ? ` (до ${options.until})` : ''}`,
  ]

  if (site) {
    const clicks = site.downloads
    const win = clicks?.windows ?? 0
    const macArm = clicks?.['mac-arm'] ?? 0
    const macIntel = clicks?.['mac-intel'] ?? 0
    const mac = macArm + macIntel
    const totalClicks = win + mac
    const visitSeries = trend.map((p) => p.visits).filter((v): v is number => v !== null)
    const visitsDelta =
      !options.until && site.visits !== null ? avgDelta(visitSeries, site.visits) : ''

    const parts: string[] = []
    if (site.visits !== null) parts.push(`${num(site.visits)} визитов${visitsDelta}`)
    if (clicks) {
      const conv = site.visits ? `${pct1(totalClicks, site.visits)} · ` : ''
      parts.push(`${num(totalClicks)} скачать (${conv}Win ${num(win)} / Mac ${num(mac)})`)
    }
    if (parts.length) out.push('', `🌐 Сайт: ${parts.join(' → ')}`)

    const topRefs = site.referrers
      .slice(0, 3)
      .map(([name, n]) => `${name || 'напрямую'} ${num(n)}`)
      .join(', ')
    if (site.countries.length)
      out.push(
        '   🌍 ' +
          site.countries
            .slice(0, 3)
            .map(([name, n]) => name + ' ' + num(n))
            .join(', '),
      )
    if (topRefs) out.push(`   топ: ${topRefs}`)
  }

  const e = options.engagement
  if (e?.views)
    out.push(
      `   PostHog · главная · ${num(e.views)} сводок · медиана ${Math.round(e.active)} с · ≥10 с ${pct(e.engaged, e.views)} · тарифы ${pct(e.pricing, e.views)}`,
    )
  const dauDelta = !options.until
    ? avgDelta(
        trend.map((p) => p.active_day),
        s.active_day,
      )
    : ''
  const wauDelta = s.active_7_before
    ? ` (${signed(Math.round(((s.active_7 - s.active_7_before) * 100) / s.active_7_before))}%)`
    : ''
  out.push(
    '',
    `👤 Продукт: ${signed(s.signups)} акк (${num(s.accounts)}) · DAU ${num(s.active_day)}${dauDelta} · WAU ${num(s.active_7)}${wauDelta}`,
    `   заметки ${signed(s.notes_new)} · AI ${num(s.ai_requests)} (${num(s.ai_accounts)} акк)`,
  )

  const paymentParts: string[] = []
  for (const p of s.card_payments) {
    paymentParts.push(`${p.sum} ${p.currency} (${num(p.count)})`)
  }
  if (s.suby_payments) paymentParts.push(`Suby ${num(s.suby_payments)}`)
  // Older metrics_day responses have no paid breakdown. Zero is a real count.
  const paid =
    typeof s.paid_pro === 'number' && Number.isSafeInteger(s.paid_pro) && s.paid_pro >= 0
      ? num(s.paid_pro)
      : '—'
  out.push(
    '',
    `⭐ Pro: ${num(s.pro)} · платных ${paid} · триал ${num(s.trialing)} (${signed(s.trials)}) · оплат ${num(s.first_paid)}+${num(s.renewed)} · отмен ${num(s.canceled)}`,
  )
  if (paymentParts.length) out.push(`   выручка: ${paymentParts.join(' · ')}`)

  const r = s.registration
  if (r)
    out.push(
      `   Начали в этот день: ${num(r.started)} → почта ${num(r.confirmed)} → ключи ${num(r.completed)} → есть синхр. заметки ${num(r.synced)}`,
    )
  const otp = options.authOtp
  if (
    otp &&
    (otp.sent_existing + otp.sent_new > 0 ||
      otp.blocked > 0 ||
      otp.bounces > 0 ||
      otp.complaints > 0)
  ) {
    const otpParts = [
      `${num(otp.sent_existing + otp.sent_new)} отпр (${num(otp.sent_existing)}/${num(otp.sent_new)})`,
    ]
    if (otp.blocked > 0) otpParts.push(`блок ${num(otp.blocked)}`)
    if (otp.bounces > 0) otpParts.push(`bounce ${num(otp.bounces)}`)
    if (otp.complaints > 0) otpParts.push(`spam ${num(otp.complaints)}`)
    out.push(`🔐 OTP: ${otpParts.join(' · ')}`)
  }

  if (cohorts) {
    const cohortsText = formatCohorts(cohorts)
    if (cohortsText) out.push('', cohortsText)
  }
  return out.join('\n')
}
