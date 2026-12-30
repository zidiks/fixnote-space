// Private PostHog dashboards. The default prints the full manifest and never contacts the network.
// Sequence, not network arrival, orders actions inside each short-lived consenting session.
const app =
  "FROM events WHERE (event='fixnote_app_v1' OR properties.event_source='fixnote_app') AND properties.version!='0.0.0' AND timestamp>=now()-INTERVAL 30 DAY"
const action = 'properties.action'
const platform = 'properties.platform'
const segment =
  "properties.platform,coalesce(properties.channel,'other'),coalesce(properties.creative,'unlabelled')"
const gift = "properties.flow='gift'"
const group = (keys) =>
  keys
    .split(/,(?![^()]*\))/)
    .map((_, i) => i + 1)
    .join(',')
const sidExpr = 'coalesce(properties.session,distinct_id)'
function reach(keys, filter = '1=1') {
  return `SELECT ${keys}, uniqExact(${sidExpr}) AS sessions,
    uniqExact(tuple(${sidExpr},properties.seq)) AS actions
    ${app} AND (${filter}) GROUP BY ${group(keys)} ORDER BY sessions DESC LIMIT 100`
}
// windowFunnel needs a time input. Map the bounded sequence number to seconds to preserve the
// order of local actions even when two batches arrive out of order. Never use it to measure time.
function funnel(steps, filter = '1=1', keys = platform) {
  const tests = steps.map((s) => `${action}='${s}'`).join(',')
  const columns = steps.map((s, i) => `countIf(depth>=${i + 1}) AS ${s}`)
  const dims = keys.split(/,(?![^()]*\))/)
  const names = dims.map((k, i) => `${k} AS ${['client', 'source', 'variant'][i]}`)
  return `SELECT ${['client', 'source', 'variant'].slice(0, dims.length).join(',')}, ${columns.join(', ')},
    round(100*countIf(depth>=${steps.length})/nullIf(countIf(depth>=1),0),1) AS completed_pct
    FROM (SELECT ${names.join(',')}, ${sidExpr} AS sid, windowFunnel(1000000)(toDateTime(toInt(properties.seq)),${tests}) AS depth
    ${app} AND (${filter}) GROUP BY ${group(keys)},sid)
    WHERE depth>=1 GROUP BY ${group(keys)} ORDER BY ${steps[0]} DESC`
}
const dashboards = {
  'Fixnote · Воронка подарка': {
    'Новички · от открытия до получения': funnel(
      [
        'gift_viewed',
        'email_started',
        'code_sent',
        'code_verified',
        'account_created',
        'gift_claimed',
      ],
      gift,
      segment,
    ),
    'Email · запрос и проверка кода': funnel(
      [
        'gift_viewed',
        'gift_ready',
        'email_started',
        'send_code_clicked',
        'code_sent',
        'code_started',
        'code_verified',
      ],
      gift,
      segment,
    ),
    'Настройка аккаунта после кода': funnel(
      [
        'code_verified',
        'setup_started',
        'setup_continue',
        'account_created',
        'gift_claim_clicked',
        'gift_claimed',
      ],
      gift,
      segment,
    ),
    'Получение · включая вошедших': funnel(
      ['gift_viewed', 'gift_ready', 'gift_claim_clicked', 'gift_claimed'],
      gift,
      segment,
    ),
    'На каком шаге закрыли подарок': reach(
      `${segment},properties.step`,
      "properties.action='gift_closed'",
    ),
    'Последний шаг подарка после 30 мин тишины': `SELECT client,last_action,last_step,count() AS sessions
      FROM (SELECT ${sidExpr} AS sid,properties.platform AS client,
      argMax(properties.action,toInt(properties.seq)) AS last_action,
      argMax(coalesce(properties.step,''),toInt(properties.seq)) AS last_step
      ${app} AND ${gift} AND properties.action!='action_repeated'
      GROUP BY sid,client HAVING max(timestamp)<now()-INTERVAL 30 MINUTE)
      GROUP BY client,last_action,last_step ORDER BY sessions DESC`,
    'Ошибки, повторы и переход в десктоп': reach(
      `${segment},properties.action`,
      `${gift} AND (endsWith(properties.action,'_failed') OR endsWith(properties.action,'_invalid') OR properties.action IN ('gift_unavailable','gift_retry','gift_reopened','gift_open_app','resend_code_clicked','email_changed'))`,
    ),
    'Первая заметка после активации': funnel(
      ['gift_claimed', 'note_created', 'note_edited'],
      '1=1',
      segment,
    ),
    'X · последний накопительный итог сервера':
      "SELECT properties.report_day,properties.x_visits,properties.x_signups,properties.x_activations,properties.x_new_activations FROM events WHERE event='fixnote_gifts_v1' AND properties.gift_source='all' AND timestamp>=now()-INTERVAL 30 DAY ORDER BY timestamp DESC LIMIT 1",
  },
  'Fixnote · Продукт и UX': {
    'Сеансы по дням и версиям': reach(
      'toDate(timestamp),properties.platform,properties.version',
      "properties.action='session_started'",
    ).replace('ORDER BY sessions DESC', 'ORDER BY 1 DESC'),
    'Экраны приложения и разделы настроек': reach(
      'properties.platform,properties.screen,properties.section',
      "properties.action IN ('screen_viewed','settings_viewed')",
    ),
    'Использование функций': reach(
      'properties.platform,properties.action',
      "properties.action NOT IN ('screen_viewed','settings_viewed','session_started','action_repeated')",
    ),
    'Заметки · создание и правка': funnel(['note_created', 'note_edited']),
    'Поиск · открытие результата': funnel(['search_started', 'search_result_opened']),
    'AI · от запроса до ответа': funnel(['ai_requested', 'ai_completed']),
    'MCP · локальное подключение': funnel(['mcp_setup_started', 'mcp_connected']),
    'Голос · успешная расшифровка': funnel(['voice_started', 'voice_completed']),
    'Звонки · старт и сохранение': funnel(['call_started', 'call_completed']),
    'Вход по коду вне подарка': funnel(
      ['email_started', 'send_code_clicked', 'code_sent', 'code_started', 'code_verified'],
      "properties.flow='account'",
    ),
    'Ошибки и пустой поиск по версиям': reach(
      'properties.platform,properties.version,properties.action',
      "endsWith(properties.action,'_failed') OR endsWith(properties.action,'_invalid') OR properties.action IN ('unexpected_error','search_empty','sync_recovered','ai_refused','import_partial')",
    ),
    'Повторные попытки за 10 секунд': reach(
      'properties.platform,properties.flow,properties.repeated',
      "properties.action='action_repeated'",
    ),
    'Длительность операций': reach(
      'properties.platform,properties.action,properties.duration',
      'properties.duration IS NOT NULL',
    ),
  },
  'Fixnote · Подписки и оплата': {
    'Пробный период · от показа до старта': funnel(['trial_offer_viewed', 'trial_started']),
    'Pro · от предложения до открытия оплаты': funnel([
      'upgrade_viewed',
      'checkout_started',
      'checkout_opened',
    ]),
    'Что увидело приложение после перехода к оплате': reach(
      'properties.platform,properties.action',
      "startsWith(properties.action,'checkout_') OR properties.action='trial_failed'",
    ),
    'Подписки, платежи и возврат по неделям · сервер': `SELECT properties.report_day,properties.signups,properties.active_7,properties.trialing,properties.pro,properties.paid_pro,properties.first_paid,properties.renewed,properties.canceled,properties.card_payments_count,properties.suby_payments,properties.w1_size,properties.w1_return,properties.w4_size,properties.w4_return FROM events WHERE event='fixnote_daily_v1' AND timestamp>=now()-INTERVAL 30 DAY ORDER BY timestamp DESC LIMIT 30`,
  },
}

const span = 'timestamp >= now() - INTERVAL 90 DAY'
const events =
  "FROM events WHERE (event='fixnote_app_v1' OR properties.event_source='fixnote_app') AND properties.version!='0.0.0' AND " +
  span
const rows = `SELECT timestamp AS ts,${sidExpr} AS sid, properties.journey AS device,
 properties.platform AS client,properties.action AS act, toInt(properties.seq) AS pos,
 coalesce(properties.screen,properties.section,properties.step,properties.repeated,'') AS detail,
 properties.handoff AS transfer,properties.channel AS channel, properties.creative AS creative,
 coalesce(nullIf(max(properties.account_alias) OVER (PARTITION BY properties.journey),''),properties.journey) AS actor
 ${events} AND properties.journey IS NOT NULL`
const visits = `SELECT actor, sid, client, min(ts) AS start_time,max(ts) AS end_time,
 count() AS steps, argMax(act,pos) AS last_action,
 arrayStringConcat(arrayMap(t -> t.2,arraySort(t -> t.1, groupArray(tuple(pos,concat(act,if(detail='', '',concat(' · ',detail))))))),' → ') AS path
 FROM (${rows}) WHERE act NOT IN ('account_linked','session_started','action_repeated','sync_recovered','sync_failed') GROUP BY actor,sid,client`
const landing = `SELECT properties.handoff AS token, timestamp AS clicked, properties.cta_id AS cta, properties.$pathname AS page,
 properties.utm_source AS source
 FROM events WHERE event='open_web_app' AND properties.$lib='fixnote-beacon' AND properties.handoff IS NOT NULL AND ${span}`
const start = `SELECT transfer AS token, min(ts) AS arrived, argMin(actor,ts) AS who FROM (${rows}) WHERE act='landing_arrived' GROUP BY transfer HAVING uniqExact(actor)=1`
const paired = `SELECT l.token AS link, l.clicked AS when_clicked, l.page AS entry_page, l.cta AS button, l.source AS utm, r.who AS person_key, r.arrived AS entered
 FROM (${landing}) l INNER JOIN (${start}) r ON l.token=r.token
 WHERE dateDiff('second',l.clicked,r.arrived) BETWEEN -30 AND 1800 AND intDiv(toInt(l.clicked),7776000)=intDiv(toInt(r.arrived),7776000)`
const reports = {
  'Последнее действие и возвраты': `SELECT substring(actor,1,12) AS journey, min(start_time) AS first_seen, max(end_time) AS last_seen, uniqExact(sid) AS sessions, uniqExact(toDate(start_time)) AS days_active, groupUniqArray(client) AS platforms, argMax(last_action,end_time) AS last_step, sum(steps) AS actions FROM (${visits}) GROUP BY actor ORDER BY last_seen DESC LIMIT 200`,
  'История действий по сеансам': `SELECT substring(actor,1,12) AS journey, start_time,client,steps,path FROM (${visits}) ORDER BY end_time DESC LIMIT 300`,
  'Лендинг → приложение → последнее событие': `SELECT substring(p.person_key,1,12) AS journey, p.when_clicked AS click_time, p.entry_page AS page, p.button AS cta, p.utm AS source, groupUniqArray(v.client) AS platforms,uniqExact(v.sid) AS sessions, max(v.end_time) AS last_seen, argMax(v.last_action,v.end_time) AS last_step FROM (${paired}) p INNER JOIN (${visits}) v ON p.person_key=v.actor WHERE v.end_time>=p.entered GROUP BY p.person_key,p.link,p.when_clicked,p.entry_page,p.button,p.utm ORDER BY last_seen DESC LIMIT 200`,
  'Лендинг → согласие в приложении': `SELECT l.page AS page,l.cta AS button, uniqExact(l.token) AS clicks,uniqExactIf(l.token, r.arrived IS NOT NULL AND dateDiff('second',l.clicked,r.arrived) BETWEEN -30 AND 1800 AND intDiv(toInt(l.clicked),7776000)=intDiv(toInt(r.arrived),7776000)) AS linked FROM (${landing}) l LEFT JOIN (${start}) r ON l.token=r.token GROUP BY l.page,l.cta ORDER BY clicks DESC LIMIT 500`,
  'Переход с подарком из веба в десктоп': `SELECT coalesce(w.creative,'other') AS ad, uniqExact(w.transfer) AS opens,uniqExactIf(w.transfer, d.ts IS NOT NULL AND dateDiff('second',w.ts,d.ts) BETWEEN -30 AND 1800 AND intDiv(toInt(w.ts),7776000)=intDiv(toInt(d.ts),7776000)) AS arrivals FROM (SELECT * FROM (${rows}) WHERE act='gift_open_app') w LEFT JOIN (SELECT * FROM (${rows}) WHERE act='desktop_arrived') d ON w.transfer=d.transfer GROUP BY ad ORDER BY opens DESC LIMIT 20`,
  'Действия после активации подарка': `SELECT coalesce(g.ad,'other') AS creative,uniqExact(g.person_key) AS claims,uniqExactIf(g.person_key,e.act='note_edited') AS edited,uniqExactIf(g.person_key,e.act IN ('mcp_remote_enabled','mcp_connected')) AS mcp,uniqExactIf(g.person_key,e.act='ai_completed') AS ai,uniqExactIf(g.person_key,e.act='checkout_paid') AS checkout_observed,uniqExactIf(g.person_key,e.ts>=g.claimed+INTERVAL 1 DAY AND e.act IN ('note_created','note_opened','note_edited','ai_requested','search_started')) AS returned_24h FROM (SELECT actor AS person_key, min(ts) AS claimed,argMin(creative,ts) AS ad FROM (${rows}) WHERE act='gift_claimed' GROUP BY actor) g INNER JOIN (${rows}) e ON e.actor=g.person_key WHERE e.ts>=g.claimed GROUP BY creative ORDER BY claims DESC LIMIT 20`,
}

// The SQL in the preview is executable. Saved insights follow the dashboard's date picker.
const all = { 'Fixnote · Путь пользователя': reports, ...dashboards }
const manifest = Object.fromEntries(
  Object.entries(all).map(([dashboard, tiles]) => [
    dashboard,
    Object.fromEntries(
      Object.entries(tiles).map(([title, sql]) => {
        const query = /LIMIT \d+$/i.test(sql)
          ? sql.replace(/LIMIT 100$/, 'LIMIT 2000')
          : sql + ' LIMIT 2000'
        if (!process.argv.includes('--saved')) return [title, query]
        return [
          title,
          {
            kind: 'DataVisualizationNode',
            display: 'ActionsTable',
            source: {
              kind: 'HogQLQuery',
              query: query.replace(
                /timestamp\s*>=\s*now\(\)\s*-\s*INTERVAL (30|90) DAY/g,
                '{filters}',
              ),
              filters: {
                dateRange: { date_from: dashboard === Object.keys(all)[0] ? '-90d' : '-30d' },
              },
            },
          },
        ]
      }),
    ),
  ]),
)
console.log(JSON.stringify(manifest, null, 2))
