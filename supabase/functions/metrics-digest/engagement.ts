import type { Engagement } from './handler.ts'

// Optional read-only query token, never the public ingestion key. Fixed EU host.
// Cumulative snapshots from repeat tab hides are collapsed per page, including BFCache.
export async function engagement(day: string): Promise<Engagement | null> {
  const project = Deno.env.get('POSTHOG_PROJECT_ID')
  const token = Deno.env.get('POSTHOG_QUERY_TOKEN')
  if (!project || !/^\d+$/.test(project) || !token || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const query = `SELECT count(),median(active),countIf(pricing=1),countIf(active>=10)
    FROM (SELECT properties.view AS page_id, max(toFloat(properties.active_seconds)) AS active,
    max(if(properties.sec_pricing IS NOT NULL,1,0)) AS pricing
    FROM events WHERE event='page_summary' AND properties.$lib='fixnote-beacon'
    AND properties.$pathname='/' AND toDate(toTimeZone(timestamp,'Europe/Minsk'))=toDate('${day}')
    GROUP BY page_id)`
  const res = await fetch(`https://eu.posthog.com/api/projects/${project}/query/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query } }),
    signal: AbortSignal.timeout(4000),
  })
  if (!res.ok) return null
  const row = (await res.json()).results?.[0]
  if (!Array.isArray(row) || row.length !== 4 || !row.every(Number.isFinite)) return null
  const [views, active, pricing, engaged] = row
  return { views, active, pricing, engaged }
}
