import type { Cohort, DayStats } from './handler.ts'

// Only explicitly selected integer counts leave the server. Missing ≠ zero.
const enough = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 5

export function overviewCounts(stats: DayStats, cohorts: Cohort[] | null) {
  const values: Record<string, number> = {}
  function put(key: string, value: unknown) {
    if (enough(value) || value === 0) values[key] = value
  }
  for (const key of [
    'accounts',
    'active_day',
    'active_7',
    'signups',
    'pro',
    'trialing',
    'trials',
    'first_paid',
    'renewed',
    'canceled',
    'notes_accounts',
    'ai_accounts',
    'shared_total',
    'links_new',
  ] as const)
    put(key, stats[key])
  if (enough(stats.notes_accounts)) put('notes_changed', stats.notes_changed)
  if (enough(stats.ai_accounts)) put('ai_requests', stats.ai_requests)
  for (const channel of ['telegram', 'discord', 'extension'])
    put(channel, stats.capture_total?.[channel])

  // Suppress the rest of the funnel if subtraction would reveal a small drop-off.
  const reg = stats.registration
  if (reg && enough(reg.started)) {
    let previous = reg.started
    for (const stage of ['started', 'confirmed', 'completed', 'synced'] as const) {
      const current = reg[stage]
      if (!enough(current) || (current !== previous && !enough(previous - current))) break
      put(`reg_${stage}`, current)
      previous = current
    }
  }
  // The SQL RPC returns completed weeks in descending order. Choose the most
  // recent eligible cohort, never substitute an older one for a small group.
  for (const week of [1, 4]) {
    const row = cohorts?.find((c) => c.retention.length >= week)
    const retained = row?.retention[week - 1]
    if (!row || !enough(row.signups) || !enough(retained)) continue
    if (retained !== row.signups && !enough(row.signups - retained)) continue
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
