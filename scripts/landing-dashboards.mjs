// Print the deployment manifest without credentials. Apply only to an explicitly chosen project.
// Keep write credentials out of the landing Worker and metrics-digest.
const sections = [
  'intro',
  'experience',
  'voice',
  'tidy',
  'recall',
  'integrations',
  'privacy',
  'pricing',
  'faq',
  'closing',
]
const source =
  "FROM events WHERE timestamp >= now() - INTERVAL 30 DAY AND properties.$lib='fixnote-beacon' AND properties.view IS NOT NULL"
const home = source + " AND properties.$pathname='/'"
const snapshots = home + " AND event='page_summary' GROUP BY properties.view"
const dashboards = {
  'Fixnote • Traffic': {
    'Sources and devices': `SELECT properties.source, properties.utm_campaign, properties.device, properties.lang, count() AS views, uniq(distinct_id) AS tabs ${source} AND event='$pageview' GROUP BY 1,2,3,4 ORDER BY views DESC LIMIT 100`,
    'Visitor countries (Cloudflare)': `SELECT properties.visitor_country, count() AS views, uniq(distinct_id) AS tabs ${source} AND event='$pageview' GROUP BY 1 ORDER BY views DESC`,
    'Home • seconds and engagement': `SELECT count() AS summaries, median(active) AS active_p50, median(visible) AS visible_p50, median(elapsed) AS elapsed_p50, round(100*avg(if(active>=10,1,0)),1) AS engaged_pct, median(depth) AS depth_p50 FROM (SELECT max(toFloat(properties.active_seconds)) AS active,max(toFloat(properties.visible_seconds)) AS visible,max(toFloat(properties.elapsed_seconds)) AS elapsed,max(toFloat(properties.scroll_depth)) AS depth ${snapshots})`,
  },
  'Fixnote • Home': {
    'Section reach and median visible seconds': sections
      .map(
        (s) =>
          `SELECT '${s}' AS section,count(seconds) AS reached,round(100*count(seconds)/nullIf(count(),0),1) AS reach_pct,median(seconds) AS visible_p50 FROM (SELECT max(toFloat(properties.sec_${s})) AS seconds ${snapshots})`,
      )
      .join(' UNION ALL '),
    'Home actions per view': `SELECT event,properties.cta_id,count() AS clicks,uniq(properties.view) AS views, round(100*uniq(properties.view)/nullIf((SELECT count() ${home} AND event='$pageview'),0),1) AS pct_views ${home} AND event IN ('open_web_app','download_page_click','download_click','demo_click','outbound_click') GROUP BY 1,2 ORDER BY views DESC`,
  },
  'Fixnote • Actions': {
    'Clicks by page and placement': `SELECT properties.$pathname,event,properties.cta_id,properties.platform,count() AS clicks,uniq(distinct_id) AS tabs ${source} AND event NOT IN ('$pageview','page_summary') GROUP BY 1,2,3,4 ORDER BY clicks DESC LIMIT 100`,
    'FAQ and pricing': `SELECT event,properties.lang,properties.question,properties.plan,count() AS actions ${source} AND event IN ('faq_open','pricing_toggle') GROUP BY 1,2,3,4 ORDER BY actions DESC`,
  },
}
if (!process.argv.includes('--apply')) console.log(JSON.stringify(dashboards, null, 2))
else {
  const { POSTHOG_PROJECT_ID: id, POSTHOG_SETUP_TOKEN: token } = process.env
  if (!id || !/^\d+$/.test(id) || !token || process.argv.at(-1) !== id)
    throw Error('Supply --apply <project id> matching POSTHOG_PROJECT_ID and a POSTHOG_SETUP_TOKEN')
  async function api(route, body) {
    const res = await fetch(`https://eu.posthog.com/api/projects/${id}/${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!res.ok) throw Error(`${route}: ${res.status}`)
    return res.json()
  }
  for (const [name, insights] of Object.entries(dashboards)) {
    const existing = (await api('dashboards/?search=' + encodeURIComponent(name))).results.find(
      (d) => d.name === name,
    )
    const dash = existing
      ? await api('dashboards/' + existing.id + '/')
      : await api('dashboards/', {
          name,
          description: 'Fixnote landing · last 30 days · consented views',
        })
    for (const [title, query] of Object.entries(insights)) {
      if (dash.tiles?.some((tile) => tile.insight?.name === title)) continue
      const sql = { kind: 'HogQLQuery', query }
      await api('query/', { query: sql })
      await api('insights/', {
        name: title,
        dashboards: [dash.id],
        query: { kind: 'DataTableNode', source: sql },
      })
    }
    console.log(`https://eu.posthog.com/project/${id}/dashboard/${dash.id}`)
  }
}
