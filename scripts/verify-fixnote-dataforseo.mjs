import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { collect, observation, submission } from './fixnote-dataforseo.mjs'
import { prompts, readMentions } from './fixnote-mentions.mjs'

const trial = {
  money: { total: 1, balance: 0.97 },
  price: {
    ai_optimization: {
      llm_scraper: { task_post: { priority_normal: [{ cost: 0.0012, cost_type: 'per_request' }] } },
    },
  },
}
const today = '2026-12-27'
const folder = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fixnote-dfs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const reply = (id, p) => ({
  id,
  status_code: 20000,
  data: { tag: p.id, keyword: p.prompt, force_web_search: true },
  result: [
    {
      keyword: p.prompt,
      location_code: 2840,
      language_code: p.lang,
      datetime: `${today} 11:15:00 +00:00`,
      markdown: 'A different product.',
      search_results: [{ url: 'https://fixnote.space/' }],
      sources: [{ url: 'https://example.org/a?tracking=x#ref' }],
      items: [
        {
          sources: [
            { url: 'https://example.org/a' },
            { url: 'https://example.org/b' },
            { url: 'javascript:invalid' },
          ],
        },
      ],
    },
  ],
})
test('submit only approved public prompts within trial budget, skip same week', () => {
  const batch = submission(trial, '2026-12-20', today)
  assert.equal(batch.length, 25)
  assert.ok(
    batch.every(
      (x) => x.priority === 1 && x.location_name === 'United States' && x.force_web_search,
    ),
  )
  assert.deepEqual(submission(trial, '2026-12-21', today), [])
  for (const money of [{ total: 51, balance: 50 }, { total: 1, balance: 0.029 }, { total: 1 }])
    assert.throws(() => submission({ ...trial, money }, null, today), /disabled/)
  assert.throws(() => submission({ ...trial, price: {} }, null, today), /disabled/)
})

test('exclude search candidates, strip tracking and reject mismatched responses', () => {
  const task = reply(randomUUID(), prompts[1])
  const job = { task: task.id, id: prompts[1].id }
  assert.deepEqual(observation(task, job).sources, [
    'https://example.org/a',
    'https://example.org/b',
  ])
  assert.throws(() => observation(task, { ...job, id: 'q01' }))
  task.result[0].language_code = 'ru'
  assert.throws(() => observation(task, job))
})

test('recover from interrupted collection, skip duplicates and preserve the original date', async (t) => {
  const dir = folder(t)
  const ids = prompts.map(() => randomUUID())
  let posted = 0
  let fail = true
  async function api(route, requests) {
    if (route === 'appendix/user_data') return { tasks: [{ result: [trial] }] }
    if (route.endsWith('/task_post')) {
      posted++
      return {
        cost: 0.03,
        tasks: requests.map((data, i) => ({ data, id: ids[i], cost: 0.0012, status_code: 20100 })),
      }
    }
    if (route.endsWith('/tasks_ready'))
      return { tasks: [{ status_code: 20000, result: ids.map((id) => ({ id })) }] }
    const id = route.split('/').at(-1)
    if (fail && id === ids[4]) throw Error('interrupted')
    return { tasks: [reply(id, prompts[ids.indexOf(id)])] }
  }
  await assert.rejects(collect('--weekly', { dir, today, api }), /interrupted/)
  assert.equal((await collect('--offline', { dir, today, api })).checked, 4)
  fail = false
  const report = await collect('--weekly', { dir, today: '2026-12-28', api })
  assert.equal(posted, 1)
  assert.equal(report.checked, 25)
  const file = join(dir, 'answers.jsonl')
  const result = readMentions(today, file).windows[0].platforms.chatgpt
  assert.equal(result.confirmed, 0)
  assert.equal(result.withSiteCitation, 0)
  assert.deepEqual(result.topDomains, [['example.org', 25]])
  const before = readFileSync(file, 'utf8')
  await collect('--weekly', { dir, today, api: () => assert.fail('unexpected API call') })
  assert.equal(readFileSync(file, 'utf8'), before)
})
test('never replay an ambiguous POST', async (t) => {
  const dir = folder(t)
  let calls = 0
  const api = async (route) => {
    if (route === 'appendix/user_data') return { tasks: [{ result: [trial] }] }
    calls++
    throw Error('timeout')
  }
  await assert.rejects(collect('--weekly', { dir, today, api }), /timeout/)
  await assert.rejects(collect('--weekly', { dir, today, api }), /Unconfirmed/)
  assert.equal(calls, 1)
})
