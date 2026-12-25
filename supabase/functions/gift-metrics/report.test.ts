import { events, reports } from './report.ts'

const row = {
  source: 'all',
  mode: 'all',
  term: 'all',
  issued: 12,
  used: 9,
  activations: 8,
  recipients: 7,
  base30: 8,
  paid30: 2,
  base14: 12,
  paid14: 5,
}
const s = { day: '2026-12-14', rows: [row], checks: { available: 7, lost: 1 } }
Deno.test('keep small counts and residuals, but never export free text or arbitrary properties', async () => {
  const segment = {
    ...row,
    source: 'campaign',
    mode: 'shared',
    term: '1m',
    issued: 1,
    used: 1,
    activations: 3,
    recipients: 3,
    paid30: 1,
    message: 'private',
  }
  const snapshot = {
    ...s,
    rows: [row, segment, { ...segment, term: 'private' }],
    checks: {
      ...s.checks,
      accepted: 2,
      x_visits: 4,
      x_signups: 1,
      x_activations: 2,
      x_new_activations: 1,
      ny27_a_x_visits: 3,
      ny27_c_x_signups: 1,
      ny27_other_x_signups: 1,
      private: 123,
    },
  }
  const [total, detail, ...others] = reports(snapshot)
  const v = total.values
  if (
    v.used !== 9 ||
    v.recipients !== 7 ||
    v.paid30 !== 2 ||
    v.accepted !== 2 ||
    v.lost !== 1 ||
    v.x_visits !== 4 ||
    v.x_signups !== 1 ||
    v.x_activations !== 2 ||
    v.x_new_activations !== 1 ||
    v.ny27_a_x_visits !== 3 ||
    v.ny27_b_x_visits !== 0 ||
    v.ny27_c_x_signups !== 1 ||
    'ny27_other_x_signups' in v ||
    detail.values.issued !== 1 ||
    detail.values.activations !== 3 ||
    detail.values.paid30 !== 1 ||
    'x_visits' in detail.values ||
    others.length
  )
    throw new Error('counts')
  const batch = await events(snapshot)
  if (
    batch.length !== 2 ||
    batch[0].uuid === batch[1].uuid ||
    JSON.stringify(batch).includes('private') ||
    JSON.stringify(batch) !== JSON.stringify(await events(snapshot))
  )
    throw new Error('payload')
})

Deno.test('retain deleted-link activations, empty aggregates and fractional hours', () => {
  const deleted = {
    source: 'deleted',
    mode: 'unknown',
    term: 'unknown',
    issued: null,
    activations: 1,
  }
  const [total, detail] = reports({
    ...s,
    rows: [{ ...row, full_links: 1, hours_to_full: 1.55, used30: null }, deleted],
  })
  if (
    detail.values.issued !== 0 ||
    detail.values.activations !== 1 ||
    total.values.hours_to_full !== 1.6 ||
    total.values.used30 !== 0 ||
    total.values.blocked !== 0
  )
    throw new Error('empty group')
})

Deno.test('invalid metrics never become PostHog properties', () => {
  const [{ values }] = reports({
    ...s,
    rows: [{ ...row, issued: -1, paid30: 1.5, used: 'secret', hours_to_full: Infinity }],
    checks: { lost: -1, accepted: NaN },
  })
  for (const key of ['issued', 'paid30', 'used', 'hours_to_full', 'lost', 'accepted'])
    if (key in values) throw new Error(key)
})
