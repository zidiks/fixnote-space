type Counts = Record<string, number | null>
type Row = { source: string; mode: string; term: string } & Record<string, unknown>
export type Snapshot = { day: string; rows: Row[]; checks: Counts | null }
const enough = (x: unknown): x is number =>
  typeof x === 'number' && Number.isSafeInteger(x) && x >= 5
const safe = (x: unknown): x is number => x === 0 || enough(x)

function fields(row: Row) {
  const values: Record<string, number> = {}
  function put(k: string) {
    const n = row[k] ?? 0
    if (safe(n)) values[k] = n
  }
  function pair(base: string, part: string) {
    const n = values[base],
      p = row[part] ?? 0
    if (enough(n) && safe(p) && safe(n - p)) values[part] = p
  }
  put('issued')
  pair('issued', 'used')
  put('activations')
  pair('activations', 'recipients')
  pair('activations', 'friends')
  pair('friends', 'senders')
  pair('friends', 'rewards')
  for (const [base, part] of [
    ['base30', 'paid30'],
    ['base14', 'paid14'],
    ['slots30', 'used30'],
  ]) {
    put(base)
    pair(base, part)
  }
  if (enough(row.unlimited30)) put('unlimited30')
  pair('issued', 'full_links')
  if (enough(values.full_links) && typeof row.hours_to_full === 'number')
    values.hours_to_full = Math.round(row.hours_to_full * 10) / 10
  return values
}

export function reports(s: Snapshot) {
  const all = s.rows.find((r) => r.source === 'all')
  if (!all || !/^\d{4}-\d{2}-\d{2}$/.test(s.day)) throw new Error('Invalid snapshot')
  const totals = fields(all)
  for (const key of [
    'available',
    'claimed',
    'unavailable',
    'exhausted',
    'accepted',
    'blocked',
    'lost',
  ]) {
    const n = s.checks?.[key] ?? 0
    if (safe(n)) totals[key] = n
  }
  const rows = s.rows
    .filter(
      (r) =>
        (enough(r.issued) || enough(r.activations)) &&
        ['manual', 'campaign', 'friend'].includes(r.source) &&
        ['friend', 'shared', 'personal', 'unlimited', 'codes'].includes(r.mode) &&
        ['14d', '1m', '3m', '6m', '12m'].includes(r.term),
    )
    .map((r) => ({ source: r.source, mode: r.mode, term: r.term, values: fields(r) }))
  // Withhold a breakdown when subtracting its cells exposes a small residual.
  for (const key of [
    'issued',
    'used',
    'activations',
    'base30',
    'paid30',
    'base14',
    'paid14',
    'slots30',
    'used30',
    'unlimited30',
  ]) {
    const rest = totals[key] - rows.reduce((sum, r) => sum + (r.values[key] ?? 0), 0)
    if (!safe(rest)) for (const r of rows) delete r.values[key]
  }
  return [
    { source: 'all', mode: 'all', term: 'all', values: totals },
    ...rows
      .filter((r) => enough(r.values.issued) || enough(r.values.activations))
      .map((r) => {
        const values: Counts = {}
        for (const key of [
          'issued',
          'used',
          'activations',
          'base30',
          'paid30',
          'base14',
          'paid14',
          'slots30',
          'used30',
          'unlimited30',
        ]) {
          if (r.values[key] != null) values[key] = r.values[key]
        }
        return { ...r, values }
      }),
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
