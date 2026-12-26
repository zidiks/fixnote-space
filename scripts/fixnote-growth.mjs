// Read-only Fixnote Growth report. Run with Node 22+, optionally pass the last complete Pacific date.
import { sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readMentions } from './fixnote-mentions.mjs'

const day = 86400000
const shift = (date, days) => new Date(Date.parse(date) + days * day).toISOString().slice(0, 10)
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Los_Angeles' }).format(
  new Date(),
)
const requested = process.argv[2] || shift(today, -3)
if (!/^\d{4}-\d\d-\d\d$/.test(requested) || shift(requested, 0) !== requested || requested >= today)
  throw Error('Expected a past date YYYY-MM-DD')
const dir = join(homedir(), '.config', 'claude-seo')
const read = (file) => JSON.parse(readFileSync(join(dir, file), 'utf8').replace(/^\uFEFF/, ''))
const property = '558836403'
const host = 'fixnote.space'
const url =
  'https://www.googleapis.com/webmasters/v3/sites/' +
  encodeURIComponent(`sc-domain:${host}`) +
  '/searchAnalytics/query'

async function authorize() {
  if (String(read('google-api.json').ga4_property_id).replace(/^properties\//, '') !== property)
    throw Error('Unexpected GA4 property')
  const sa = read('service_account.json')
  const encode = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
  const iat = Math.floor(Date.now() / 1000)
  const aud = 'https://oauth2.googleapis.com/token'
  const scope =
    'https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly'
  const base =
    encode({ alg: 'RS256', typ: 'JWT' }) +
    '.' +
    encode({ iss: sa.client_email, scope, aud, iat, exp: iat + 3600 })
  const assertion = `${base}.${sign('RSA-SHA256', Buffer.from(base), sa.private_key).toString('base64url')}`
  const response = await fetch(aud, {
    method: 'POST',
    signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  })
  if (!response.ok) throw Error(`OAuth ${response.status}`)
  return (await response.json()).access_token
}

const warnings = []
const token = await authorize()
async function report(label, endpoint, body) {
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw Error(`HTTP ${response.status}`)
    const result = await response.json()
    if (result.metadata?.subjectToThresholding || result.metadata?.dataLossFromOtherRow)
      warnings.push(`${label} GA privacy threshold or other row`)
    if (
      result.rowCount > (result.rows?.length ?? 0) ||
      (body.rowLimit && result.rows?.length === body.rowLimit)
    )
      warnings.push(`${label} truncated`)
    return result
  } catch (e) {
    warnings.push(`${label} ${e.message}`)
    return null
  }
}
const byHost = {
  filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: host } },
}
const action = {
  filter: { fieldName: 'eventName', inListFilter: { values: ['download', 'open_app'] } },
}
const pagePath = (p) =>
  p
    .replace(/^https:\/\/fixnote\.space(?=\/)/, '')
    .split(/[?#]/)[0]
    .replace(/\/?$/, '/')
const filter = [
  {
    filters: [
      { dimension: 'page', operator: 'includingRegex', expression: '^https://fixnote[.]space/' },
    ],
  },
]
async function search(dates, dimensions, ai = false, extra = {}) {
  const res = await report(`GSC ${dates.endDate} ${ai ? 'AI ' : ''}${dimensions}`, url, {
    ...dates,
    type: 'web',
    dimensions,
    rowLimit: 25000,
    dimensionFilterGroups: filter,
    ...(ai ? { scope: 'generativeAi' } : {}),
    ...extra,
  })
  return (
    res?.rows?.map(({ keys, clicks, impressions, position }) => ({
      ...Object.fromEntries(
        dimensions.map((key, i) => [key, key === 'page' ? pagePath(keys[i]) : keys[i]]),
      ),
      clicks,
      impressions,
      ...(!ai && position ? { position: +position.toFixed(1) } : {}),
    })) ?? (res ? [] : null)
  )
}
async function ga(dates, dimensions, actions = false) {
  const metrics = actions
    ? ['sessions', 'totalUsers', 'eventCount', 'keyEvents']
    : ['sessions', 'totalUsers', 'screenPageViews']
  const res = await report(
    `GA ${dates.endDate} ${dimensions} ${actions}`,
    `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`,
    {
      dateRanges: [dates],
      dimensions: dimensions.map((name) => ({ name })),
      metrics: metrics.map((name) => ({ name })),
      limit: 10000,
      dimensionFilter: actions ? { andGroup: { expressions: [byHost, action] } } : byHost,
    },
  )
  if (!res) return null
  return (res.rows ?? []).map((r) =>
    Object.fromEntries([
      ...dimensions.map((d, i) => [
        d,
        d === 'landingPage' && r.dimensionValues[i].value.startsWith('/')
          ? pagePath(r.dimensionValues[i].value)
          : r.dimensionValues[i].value,
      ]),
      ...metrics.map((m, i) => [m, Number(r.metricValues[i].value)]),
    ]),
  )
}

// GSC can return several URLs for one page (for example with tracking parameters).
// Sum the counts before joining GA landing pages and weight positions by impressions.
function pageTotals(rows) {
  if (!rows) return null
  const grouped = new Map()
  for (const row of rows) {
    const key = row.page ?? row.landingPage
    const total = grouped.get(key) ?? {}
    if (row.position != null) {
      total.weight = (total.weight ?? 0) + row.impressions * row.position
    }
    for (const field of ['clicks', 'impressions', 'sessions']) {
      if (row[field] != null) total[field] = (total[field] ?? 0) + row[field]
    }
    if (total.impressions && total.weight != null) {
      total.position = Number((total.weight / total.impressions).toFixed(1))
    }
    grouped.set(key, total)
  }
  return grouped
}

const latest = await search({ startDate: shift(requested, -13), endDate: requested }, ['date'])
const endDate = process.argv[2] || latest?.at(-1)?.date || requested
if (endDate !== requested)
  warnings.push(`Last GSC row ${endDate} before ${requested}; verify missing days`)
const dates = (n, offset = 0) => ({
  startDate: shift(endDate, 1 - n - offset),
  endDate: shift(endDate, -offset),
})
// Answer observations don't have the GSC reporting delay.
const output = {
  today,
  host,
  property,
  warnings,
  aiMentions: readMentions(new Date().toISOString().slice(0, 10)),
}
const focus =
  /mcp|memor|памят|agent|агент|skill|скилл|claude|cursor|chatgpt|codex|privat|приват|зашифр|cifrad|privad/i
for (const [name, range] of Object.entries({
  week: dates(7),
  priorWeek: dates(7, 7),
  month: dates(28),
  priorMonth: dates(28, 28),
})) {
  const web = await search(range, [])
  const ai = await search(range, [], true)
  const traffic = await ga(range, [])
  const ctaSessions = await ga(range, [], true)
  const events = await ga(range, ['eventName'], true)
  const period = {
    ...range,
    exclusiveEnd: shift(range.endDate, 1),
    web,
    ai,
    traffic,
    ctaSessions,
    events,
  }
  output[name] = period
  if (name === 'month') {
    const daily = await ga(range, ['date'])
    if (daily)
      period.noGaRows = Array.from({ length: 28 }, (_, i) => shift(range.startDate, i)).filter(
        (d) => !daily.some((row) => row.date === d.replaceAll('-', '')),
      )
  }
  if (name === 'week' || name === 'priorWeek') continue
  const pages = pageTotals(await search(range, ['page']))
  const queries = await search(range, ['page', 'query'])
  const answers = pageTotals(await search(range, ['page'], true))
  const visits = pageTotals(await ga(range, ['landingPage']))
  const actions = pageTotals(await ga(range, ['landingPage'], true))
  const sources = await ga(range, ['sessionSourceMedium', 'landingPage'])
  period.aiReferrals =
    sources
      ?.filter((r) =>
        /chatgpt|perplexity|claude\.ai|gemini\.google|copilot\.microsoft|grok\.com/i.test(
          r.sessionSourceMedium,
        ),
      )
      .slice(0, 20) ?? null
  period.queries =
    queries
      ?.filter((r) => focus.test(r.query) && !r.query.includes('@'))
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, 24) ?? null
  const paths = [pages, answers, visits, actions].flatMap((data) => (data ? [...data.keys()] : []))
  const all = [...new Set(paths)]
  const get = (rows, p, key) => rows?.get(p)?.[key] ?? null
  period.pages = all
    .map((p) => ({
      page: p,
      clicks: get(pages, p, 'clicks'),
      impressions: get(pages, p, 'impressions'),
      position: get(pages, p, 'position'),
      aiClicks: get(answers, p, 'clicks'),
      aiImpressions: get(answers, p, 'impressions'),
      sessions: get(visits, p, 'sessions'),
      ctaSessions: get(actions, p, 'sessions'),
    }))
    .filter(
      (r) =>
        r.impressions >= 10 ||
        r.sessions >= 2 ||
        r.aiImpressions ||
        r.ctaSessions ||
        focus.test(r.page),
    )
    .sort((a, b) => b.impressions - a.impressions)
}
console.log(JSON.stringify(output, null, 2))
