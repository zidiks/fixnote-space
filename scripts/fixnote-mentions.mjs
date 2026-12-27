// Compare snapshots of real answers. Never send prompts, URLs or answer text to another service.
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const prompts = JSON.parse(
  readFileSync(new URL('./fixnote-prompts.json', import.meta.url), 'utf8'),
)
export const providers = ['chatgpt', 'perplexity', 'claude', 'google-ai-mode']
const day = 86400000
const dir = join(homedir(), '.config', 'fixnote-seo')
const defaultFeeds = [
  join(dir, 'ai-mentions.jsonl'),
  join(dir, 'dataforseo-chatgpt', 'answers.jsonl'),
]
if (
  prompts.length !== 25 ||
  new Set(prompts.map((p) => p.id)).size !== 25 ||
  new Set(prompts.map((p) => p.prompt)).size !== 25
)
  throw Error('Expected 25 unique prompts')

function citation(value) {
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
    return url.origin + url.pathname
  } catch {
    return null
  }
}

export function classify({ answer, sources }) {
  const cited = [...new Set(sources.map(citation).filter(Boolean))]
  const hostMatch = (host, domain) => host === domain || host.endsWith(`.${domain}`)
  const official = cited.filter((s) => hostMatch(new URL(s).hostname, 'fixnote.space'))
  const wrong =
    cited.some((s) =>
      ['fixnote.app', 'fixnote.com'].some((domain) => hostMatch(new URL(s).hostname, domain)),
    ) || /(?:^|[^\w-])fixnote\.(?:app|com)(?![\w-]|\.\w)/i.test(answer)
  const named = /(?:^|[^\p{L}\d_-])fixnote(?![\p{L}\d_-])/iu.test(answer)
  const matched = /(?:^|[^\w-])fixnote\.space(?![\w-]|\.\w)/i.test(answer)
  const status = wrong
    ? 'check_domain'
    : matched || (named && official.length)
      ? 'confirmed'
      : named
        ? 'ambiguous'
        : official.length
          ? 'citation_only'
          : 'absent'
  return { status, official, cited }
}

export function summarize(records, asOf) {
  const end = Date.parse(asOf)
  const result = { asOf, tracked: prompts.length, invalidRows: 0, windows: [] }
  const parsed = []
  for (const row of records) {
    const p = prompts.find((p) => p.id === row?.id)
    const stamp = Date.parse(row?.date)
    if (
      !p ||
      !providers.includes(row?.provider) ||
      !Number.isFinite(stamp) ||
      new Date(stamp).toISOString().slice(0, 10) !== row.date ||
      stamp > end ||
      typeof row.answer !== 'string' ||
      !row.answer.trim() ||
      !Array.isArray(row.sources) ||
      row.sources.some((s) => !citation(s)) ||
      (row.prompt !== undefined && row.prompt !== p.prompt)
    ) {
      result.invalidRows++
      continue
    }
    parsed.push({
      id: p.id,
      lang: p.lang,
      date: row.date,
      provider: row.provider,
      age: (end - stamp) / day,
      ...classify(row),
    })
  }
  for (const offset of [0, 28]) {
    const window = {
      from: new Date(end - (offset + 27) * day).toISOString().slice(0, 10),
      to: new Date(end - offset * day).toISOString().slice(0, 10),
      platforms: {},
      topThirdParty: [],
    }
    const counts = new Map()
    for (const provider of providers) {
      const latest = new Map()
      for (const row of parsed) {
        if (row.age < offset || row.age >= offset + 28 || row.provider !== provider) continue
        if (!latest.has(row.id) || latest.get(row.id).date <= row.date) latest.set(row.id, row)
      }
      const rows = [...latest.values()]
      const domains = new Map()
      for (const row of rows) {
        const hosts = new Set(row.cited.map((link) => new URL(link).hostname.replace(/^www\./, '')))
        for (const host of hosts) domains.set(host, (domains.get(host) ?? 0) + 1)
      }
      for (const row of rows)
        for (const link of row.cited)
          if (!row.official.includes(link)) counts.set(link, (counts.get(link) ?? 0) + 1)
      const hits = rows.filter((r) => r.status === 'confirmed').length
      window.platforms[provider] = {
        checked: rows.length,
        missing: prompts.length - rows.length,
        confirmed: rows.length ? hits : null,
        share: rows.length ? Number((hits / rows.length).toFixed(3)) : null,
        withSiteCitation: rows.length ? rows.filter((r) => r.official.length).length : null,
        topDomains: [...domains].sort((a, b) => b[1] - a[1]).slice(0, 10),
        observations: rows.map(({ id, lang, date, status, official }) => ({
          id,
          lang,
          date,
          status,
          official,
        })),
      }
    }
    window.topThirdParty = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 20)
    result.windows.push(window)
  }
  return result
}

export function readMentions(asOf, path) {
  const records = []
  for (const feed of path === undefined ? defaultFeeds : [path]) {
    try {
      const source = readFileSync(feed, 'utf8').replace(/^\uFEFF/, '')
      for (const line of source.split(/\r?\n/)) {
        if (!line.trim()) continue
        try {
          records.push(JSON.parse(line))
        } catch {
          records.push(null)
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') return { asOf, error: 'Cannot read local AI observations' }
    }
  }
  return summarize(records, asOf)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const today = new Date().toISOString().slice(0, 10)
  const report =
    process.argv[2] === '--prompts'
      ? prompts
      : readMentions(process.argv[3] ?? today, process.argv[2])
  console.log(JSON.stringify(report, null, 2))
}
