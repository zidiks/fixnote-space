// No argument imports local results only. --collect resumes GETs without buying tasks.
// --weekly can submit at most one standard batch per seven UTC dates on the original trial.
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { parseEnv } from 'node:util'
import { prompts, summarize } from './fixnote-mentions.mjs'

const prefix = 'ai_optimization/chat_gpt/llm_scraper/'
const root = join(homedir(), '.config', 'fixnote-seo')
const approved = 'ea17e9bccb2b3d5b25a0e18e0ad3f8897345893bac00d90ed78fb5a5d9cd8e9f'
const dayMs = 86400000
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const day = () => new Date().toISOString().slice(0, 10)
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i

function replace(file, content) {
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, content, { mode: 0o600 })
  renameSync(temp, file)
}

function credentials() {
  const env = parseEnv(readFileSync(join(root, 'dataforseo.env'), 'utf8').replace(/^\uFEFF/, ''))
  if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw Error('Missing API credentials')
  return `Basic ${Buffer.from(`${env.DATAFORSEO_LOGIN}:${env.DATAFORSEO_PASSWORD}`).toString('base64')}`
}

async function request(route, tasks) {
  const response = await fetch(`https://api.dataforseo.com/v3/${route}`, {
    method: tasks ? 'POST' : 'GET',
    headers: { Authorization: credentials(), 'Content-Type': 'application/json' },
    body: tasks ? JSON.stringify(tasks) : undefined,
    signal: AbortSignal.timeout(30000),
    redirect: 'error',
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || data?.status_code !== 20000 || !Array.isArray(data?.tasks)) {
    const error = Error(`DataForSEO HTTP ${response.status}, code ${Number(data?.status_code)}`)
    error.code = data?.status_code
    throw error
  }
  return data
}

export function submission(user, previous, today) {
  if (previous && (Date.parse(today) - Date.parse(previous)) / dayMs < 7) return []
  if (createHash('sha256').update(JSON.stringify(prompts)).digest('hex') !== approved)
    throw Error('Prompt list changed. Review before enabling submissions.')
  const rate = user?.price?.ai_optimization?.llm_scraper?.task_post?.priority_normal
  if (
    user?.money?.total !== 1 ||
    !Number.isFinite(user.money.balance) ||
    user.money.balance < 0.03 ||
    user.money.balance > 1 ||
    rate?.length !== 1 ||
    rate[0].cost_type !== 'per_request' ||
    rate[0].cost !== 0.0012
  )
    throw Error('Trial balance or price changed. New tasks disabled.')
  return prompts.map((p) => ({
    keyword: p.prompt,
    location_name: 'United States',
    language_code: p.lang,
    priority: 1,
    force_web_search: true,
    tag: p.id,
  }))
}

async function submit(dir, previous, today, api) {
  const info = (await api('appendix/user_data')).tasks[0]
  const payload = submission(info?.result?.[0], previous, today)
  if (!payload.length) return
  const file = join(dir, `${today}.json`)
  // An ambiguous POST must never be repeated automatically, even after a crash.
  const run = { created: new Date().toISOString(), state: 'sending', tasks: [] }
  writeFileSync(file, JSON.stringify(run), { flag: 'wx', mode: 0o600 })
  const response = await api(`${prefix}task_post`, payload)
  run.tasks = response.tasks.map((t) => ({
    id: t.data?.tag,
    task: t.id,
    code: t.status_code,
    cost: t.cost,
  }))
  run.cost = response.cost
  run.state = 'sent'
  replace(file, JSON.stringify(run, null, 2))
}

export function observation(task, job) {
  const p = prompts.find((p) => p.id === job.id)
  const r = task.result?.[0]
  if (
    !p ||
    task.status_code !== 20000 ||
    task.id !== job.task ||
    task.data?.tag !== p.id ||
    task.data?.keyword !== p.prompt ||
    r?.keyword !== p.prompt ||
    r.language_code !== p.lang ||
    r.location_code !== 2840 ||
    !task.data.force_web_search ||
    typeof r.markdown !== 'string' ||
    !r.markdown.trim()
  )
    throw Error(`Unexpected answer for ${job.id}`)
  const date = new Date(r.datetime).toISOString().slice(0, 10)
  const sources = new Set()
  // Only cited sources belong to the answer. search_results also contains uncited candidates.
  for (const section of [r, ...(r.items ?? [])]) {
    for (const source of section.sources ?? []) {
      if (typeof source?.url !== 'string' || !URL.canParse(source.url)) continue
      const url = new URL(source.url)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue
      sources.add(url.origin + url.pathname)
    }
  }
  return {
    date,
    id: p.id,
    provider: 'chatgpt',
    prompt: p.prompt,
    answer: r.markdown,
    sources: [...sources],
    model: r.model,
    language: p.lang,
    location: 2840,
    search: true,
  }
}

function batches(dir) {
  return readdirSync(dir)
    .filter((n) => /^\d{4}-\d\d-\d\d\.json$/.test(n))
    .sort()
    .map((filename) => {
      const run = read(join(dir, filename))
      if (run.state !== 'sent')
        throw Error(`Unconfirmed POST on ${filename.slice(0, 10)}. Reconcile before resubmitting.`)
      if (
        !Array.isArray(run.tasks) ||
        run.tasks.length > 25 ||
        new Set(run.tasks.map((t) => t.id)).size !== run.tasks.length ||
        run.tasks.some(
          (t) => !prompts.some((p) => p.id === t.id) || (t.code === 20100 && !uuid.test(t.task)),
        )
      )
        throw Error('Invalid task manifest')
      return { ...run, date: filename.slice(0, 10) }
    })
}

export async function collect(
  mode,
  { dir = join(root, 'dataforseo-chatgpt'), api = request, today = day(), pause = sleep } = {},
) {
  if (!['--weekly', '--collect', '--offline'].includes(mode))
    throw Error('Use --offline, --collect or --weekly')
  mkdirSync(dir, { recursive: true })
  let runs = batches(dir)
  const last = runs.at(-1)?.date
  const age = last ? (Date.parse(today) - Date.parse(last)) / dayMs : Infinity
  if (mode === '--weekly' && age >= 7) {
    await submit(dir, last, today, api)
    runs = batches(dir)
  }
  if (!runs.length) return { batches: 0 }
  const cache = join(dir, 'answers.jsonl')
  const rows = []
  const pending = []
  const failures = []
  const save = () => replace(cache, rows.map((row) => `${JSON.stringify(row)}\n`).join(''))
  for (const run of runs) {
    const folder = join(dir, run.date)
    mkdirSync(folder, { recursive: true })
    for (const job of run.tasks) {
      const file = join(folder, `${job.id}.json`)
      if (existsSync(file)) {
        rows.push(observation(read(file), job))
      } else if (job.code === 20100 && Date.parse(today) - Date.parse(run.date) < 28 * dayMs) {
        pending.push({ file, job, date: run.date })
      } else if (run.date === runs.at(-1).date) failures.push([job.id, job.code])
    }
  }
  // Keep the offline report useful even when credentials expire halfway through a batch.
  save()
  if (mode !== '--offline' && pending.length) {
    const until = Date.now() + 45 * 60 * 1000
    let retries = 0
    // The verified trial can intermittently return 40104 for GETs in a batch.
    // Do not retry POSTs. Stop on a persistent verification error.
    async function get(route) {
      try {
        return await api(prefix + route)
      } catch (error) {
        if (error.code !== 40104 || retries >= 2) throw error
        retries++
        await pause(75000)
        return api(prefix + route)
      }
    }
    let firstPass = true
    do {
      let ready
      if (mode === '--weekly' && (!firstPass || age >= 7)) {
        const reply = (await get('tasks_ready')).tasks[0]
        if (reply?.status_code !== 20000) throw Error('Unable to read the task queue')
        ready = new Set((reply.result ?? []).map((t) => t.id))
      }
      for (const row of [...pending]) {
        if (ready && row.date === today && !ready.has(row.job.task)) continue
        const task = (await get(`task_get/advanced/${row.job.task}`)).tasks[0]
        if (!task) throw Error('Empty API reply')
        if ([40601, 40602].includes(task.status_code)) continue
        if (task.status_code !== 20000) {
          failures.push([row.job.id, task.status_code])
        } else {
          const answer = observation(task, row.job)
          replace(row.file, JSON.stringify(task))
          rows.push(answer)
          save()
        }
        pending.splice(pending.indexOf(row), 1)
      }
      firstPass = false
      if (mode === '--collect' || !pending.length || Date.now() >= until) break
      await pause(60000)
    } while (pending.length)
  }
  const recent = runs.at(-1)
  const current = rows.filter((r) => r.date >= recent.date)
  const stats = summarize(current, today).windows[0].platforms.chatgpt
  return {
    submittedOn: recent.date,
    cost: recent.cost,
    checked: stats.checked,
    missing: stats.missing,
    confirmed: stats.confirmed,
    withSiteCitation: stats.withSiteCitation,
    failures,
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    console.log(JSON.stringify(await collect(process.argv[2] ?? '--offline'), null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
