import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import {
  type Cohort,
  type DayStats,
  type DigestDeps,
  formatDigest,
  HELP,
  handle,
  reportDay,
} from './handler.ts'

const post = () => new Request('http://fn/metrics-digest', { method: 'POST' })

const stats: DayStats = {
  accounts: 1204,
  signups: 9,
  active_day: 88,
  active_7: 146,
  active_7_before: 138,
  pro: 37,
  paid_pro: 3,
  trialing: 12,
  trials: 4,
  first_paid: 2,
  renewed: 1,
  canceled: 0,
  card_payments: [{ currency: 'USD', count: 2, sum: 15.98 }],
  suby_payments: 1,
  notes_new: 312,
  notes_changed: 1020,
  notes_accounts: 61,
  ai_requests: 1240,
  ai_hard: 138,
  ai_accounts: 54,
  shared_new: 3,
  shared_total: 41,
  links_new: 5,
  capture_new: { telegram: 2 },
  capture_total: { telegram: 30, extension: 4 },
}

const cohort: Cohort = {
  week: '2026-11-09',
  signups: 40,
  trial: 18,
  paid: 5,
  renewed: 1,
  canceled: 2,
  notes5: 15,
  devices2: 8,
  ai: 20,
  capture: 5,
  retention: [24],
}

// Tuesday 2026-11-17, 06:00 UTC = 09:00 in Minsk.
const TUESDAY = Date.UTC(2026, 10, 17, 6)
const MONDAY = Date.UTC(2026, 10, 16, 6)

function deps(over: Partial<DigestDeps> = {}) {
  const sent: string[] = []
  const photos: { bytes: number; caption: string }[] = []
  const claimed = new Set<string>()
  const d: DigestDeps = {
    now: TUESDAY,
    claim: async (day) => {
      if (claimed.has(day)) return false
      claimed.add(day)
      return true
    },
    release: async (day) => void claimed.delete(day),
    day: async () => stats,
    cohorts: async () => [cohort],
    site: async () => ({
      visits: 412,
      pageviews: 980,
      referrers: [
        ['', 200],
        ['x.com', 40],
      ],
      countries: [['United States', 120]],
      downloads: { windows: 19, 'mac-arm': 3, 'mac-intel': 1 },
    }),
    series: async () => [
      { day: '2026-11-15', signups: 6, active_day: 80 },
      { day: '2026-11-16', signups: 9, active_day: 88 },
    ],
    siteSeries: async () => [
      { day: '2026-11-15', visits: 350, downloads: 15 },
      { day: '2026-11-16', visits: 412, downloads: 23 },
    ],
    renderChart: async () => new Uint8Array([137, 80, 78, 71]),
    send: async (text) => void sent.push(text),
    sendPhoto: async (photo, caption) => void photos.push({ bytes: photo.length, caption }),
    chatId: '493608410',
    webhookSecret: 'hook-secret',
    ...over,
  }
  return { d, sent, photos, claimed }
}

const message = (text: string, chat: number | string = 493608410, secret = 'hook-secret') =>
  new Request('http://fn/metrics-digest', {
    method: 'POST',
    headers: { 'X-Telegram-Bot-Api-Secret-Token': secret },
    body: JSON.stringify({ update_id: 1, message: { chat: { id: chat }, text } }),
  })

Deno.test('a command sends a photo report and leaves the daily one alone', async () => {
  const { d, photos, claimed } = deps()
  assertEquals((await handle(message('/today'), d)).status, 200)
  // 06:00 UTC on Tuesday is 09:00 in Minsk: today so far.
  assertStringIncludes(photos[0]?.caption ?? '', '📊 Fixnote · вт, 17 ноября (до 09:00)')
  assertStringIncludes(photos[0]?.caption ?? '', '23 скачать (5.6% · Win 19 / Mac 4)')
  assertEquals(claimed.size, 0)

  // The daily report still goes out afterwards.
  await handle(post(), d)
  assertEquals(photos.length, 2)
  assertStringIncludes(photos[1]?.caption ?? '', 'пн, 16 ноября')
})

Deno.test('/yesterday, /week sends cohorts as a second message, help for anything else', async () => {
  const { d, sent, photos } = deps()
  await handle(message('/yesterday@fixnote_metrics_bot'), d)
  assertStringIncludes(photos[0]?.caption ?? '', '📊 Fixnote · пн, 16 ноября')
  assertEquals(sent.length, 0)
  await handle(message('/week'), d)
  assertEquals(photos.length, 2)
  assertStringIncludes(sent[0] ?? '', 'Когорты по неделям')
  await handle(message('hello'), d)
  assertEquals(sent[1], HELP)
})

Deno.test('commands only from the report chat, only with the webhook secret', async () => {
  const { d, sent, photos } = deps()
  assertEquals((await handle(message('/today', 111), d)).status, 200)
  assertEquals((await handle(message('/today', 493608410, 'wrong'), d)).status, 403)
  const off = deps({ webhookSecret: null })
  assertEquals((await handle(message('/today'), off.d)).status, 403)
  assertEquals(sent.length + photos.length + off.sent.length + off.photos.length, 0)
})

Deno.test('a command that fails says so and still answers Telegram with 200', async () => {
  const { d, sent } = deps({
    day: async () => {
      throw new Error('db down')
    },
  })
  assertEquals((await handle(message('/today'), d)).status, 200)
  assertStringIncludes(sent[0] ?? '', 'Не получилось собрать отчёт')
})

Deno.test('the report is about yesterday in Minsk', () => {
  // 23:30 UTC on the 16th is already the 17th in Minsk.
  assertEquals(reportDay(Date.UTC(2026, 10, 16, 23, 30)), { day: '2026-11-16', monday: false })
  assertEquals(reportDay(MONDAY), { day: '2026-11-15', monday: true })
})

Deno.test('sends the day once with chart photo, skips duplicate', async () => {
  const { d, photos } = deps()
  assertEquals((await handle(post(), d)).status, 200)
  assertEquals(photos.length, 1)
  assertStringIncludes(photos[0]?.caption ?? '', '📊 Fixnote · пн, 16 ноября')
  assertStringIncludes(
    photos[0]?.caption ?? '',
    '🌐 Сайт: 412 визитов → 23 скачать (5.6% · Win 19 / Mac 4)',
  )
  assertStringIncludes(photos[0]?.caption ?? '', 'топ: напрямую 200, x.com 40')

  assertEquals(await (await handle(post(), d)).json(), { skipped: true })
  assertEquals(photos.length, 1)
})

Deno.test('falls back to text when chart rendering fails', async () => {
  const { d, sent, photos } = deps({ renderChart: async () => null })
  assertEquals((await handle(post(), d)).status, 200)
  assertEquals(photos.length, 0)
  assertEquals(sent.length, 1)
  assertStringIncludes(sent[0] ?? '', '👤 Продукт: +9 акк (1 204)')
})

Deno.test('cohorts only on Mondays (separate message)', async () => {
  const tuesday = deps()
  await handle(post(), tuesday.d)
  assertEquals(tuesday.sent.length, 0)

  const empty = { ...cohort, week: '2026-11-02', signups: 0, trial: 0, paid: 0, retention: [] }
  let cutoff = ''
  const monday = deps({
    now: MONDAY,
    cohorts: async (day) => {
      cutoff = day
      return [cohort, empty]
    },
  })
  await handle(post(), monday.d)
  // A week nobody signed up in is left out.
  assertEquals(monday.sent[0]?.includes('02.11'), false)
  assertEquals(cutoff, '2026-11-16')
  assertStringIncludes(monday.sent[0] ?? '', '09.11: 40 → триал 18 (45%) → оплата 5 (13%)')
  assertStringIncludes(monday.sent[0] ?? '', 'retention: W1 60%')
})

Deno.test('leaves out site block when Cloudflare failed or is not set up', async () => {
  const { d, photos } = deps({
    site: async () => {
      throw new Error('Cloudflare 401')
    },
    siteSeries: async () => [],
  })
  assertEquals((await handle(post(), d)).status, 200)
  assertEquals(photos[0]?.caption.includes('Сайт'), false)
  assertStringIncludes(photos[0]?.caption ?? '', '👤 Продукт: +9 акк (1 204)')
})

Deno.test('a message that did not go out can be sent again', async () => {
  let fail = true
  const { d, photos } = deps({
    sendPhoto: async (photo, caption) => {
      if (fail) throw new Error('Telegram 502')
      photos.push({ bytes: photo.length, caption })
    },
    send: async () => {
      if (fail) throw new Error('Telegram 502')
    },
  })
  assertEquals((await handle(post(), d)).status, 500)
  fail = false
  assertEquals((await handle(post(), d)).status, 200)
  assertEquals(photos.length, 1)
})

Deno.test('does nothing without the bot, and only on POST', async () => {
  const { d } = deps({ send: null })
  assertEquals((await handle(post(), d)).status, 503)
  const get = new Request('http://fn/metrics-digest')
  assertEquals((await handle(get, deps().d)).status, 405)
})

Deno.test('formats the day compactly without names, only counts', () => {
  const text = formatDigest('2026-11-16', stats, null, null)
  assertStringIncludes(text, '👤 Продукт: +9 акк (1 204) · DAU 88 · WAU 146 (+6%)')
  assertStringIncludes(text, '⭐ Pro: 37 · платных 3 · триал 12 (+4) · оплат 2+1 · отмен 0')
  assertStringIncludes(text, 'выручка: 15.98 USD (2) · Suby 1')
  assertStringIncludes(text, 'заметки +312 · AI 1 240 (54 акк)')
})

Deno.test('a missing paid breakdown stays unknown while a reported zero is shown', () => {
  const old = { ...stats }
  delete old.paid_pro
  assertStringIncludes(formatDigest('2026-11-16', old, null, null), 'платных —')
  assertStringIncludes(
    formatDigest('2026-11-16', { ...stats, paid_pro: 0 }, null, null),
    'платных 0',
  )
})

Deno.test('signup cohort and page summaries have separate denominators', () => {
  const text = formatDigest(
    '2026-12-10',
    { ...stats, registration: { started: 12, confirmed: 10, completed: 8, synced: 6 } },
    null,
    null,
    { engagement: { views: 10, active: 17, engaged: 6, pricing: 3 } },
  )
  assertStringIncludes(text, '12 → почта 10 → ключи 8 → есть синхр. заметки 6')
  assertStringIncludes(text, 'медиана 17 с · ≥10 с 60% · тарифы 30%')
})

Deno.test('overview is daily only and a delivery error never unlocks the Telegram report', async () => {
  const calls: string[] = []
  const { d, claimed } = deps({
    overview: async (day) => {
      calls.push(day)
      throw new Error('test delivery failure')
    },
  })
  await handle(message('/week'), d)
  assertEquals(calls, [])
  assertEquals((await handle(post(), d)).status, 200)
  assertEquals(await (await handle(post(), d)).json(), { skipped: true })
  assertEquals(calls, ['2026-11-16'])
  assertEquals(claimed.size, 1)
})

Deno.test('overview emits only numeric allowed counts, includes small groups and deduplicates retries', async () => {
  const { overviewCounts, publishOverview } = await import('./overview.ts')
  const input = {
    ...stats,
    email: 'private@example.org',
    user_id: 55555,
    ai_accounts: 1,
    registration: { started: 24, confirmed: 15, completed: 14, synced: 13 },
    capture_total: { telegram: 15, arbitrary: 400 },
  }
  const values = overviewCounts(input, [cohort])
  assertEquals(values, {
    accounts: 1204,
    signups: 9,
    active_day: 88,
    active_7: 146,
    pro: 37,
    paid_pro: 3,
    trials: 4,
    first_paid: 2,
    renewed: 1,
    card_payments_count: 2,
    suby_payments: 1,
    notes_new: 312,
    ai_accounts: 1,
    ai_requests: 1240,
    ai_hard: 138,
    shared_new: 3,
    extension: 0,
    discord: 0,
    reg_completed: 14,
    reg_synced: 13,
    trialing: 12,
    canceled: 0,
    notes_changed: 1020,
    notes_accounts: 61,
    shared_total: 41,
    links_new: 5,
    telegram: 15,
    reg_started: 24,
    reg_confirmed: 15,
    w1_size: 40,
    w1_return: 24,
  })
  const bodies: string[] = []
  const send = async (url: string | Request | URL, init?: RequestInit) => {
    assertEquals(String(url), 'https://eu.i.posthog.com/i/v0/e/')
    assertEquals(init?.redirect, 'error')
    bodies.push(String(init?.body))
    return new Response('ok')
  }
  for (let i = 0; i < 2; i++) await publishOverview('phc_test', '2026-12-12', input, [cohort], send)
  assertEquals(bodies[0], bodies[1])
  const payload = JSON.parse(bodies[0] ?? '')
  assertEquals(payload.properties, {
    distinct_id: 'fixnote-aggregate-v1',
    report_day: '2026-12-12',
    $process_person_profile: false,
    $geoip_disable: true,
    $ip: null,
    ...values,
  })
  assertEquals(payload.timestamp, '2026-12-12T09:00:00.000Z')
  assertEquals(payload.uuid.length, 36)
})

Deno.test('overview includes tiny and zero cohorts, totals card transactions across currencies and omits invalid counts', async () => {
  const { overviewCounts } = await import('./overview.ts')
  const result = overviewCounts(
    {
      ...stats,
      notes_new: -1,
      ai_requests: 2.5,
      card_payments: [...stats.card_payments, { currency: 'EUR', count: 1, sum: 5 }],
      registration: { started: 2, confirmed: 2, completed: 1, synced: 0 },
    },
    [
      { ...cohort, signups: 1, retention: [0] },
      { ...cohort, signups: 3, retention: [1, 0, 0, 2] },
    ],
  )
  assertEquals([result.w1_size, result.w1_return, result.w4_size, result.w4_return], [1, 0, 3, 2])
  assertEquals(result.card_payments_count, 3)
  assertEquals(
    [result.reg_started, result.reg_confirmed, result.reg_completed, result.reg_synced],
    [2, 2, 1, 0],
  )
  assertEquals([result.ai_requests, result.notes_new], [undefined, undefined])
  assertEquals(overviewCounts({ ...stats, card_payments: [] }, null).card_payments_count, 0)
})

Deno.test('reconciles Cloudflare 0-visit ABR sampling with series/countries/PostHog and prefers exact Worker downloads', async () => {
  const { d, photos } = deps({
    site: async () => ({
      visits: 0,
      pageviews: 0,
      referrers: [
        ['chatgpt.com', 10],
        ['fixnote.space', 0],
      ],
      countries: [['IE', 10]],
      downloads: { windows: 4, 'mac-arm': 10 },
    }),
    siteSeries: async () => [
      { day: '2026-11-14', visits: 10, downloads: 2 },
      { day: '2026-11-15', visits: 20, downloads: 3 },
      { day: '2026-11-16', visits: 10, downloads: 14 },
    ],
    engagement: async () => ({
      views: 4,
      active: 25,
      pricing: 1,
      engaged: 3,
      siteVisitors: 8,
      installerDownloads: { windows: 1, 'mac-arm': 2, 'mac-intel': 0 },
    }),
  })
  assertEquals((await handle(post(), d)).status, 200)
  const caption = photos[0]?.caption ?? ''
  assertStringIncludes(caption, '🌐 Сайт: 10 визитов')
  assertStringIncludes(caption, '3 скачать (30.0% · Win 1 / Mac 2)')
  assertEquals(caption.includes(': 0 визитов'), false)
  assertEquals(caption.includes('(-100%)'), false)
  assertEquals(caption.includes('fixnote.space 0'), false)
})
