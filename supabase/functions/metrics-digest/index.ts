import { createClient } from 'npm:@supabase/supabase-js@2'
import { renderChartPng } from './chart.ts'
import { engagement } from './engagement.ts'
import {
  type AuthOtpDayStats,
  type Cohort,
  type DayStats,
  type DigestDeps,
  handle,
  type ProductSeriesPoint,
  type SiteSeriesPoint,
  type SiteStats,
} from './handler.ts'

import { publishOverview } from './overview.ts'

// Service role: the counts cover every account (security definer functions in *_metrics.sql).
const db = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false } },
)

const env = (name: string) => Deno.env.get(name)?.trim() || null

const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await db.rpc(fn, args)
  if (error) throw new Error(`${fn}: ${error.message}`)
  return data as T
}

// The site's numbers from Cloudflare's GraphQL Analytics API. The token needs only
// "Account Analytics: Read" and "Zone Analytics: Read".
const cf = {
  token: env('CLOUDFLARE_API_TOKEN'),
  account: env('CLOUDFLARE_ACCOUNT_ID'),
  zone: env('CLOUDFLARE_ZONE_ID'),
  /** Web Analytics' site tag (not the beacon token). */
  site: env('CLOUDFLARE_SITE_TAG'),
  host: env('SITE_HOST') ?? 'fixnote.space',
}

async function cloudflare<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cf.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  })
  if (!res.ok) throw new Error(`Cloudflare ${res.status}`)
  const body = (await res.json()) as { data: T | null; errors?: { message: string }[] | null }
  if (body.errors?.length || !body.data) {
    throw new Error(`Cloudflare: ${body.errors?.[0]?.message ?? 'no data'}`)
  }
  return body.data
}

const VISITS = `query ($account: string!, $site: string!, $from: Time!, $to: Time!) {
  viewer { accounts(filter: { accountTag: $account }) {
    total: rumPageloadEventsAdaptiveGroups(limit: 1,
      filter: { siteTag: $site, datetime_geq: $from, datetime_lt: $to }) {
      count sum { visits }
    }
    referrers: rumPageloadEventsAdaptiveGroups(limit: 5, orderBy: [sum_visits_DESC],
      filter: { siteTag: $site, datetime_geq: $from, datetime_lt: $to }) {
      sum { visits } dimensions { refererHost }
    }
    countries: rumPageloadEventsAdaptiveGroups(limit: 5, orderBy: [sum_visits_DESC],
      filter: { siteTag: $site, datetime_geq: $from, datetime_lt: $to }) {
      sum { visits } dimensions { countryName }
    }
  } }
}`

const DOWNLOADS_WITH_REFERER = `query ($zone: string!, $host: string!, $from: Time!, $to: Time!) {
  viewer { zones(filter: { zoneTag: $zone }) {
    httpRequestsAdaptiveGroups(limit: 10, filter: {
      datetime_geq: $from, datetime_lt: $to,
      requestSource: "eyeball",
      clientRequestHTTPMethodName: "GET",
      edgeResponseStatus: 302,
      clientRequestHTTPHost: $host,
      clientRefererHost: $host,
      clientRequestPath_in: ["/download/windows", "/download/mac-arm", "/download/mac-intel"]
    }) { count dimensions { clientRequestPath } }
  } }
}`

// Fallback for Cloudflare plans where filtering by clientRefererHost is unavailable.
const DOWNLOADS_BASIC = `query ($zone: string!, $host: string!, $from: Time!, $to: Time!) {
  viewer { zones(filter: { zoneTag: $zone }) {
    httpRequestsAdaptiveGroups(limit: 10, filter: {
      datetime_geq: $from, datetime_lt: $to,
      requestSource: "eyeball",
      clientRequestHTTPMethodName: "GET",
      edgeResponseStatus: 302,
      clientRequestHTTPHost: $host,
      clientRequestPath_in: ["/download/windows", "/download/mac-arm", "/download/mac-intel"]
    }) { count dimensions { clientRequestPath } }
  } }
}`

interface DownloadsResponse {
  viewer: {
    zones: {
      httpRequestsAdaptiveGroups: {
        count: number
        dimensions: { clientRequestPath: string }
      }[]
    }[]
  }
}

async function siteDownloads(range: { from: string; to: string }): Promise<DownloadsResponse> {
  const vars = { zone: cf.zone, host: cf.host, ...range }
  try {
    return await cloudflare<DownloadsResponse>(DOWNLOADS_WITH_REFERER, vars)
  } catch (err) {
    console.warn(
      'DOWNLOADS_WITH_REFERER failed, falling back to basic filter',
      err instanceof Error ? err.message : String(err),
    )
    return await cloudflare<DownloadsResponse>(DOWNLOADS_BASIC, vars)
  }
}

interface VisitRow {
  count?: number
  sum: { visits: number }
  dimensions?: { refererHost?: string; countryName?: string }
}

async function site(day: string): Promise<SiteStats | null> {
  if (!cf.token) return null
  // The Minsk day (UTC+3) as an instant range.
  const from = new Date(`${day}T00:00:00+03:00`)
  const range = {
    from: from.toISOString(),
    to: new Date(from.getTime() + 86_400_000).toISOString(),
  }
  const [visits, clicks] = await Promise.allSettled([
    cf.account && cf.site
      ? cloudflare<{
          viewer: {
            accounts: { total: VisitRow[]; referrers: VisitRow[]; countries: VisitRow[] }[]
          }
        }>(VISITS, { account: cf.account, site: cf.site, ...range })
      : Promise.reject(new Error('no Web Analytics site')),
    cf.zone ? siteDownloads(range) : Promise.reject(new Error('no zone')),
  ])
  if (visits.status === 'rejected' && clicks.status === 'rejected') {
    throw new Error(`site: ${String(visits.reason)}; ${String(clicks.reason)}`)
  }
  const account = visits.status === 'fulfilled' ? visits.value.viewer.accounts[0] : undefined
  const total = account?.total[0]
  const rows = (list: VisitRow[] | undefined, key: 'refererHost' | 'countryName') =>
    (list ?? []).map((r): [string, number] => [r.dimensions?.[key] ?? '', r.sum.visits])
  let downloads: Record<string, number> | null = null
  if (clicks.status === 'fulfilled') {
    downloads = {}
    for (const g of clicks.value.viewer.zones[0]?.httpRequestsAdaptiveGroups ?? []) {
      const platform = g.dimensions.clientRequestPath.replace('/download/', '')
      downloads[platform] = (downloads[platform] ?? 0) + g.count
    }
  }
  return {
    visits: account ? (total?.sum.visits ?? 0) : null,
    pageviews: account ? (total?.count ?? 0) : null,
    referrers: rows(account?.referrers, 'refererHost'),
    countries: rows(account?.countries, 'countryName'),
    downloads,
  }
}

const VISITS_SERIES = `query ($account: string!, $site: string!, $from: Time!, $to: Time!) {
  viewer { accounts(filter: { accountTag: $account }) {
    rumPageloadEventsAdaptiveGroups(limit: 400, orderBy: [datetimeHour_ASC],
      filter: { siteTag: $site, datetime_geq: $from, datetime_lt: $to }) {
      sum { visits } dimensions { datetimeHour }
    }
  } }
}`

const DOWNLOADS_SERIES_WITH_REFERER = `query ($zone: string!, $host: string!, $from: Time!, $to: Time!) {
  viewer { zones(filter: { zoneTag: $zone }) {
    httpRequestsAdaptiveGroups(limit: 400, orderBy: [datetimeHour_ASC], filter: {
      datetime_geq: $from, datetime_lt: $to,
      requestSource: "eyeball",
      clientRequestHTTPMethodName: "GET",
      edgeResponseStatus: 302,
      clientRequestHTTPHost: $host,
      clientRefererHost: $host,
      clientRequestPath_in: ["/download/windows", "/download/mac-arm", "/download/mac-intel"]
    }) { count dimensions { datetimeHour } }
  } }
}`

const DOWNLOADS_SERIES_BASIC = `query ($zone: string!, $host: string!, $from: Time!, $to: Time!) {
  viewer { zones(filter: { zoneTag: $zone }) {
    httpRequestsAdaptiveGroups(limit: 400, orderBy: [datetimeHour_ASC], filter: {
      datetime_geq: $from, datetime_lt: $to,
      requestSource: "eyeball",
      clientRequestHTTPMethodName: "GET",
      edgeResponseStatus: 302,
      clientRequestHTTPHost: $host,
      clientRequestPath_in: ["/download/windows", "/download/mac-arm", "/download/mac-intel"]
    }) { count dimensions { datetimeHour } }
  } }
}`

const MINSK_OFFSET_MS = 3 * 3600_000
const toMinskDay = (iso: string) =>
  new Date(new Date(iso).getTime() + MINSK_OFFSET_MS).toISOString().slice(0, 10)

async function siteSeries(day: string, days: number): Promise<SiteSeriesPoint[]> {
  if (!cf.token) return []
  const end = new Date(`${day}T00:00:00+03:00`)
  const start = new Date(end.getTime() - (days - 1) * 86_400_000)
  const range = {
    from: start.toISOString(),
    to: new Date(end.getTime() + 86_400_000).toISOString(),
  }

  const downloadSeries = async () => {
    const vars = { zone: cf.zone, host: cf.host, ...range }
    type Res = {
      viewer: {
        zones: {
          httpRequestsAdaptiveGroups: { count: number; dimensions: { datetimeHour: string } }[]
        }[]
      }
    }
    try {
      return await cloudflare<Res>(DOWNLOADS_SERIES_WITH_REFERER, vars)
    } catch {
      return await cloudflare<Res>(DOWNLOADS_SERIES_BASIC, vars)
    }
  }

  const [visitsRes, clicksRes] = await Promise.allSettled([
    cf.account && cf.site
      ? cloudflare<{
          viewer: {
            accounts: {
              rumPageloadEventsAdaptiveGroups: {
                sum: { visits: number }
                dimensions: { datetimeHour: string }
              }[]
            }[]
          }
        }>(VISITS_SERIES, { account: cf.account, site: cf.site, ...range })
      : Promise.reject(new Error('no Web Analytics site')),
    cf.zone ? downloadSeries() : Promise.reject(new Error('no zone')),
  ])

  const hasVisits = visitsRes.status === 'fulfilled'
  const hasClicks = clicksRes.status === 'fulfilled'
  if (!hasVisits && !hasClicks) return []

  const visitsMap = new Map<string, number>()
  if (hasVisits) {
    for (const row of visitsRes.value.viewer.accounts[0]?.rumPageloadEventsAdaptiveGroups ?? []) {
      const d = toMinskDay(row.dimensions.datetimeHour)
      visitsMap.set(d, (visitsMap.get(d) ?? 0) + row.sum.visits)
    }
  }
  const clicksMap = new Map<string, number>()
  if (hasClicks) {
    for (const row of clicksRes.value.viewer.zones[0]?.httpRequestsAdaptiveGroups ?? []) {
      const d = toMinskDay(row.dimensions.datetimeHour)
      clicksMap.set(d, (clicksMap.get(d) ?? 0) + row.count)
    }
  }

  const out: SiteSeriesPoint[] = []
  for (let i = 0; i < days; i++) {
    const d = new Date(start.getTime() + i * 86_400_000 + MINSK_OFFSET_MS)
      .toISOString()
      .slice(0, 10)
    out.push({
      day: d,
      visits: hasVisits ? (visitsMap.get(d) ?? 0) : null,
      downloads: hasClicks ? (clicksMap.get(d) ?? 0) : null,
    })
  }
  return out
}

const botToken = env('METRICS_BOT_TOKEN')
const chatId = env('METRICS_CHAT_ID')

async function send(text: string) {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  })
  if (!res.ok) throw new Error(`Telegram ${res.status}`)
}

async function sendPhoto(photo: Uint8Array, caption: string) {
  const form = new FormData()
  form.set('chat_id', chatId ?? '')
  form.set('caption', caption)
  form.set('photo', new Blob([new Uint8Array(photo)], { type: 'image/png' }), 'fixnote-metrics.png')
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
    method: 'POST',
    body: form,
  })
  if (!res.ok) throw new Error(`Telegram photo ${res.status}`)
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

Deno.serve((req) => {
  const token = env('FIXNOTE_OVERVIEW_PROJECT_TOKEN')
  const deps: DigestDeps = {
    async verifyTicket(ticket) {
      if (!UUID_RE.test(ticket)) return false
      const { data, error } = await db.rpc('consume_cron_ticket', {
        p_job: 'metrics-digest',
        p_ticket: ticket,
      })
      if (error) {
        console.error('consume_cron_ticket failed', error.message)
        return false
      }
      return data === true
    },
    overview:
      token && env('POSTHOG_PROJECT_ID') === '381138'
        ? (day, stats, cohorts) => publishOverview(token, day, stats, cohorts)
        : undefined,
    now: Date.now(),
    claim: async (day) => (await rpc<unknown>('metrics_claim', { p_day: day })) !== null,
    async release(day) {
      await db.from('metrics_runs').delete().eq('day', day)
    },
    day: (day) => rpc<DayStats>('metrics_day', { p_day: day }),
    cohorts: (day) => rpc<Cohort[]>('metrics_cohorts', { p_day: day }),
    authOtp: (day) => rpc<AuthOtpDayStats>('auth_otp_day_stats', { p_day: day }),
    series: (day, days) =>
      rpc<ProductSeriesPoint[]>('metrics_series', { p_day: day, p_days: days }),
    site,
    siteSeries,
    engagement,
    renderChart: renderChartPng,
    send: botToken && chatId ? send : null,
    sendPhoto: botToken && chatId ? sendPhoto : null,
    chatId,
    webhookSecret: env('METRICS_WEBHOOK_SECRET'),
  }
  return handle(req, deps)
})
