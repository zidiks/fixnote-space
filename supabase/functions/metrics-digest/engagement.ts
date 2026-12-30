import type { Engagement } from './handler.ts'

// Optional read-only query token, never the public ingestion key. Fixed EU host.
// Returns PostHog home engagement plus consented visitor counts and exact server-side installer
// downloads (`installer_download` from apps/landing/worker.ts), immune to Cloudflare 1:10 RUM sampling.
export async function engagement(day: string): Promise<Engagement | null> {
  const project = Deno.env.get('POSTHOG_PROJECT_ID')
  const token = Deno.env.get('POSTHOG_QUERY_TOKEN')
  if (!project || !/^\d+$/.test(project) || !token || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const query = `SELECT
    (SELECT count() FROM (SELECT properties.view AS page_id FROM events WHERE event='page_summary' AND properties.$lib='fixnote-beacon' AND properties.$pathname='/' AND toDate(toTimeZone(timestamp,'Europe/Minsk'))=toDate('${day}') GROUP BY page_id)),
    coalesce((SELECT median(active) FROM (SELECT properties.view AS page_id, max(toFloat(properties.active_seconds)) AS active FROM events WHERE event='page_summary' AND properties.$lib='fixnote-beacon' AND properties.$pathname='/' AND toDate(toTimeZone(timestamp,'Europe/Minsk'))=toDate('${day}') GROUP BY page_id)), 0),
    (SELECT countIf(pricing=1) FROM (SELECT properties.view AS page_id, max(if(properties.sec_pricing IS NOT NULL,1,0)) AS pricing FROM events WHERE event='page_summary' AND properties.$lib='fixnote-beacon' AND properties.$pathname='/' AND toDate(toTimeZone(timestamp,'Europe/Minsk'))=toDate('${day}') GROUP BY page_id)),
    (SELECT countIf(active>=10) FROM (SELECT properties.view AS page_id, max(toFloat(properties.active_seconds)) AS active FROM events WHERE event='page_summary' AND properties.$lib='fixnote-beacon' AND properties.$pathname='/' AND toDate(toTimeZone(timestamp,'Europe/Minsk'))=toDate('${day}') GROUP BY page_id)),
    (SELECT uniqExact(distinct_id) FROM events WHERE event='$pageview' AND properties.$lib='fixnote-beacon' AND toDate(toTimeZone(timestamp,'Europe/Minsk'))=toDate('${day}')),
    (SELECT count() FROM events WHERE event='installer_download' AND properties.$lib='fixnote-worker' AND properties.platform='windows' AND toDate(toTimeZone(timestamp,'Europe/Minsk'))=toDate('${day}')),
    (SELECT count() FROM events WHERE event='installer_download' AND properties.$lib='fixnote-worker' AND properties.platform='mac-arm' AND toDate(toTimeZone(timestamp,'Europe/Minsk'))=toDate('${day}')),
    (SELECT count() FROM events WHERE event='installer_download' AND properties.$lib='fixnote-worker' AND properties.platform='mac-intel' AND toDate(toTimeZone(timestamp,'Europe/Minsk'))=toDate('${day}'))`
  const res = await fetch(`https://eu.posthog.com/api/projects/${project}/query/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query } }),
    signal: AbortSignal.timeout(6000),
  })
  if (!res.ok) return null
  const row = (await res.json()).results?.[0]
  if (!Array.isArray(row) || row.length < 4 || !row.slice(0, 4).every(Number.isFinite)) return null
  const [views, active, pricing, engaged, siteVisitors, dlWin, dlMacArm, dlMacIntel] = row
  const hasWorkerDownloads =
    Number.isFinite(dlWin) &&
    Number.isFinite(dlMacArm) &&
    Number.isFinite(dlMacIntel) &&
    dlWin + dlMacArm + dlMacIntel > 0
  return {
    views,
    active,
    pricing,
    engaged,
    ...(Number.isFinite(siteVisitors) ? { siteVisitors } : {}),
    ...(hasWorkerDownloads
      ? {
          installerDownloads: {
            windows: dlWin,
            'mac-arm': dlMacArm,
            'mac-intel': dlMacIntel,
          },
        }
      : {}),
  }
}
