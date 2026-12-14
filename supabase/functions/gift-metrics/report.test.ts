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
Deno.test('hide small groups, differences and private fields', () => {
  const [r] = reports(s)
  const v = r.values
  if (
    v.issued !== 12 ||
    v.activations !== 8 ||
    v.paid14 !== 5 ||
    v.available !== 7 ||
    'used' in v ||
    'recipients' in v ||
    'lost' in v ||
    'paid30' in v
  )
    throw new Error('suppression')
})
Deno.test('stable event IDs and bounded segments', async () => {
  const segment = { ...row, source: 'campaign', mode: 'shared', term: '1m', message: 'private' }
  const data = { ...s, rows: [row, segment, { ...segment, term: 'private' }] }
  const batch = await events(data)
  if (
    batch.length !== 2 ||
    batch[0].uuid === batch[1].uuid ||
    JSON.stringify(batch).includes('private') ||
    JSON.stringify(batch) !== JSON.stringify(await events(data))
  )
    throw new Error('payload')
  if (reports({ ...s, rows: [row, { ...segment, issued: 10, activations: 2 }] }).length !== 1)
    throw new Error('small residual')
})

Deno.test('one shared link can have a large audience without exposing small issuance counts', () => {
  const aggregate = {
    source: 'all',
    mode: 'all',
    term: 'all',
    issued: 1,
    activations: 100,
    used: 1,
  }
  const split = { ...aggregate, source: 'campaign', mode: 'shared', term: '3m' }
  const result = reports({ ...s, rows: [aggregate, split] })
  if (result.length !== 2 || result[1].values.activations !== 100 || 'issued' in result[1].values)
    throw new Error('shared audience')
})
