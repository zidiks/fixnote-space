type Counts = Record<string, number | null>
type Row = { source: string; mode: string; term: string } & Record<string, unknown>
export type Snapshot = { day: string; rows: Row[]; checks: Counts | null }
const counts = [
  'issued',
  'used',
  'activations',
  'recipients',
  'friends',
  'senders',
  'rewards',
  'base30',
  'paid30',
  'base14',
  'paid14',
  'slots30',
  'used30',
  'unlimited30',
  'full_links',
] as const
const xCounters = ['x_visits', 'x_signups', 'x_activations', 'x_new_activations']
const checks = [
  'available',
  'claimed',
  'unavailable',
  'exhausted',
  'accepted',
  'blocked',
  'lost',
  ...xCounters,
  ...['ny27_a', 'ny27_b', 'ny27_c'].flatMap((variant) =>
    xCounters.map((key) => `${variant}_${key}`),
  ),
] as const

// PostHog only receives the named numeric fields, including zeros and small cohorts.
// SQL aggregates with no rows return NULL. Missing or invalid input is not a count.
function fields(row: Row) {
  const values: Record<string, number> = {}
  for (const key of counts) {
    const n = row[key] === null ? 0 : row[key]
    if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) values[key] = n
  }
  const hours = row.hours_to_full
  if (typeof hours === 'number' && Number.isFinite(hours) && hours >= 0)
    values.hours_to_full = Math.round(hours * 10) / 10
  return values
}

function segment(r: Row) {
  if (r.source === 'deleted') return r.mode === 'unknown' && r.term === 'unknown'
  return (
    ['manual', 'campaign', 'friend'].includes(r.source) &&
    ['friend', 'shared', 'personal', 'unlimited', 'codes'].includes(r.mode) &&
    ['14d', '1m', '3m', '6m', '12m'].includes(r.term)
  )
}

export function reports(s: Snapshot) {
  const all = s.rows.find((r) => r.source === 'all' && r.mode === 'all' && r.term === 'all')
  if (!all || !/^\d{4}-\d{2}-\d{2}$/.test(s.day)) throw new Error('Invalid snapshot')
  const totals = fields(all)
  for (const key of checks) {
    const n = s.checks?.[key] ?? 0
    if (Number.isSafeInteger(n) && n >= 0) totals[key] = n
  }
  return [
    { source: 'all', mode: 'all', term: 'all', values: totals },
    ...s.rows
      .filter(segment)
      .map((r) => ({ source: r.source, mode: r.mode, term: r.term, values: fields(r) })),
  ]
}

export async function events(snapshot: Snapshot) {
  return await Promise.all(
    reports(snapshot).map(async ({ source, mode, term, values }) => {
      const bytes = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(['gift-v1', snapshot.day, source, mode, term].join('/')),
      )
      const h = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
      const uuid = [
        h.slice(0, 8),
        h.slice(8, 12),
        `5${h.slice(13, 16)}`,
        `a${h.slice(17, 20)}`,
        h.slice(20, 32),
      ].join('-')
      return {
        event: 'fixnote_gifts_v1',
        uuid,
        timestamp: new Date(`${snapshot.day}T12:00:00+03:00`).toISOString(),
        properties: {
          distinct_id: 'fixnote-aggregate-v1',
          $process_person_profile: false,
          $geoip_disable: true,
          $ip: null,
          report_day: snapshot.day,
          gift_source: source,
          gift_mode: mode,
          gift_term: term,
          ...values,
        },
      }
    }),
  )
}
