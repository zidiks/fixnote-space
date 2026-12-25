import type { Cohort, DayStats } from './handler.ts'

// Only explicitly selected integer counts leave the server. Missing ≠ zero.
export function overviewCounts(stats: DayStats, cohorts: Cohort[] | null) {
  const values: Record<string, number> = {}
  function put(key: string, value: unknown) {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) values[key] = value
  }
  for (const key of [
    'accounts',
    'active_day',
    'active_7',
    'signups',
    'pro',
    'paid_pro',
    'trialing',
    'trials',
    'first_paid',
    'renewed',
    'canceled',
    'notes_accounts',
    'notes_new',
    'notes_changed',
    'ai_requests',
    'ai_hard',
    'shared_new',
    'suby_payments',
    'ai_accounts',
    'shared_total',
    'links_new',
  ] as const)
    put(key, stats[key])
  if (Array.isArray(stats.card_payments)) {
    put(
      'card_payments_count',
      stats.card_payments.reduce(
        (sum, p) => (Number.isSafeInteger(p.count) && p.count >= 0 ? sum + p.count : Number.NaN),
        0,
      ),
    )
  }
  for (const channel of ['telegram', 'discord', 'extension'])
    put(channel, stats.capture_total?.[channel] ?? 0)
  for (const stage of ['started', 'confirmed', 'completed', 'synced'] as const)
    put(`reg_${stage}`, stats.registration?.[stage])

  // The SQL RPC returns completed weeks in descending order. Choose the most
  // recent eligible cohort, including a week with no signups.
  for (const week of [1, 4]) {
    const row = cohorts?.find((c) => c.retention.length >= week)
    const retained = row?.retention[week - 1]
    if (!row) continue
    put(`w${week}_size`, row.signups)
    put(`w${week}_return`, retained)
  }
  return values
}

export async function publishOverview(
  token: string,
  day: string,
  stats: DayStats,
  cohorts: Cohort[] | null,
  send = fetch,
) {
  if (!/^phc_[a-zA-Z0-9_-]+$/.test(token) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new Error('Invalid overview configuration')
  }
  // Deterministic event identity for retries. Noon belongs to the same date in UTC and Minsk.
  const timestamp = new Date(`${day}T12:00:00+03:00`).toISOString()
  const uuid = `53ca0974-9788-4a36-932d-0000${day.replaceAll('-', '')}`
  const body = JSON.stringify({
    api_key: token,
    event: 'fixnote_daily_v1',
    uuid,
    timestamp,
    properties: {
      distinct_id: 'fixnote-aggregate-v1',
      report_day: day,
      $process_person_profile: false,
      $geoip_disable: true,
      $ip: null,
      ...overviewCounts(stats, cohorts),
    },
  })
  const response = await send('https://eu.i.posthog.com/i/v0/e/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(4000),
  })
  await response.body?.cancel()
  if (!response.ok) throw new Error('Overview delivery failed')
}
