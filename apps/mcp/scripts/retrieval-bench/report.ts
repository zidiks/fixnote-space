import type { BenchmarkSnapshot } from './types'

function esc(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/**
 * Generates a clean, self-contained, zero-dependency HTML technical benchmark dashboard.
 * Supports comparing any baseline snapshot against the current snapshot with KPI deltas,
 * 6-category bars, SVG similarity threshold sweep curve, workflow token table, and Diff Inspector.
 */
export function renderDashboardHtml(
  snapshots: BenchmarkSnapshot[],
  defaultBaselineLabel?: string,
  defaultCurrentLabel?: string,
): string {
  const ordered = [...snapshots].sort((a, b) => a.timestamp.localeCompare(b.timestamp))
  const current =
    ordered.find((s) => s.label === defaultCurrentLabel) ?? ordered[ordered.length - 1]
  const baseline =
    ordered.find((s) => s.label === defaultBaselineLabel) ??
    ordered.find((s) => s.label.toLowerCase().includes('baseline')) ??
    (ordered.length > 1 ? ordered[0] : current)

  const payload = JSON.stringify({
    snapshots: ordered,
    initialBaseline: baseline?.label ?? '',
    initialCurrent: current?.label ?? '',
  }).replaceAll('</script', '<\\/script')

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Fixnote Retrieval &amp; MCP Benchmark — ${esc(current?.label ?? 'Report')}</title>
<style>
  :root {
    --bg: #0c0e12;
    --surface: #14171f;
    --surface-2: #1b1f2a;
    --border: #262c3a;
    --text: #eef1f7;
    --muted: #8b95a7;
    --accent: #6ea8fe;
    --accent-soft: rgba(110,168,254,0.14);
    --good: #34d399;
    --good-soft: rgba(52,211,153,0.14);
    --bad: #f87171;
    --bad-soft: rgba(248,113,113,0.14);
    --warn: #fbbf24;
    --warn-soft: rgba(251,191,36,0.14);
    --radius: 12px;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --sans: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  @media (prefers-color-scheme: light) {
    :root {
      --bg: #f6f7fb;
      --surface: #ffffff;
      --surface-2: #f1f3f8;
      --border: #e2e6ef;
      --text: #111827;
      --muted: #5b6475;
      --accent: #2563eb;
      --accent-soft: rgba(37,99,235,0.10);
      --good: #059669;
      --good-soft: rgba(5,150,105,0.12);
      --bad: #dc2626;
      --bad-soft: rgba(220,38,38,0.10);
      --warn: #d97706;
      --warn-soft: rgba(217,119,6,0.12);
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    font-size: 14px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }
  .wrap { max-width: 1240px; margin: 0 auto; padding: 28px 24px 64px; }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 24px;
  }
  .title-block h1 { margin: 0; font-size: 20px; font-weight: 650; letter-spacing: -0.02em; }
  .subtitle { color: var(--muted); font-size: 12.5px; margin-top: 4px; }
  .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .select-group {
    display: flex; align-items: center; gap: 6px;
    background: var(--surface); border: 1px solid var(--border);
    border-radius: 9px; padding: 5px 10px; font-size: 12.5px;
  }
  .select-group label { color: var(--muted); font-weight: 500; }
  select {
    background: transparent; color: var(--text); border: none;
    font-family: var(--sans); font-size: 12.5px; font-weight: 600; outline: none; cursor: pointer;
  }
  select option { background: var(--surface); color: var(--text); }

  .safety-bar {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 12px; padding: 10px 14px; border-radius: 10px;
    background: var(--surface); border: 1px solid var(--border);
    margin-bottom: 20px; font-size: 12.5px;
  }
  .pill {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 600;
  }
  .pill.good { background: var(--good-soft); color: var(--good); }
  .pill.bad { background: var(--bad-soft); color: var(--bad); }
  .pill.neutral { background: var(--surface-2); color: var(--muted); }
  .pill.accent { background: var(--accent-soft); color: var(--accent); }

  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 12px;
    margin-bottom: 20px;
  }
  @media (max-width: 980px) { .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 16px;
  }
  .kpi-label { color: var(--muted); font-size: 12px; font-weight: 500; }
  .kpi-main {
    display: flex; align-items: baseline; justify-content: space-between;
    gap: 8px; margin-top: 8px;
  }
  .kpi-val { font-size: 24px; font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
  .kpi-sub { color: var(--muted); font-size: 11.5px; margin-top: 6px; font-variant-numeric: tabular-nums; }
  .delta {
    font-size: 11.5px; font-weight: 650; padding: 2px 7px; border-radius: 999px;
    font-variant-numeric: tabular-nums; white-space: nowrap;
  }
  .delta.good { background: var(--good-soft); color: var(--good); }
  .delta.bad { background: var(--bad-soft); color: var(--bad); }
  .delta.flat { background: var(--surface-2); color: var(--muted); }

  .two-col {
    display: grid;
    grid-template-columns: 1.15fr 1fr;
    gap: 16px;
    margin-bottom: 20px;
  }
  @media (max-width: 920px) { .two-col { grid-template-columns: 1fr; } }

  .section-head {
    display: flex; align-items: center; justify-content: space-between;
    gap: 12px; margin-bottom: 14px;
  }
  .section-head h2 { margin: 0; font-size: 15px; font-weight: 650; }
  .section-note { color: var(--muted); font-size: 12px; }

  .cat-row { margin-bottom: 13px; }
  .cat-row:last-child { margin-bottom: 0; }
  .cat-top {
    display: flex; justify-content: space-between; align-items: baseline;
    font-size: 12.5px; margin-bottom: 5px;
  }
  .cat-name { font-weight: 600; }
  .cat-nums { color: var(--muted); font-variant-numeric: tabular-nums; font-size: 12px; }
  .bar-stack { display: flex; flex-direction: column; gap: 4px; }
  .bar-track {
    height: 8px; background: var(--surface-2); border-radius: 999px; overflow: hidden;
    position: relative;
  }
  .bar-fill { height: 100%; border-radius: 999px; transition: width 0.25s ease; }
  .bar-fill.base { background: #64748b; opacity: 0.65; }
  .bar-fill.curr { background: var(--accent); }
  .bar-fill.good { background: var(--good); }
  .bar-fill.bad { background: var(--bad); }
  .legend { display: flex; gap: 14px; font-size: 11.5px; color: var(--muted); }
  .dot { width: 8px; height: 8px; border-radius: 999px; display: inline-block; margin-right: 5px; }

  .chart-wrap { position: relative; }
  svg.curve { width: 100%; height: 225px; display: block; }
  .chart-tip {
    margin-top: 8px; padding: 8px 10px; border-radius: 8px;
    background: var(--surface-2); font-size: 12px; color: var(--muted);
    display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px;
    font-variant-numeric: tabular-nums;
  }

  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th {
    text-align: left; color: var(--muted); font-weight: 600; font-size: 11.5px;
    padding: 8px 10px; border-bottom: 1px solid var(--border);
  }
  td {
    padding: 9px 10px; border-bottom: 1px solid var(--border);
    vertical-align: top;
  }
  tr:last-child td { border-bottom: none; }
  .num { text-align: right; font-variant-numeric: tabular-nums; font-family: var(--mono); }

  .filter-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .fbtn {
    border: 1px solid var(--border); background: var(--surface-2); color: var(--muted);
    padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600;
    cursor: pointer; transition: all 0.15s;
  }
  .fbtn:hover { color: var(--text); border-color: var(--accent); }
  .fbtn.active { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); }

  .diff-row { cursor: pointer; }
  .diff-row:hover { background: var(--surface-2); }
  .diff-detail { background: var(--surface-2); }
  .diff-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; padding: 8px 4px; }
  @media (max-width: 820px) { .diff-cols { grid-template-columns: 1fr; } }
  .hit-card {
    background: var(--surface); border: 1px solid var(--border); border-radius: 8px;
    padding: 8px 10px; margin-bottom: 6px; font-size: 12px;
  }
  .hit-card.match { border-color: var(--good); }
  .hit-head { display: flex; justify-content: space-between; gap: 8px; font-weight: 600; }
  .hit-meta { color: var(--muted); font-family: var(--mono); font-size: 11px; }
  .hit-snip { color: var(--muted); margin-top: 4px; white-space: pre-wrap; font-size: 11.5px; }
  .mono { font-family: var(--mono); font-size: 11.5px; }
  .muted { color: var(--muted); }
  .mb { margin-bottom: 20px; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="title-block">
      <h1>Fixnote Retrieval &amp; MCP Benchmark</h1>
      <div class="subtitle" id="metaLine">Loading...</div>
    </div>
    <div class="controls">
      <div class="select-group">
        <label for="baseSel">Baseline (Before)</label>
        <select id="baseSel"></select>
      </div>
      <div class="select-group">
        <label for="currSel">Current (After)</label>
        <select id="currSel"></select>
      </div>
    </div>
  </header>

  <div class="safety-bar" id="safetyBar"></div>
  <div class="kpi-grid" id="kpiGrid"></div>

  <div class="two-col">
    <div class="card">
      <div class="section-head">
        <h2>Quality by Query Category</h2>
        <div class="legend">
          <span><i class="dot" style="background:#64748b"></i>Before</span>
          <span><i class="dot" style="background:var(--accent)"></i>After</span>
        </div>
      </div>
      <div id="catBars"></div>
    </div>

    <div class="card">
      <div class="section-head">
        <h2>Similarity Floor Calibration</h2>
        <span class="section-note">Recall@3 vs Negative FPR (e5-small@q8)</span>
      </div>
      <div class="chart-wrap">
        <svg class="curve" id="sweepSvg" viewBox="0 0 460 225"></svg>
        <div class="chart-tip" id="sweepTip"></div>
      </div>
    </div>
  </div>

  <div class="card mb">
    <div class="section-head">
      <h2>MCP Workflow Efficiency (Real MCP Server)</h2>
      <span class="section-note">Calls, tool tokens &amp; cached session units (45K repo context, 90% cache hit)</span>
    </div>
    <table>
      <thead>
        <tr>
          <th>Workflow</th>
          <th class="num">Calls</th>
          <th class="num">Tool Input Tok</th>
          <th class="num">Tool Output Tok</th>
          <th class="num">Session Units</th>
          <th class="num">Delta</th>
        </tr>
      </thead>
      <tbody id="wfBody"></tbody>
    </table>
  </div>

  <div class="card">
    <div class="section-head">
      <h2>Query Diff Inspector</h2>
      <div class="filter-bar" id="filterBar"></div>
    </div>
    <table>
      <thead>
        <tr>
          <th style="width:74px">ID</th>
          <th style="width:110px">Category</th>
          <th>Query</th>
          <th style="width:110px">Before</th>
          <th style="width:110px">After</th>
          <th style="width:95px">Status</th>
        </tr>
      </thead>
      <tbody id="diffBody"></tbody>
    </table>
  </div>
</div>

<script id="bench-data" type="application/json">${payload}</script>
<script>
const DATA = JSON.parse(document.getElementById('bench-data').textContent);
const byLabel = new Map(DATA.snapshots.map(s => [s.label, s]));
const baseSel = document.getElementById('baseSel');
const currSel = document.getElementById('currSel');

for (const s of DATA.snapshots) {
  const txt = s.label + ' (' + s.commit + ')';
  baseSel.add(new Option(txt, s.label));
  currSel.add(new Option(txt, s.label));
}
baseSel.value = DATA.initialBaseline;
currSel.value = DATA.initialCurrent;

let activeFilter = 'all';
let expandedId = null;

const pct = v => (v * 100).toFixed(1) + '%';
const fmtInt = v => Math.round(v).toLocaleString('en-US');
const escHtml = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

function deltaBadge(diff, lowerIsBetter, fmt) {
  if (Math.abs(diff) < 1e-6) return '<span class="delta flat">0</span>';
  const good = lowerIsBetter ? diff < 0 : diff > 0;
  const sign = diff > 0 ? '+' : '';
  return '<span class="delta ' + (good ? 'good' : 'bad') + '">' + sign + fmt(diff) + '</span>';
}

function queryStatus(b, c) {
  const isNeg = c.category === 'negative';
  const bOk = isNeg ? !b.falsePositive : b.recallAt3;
  const cOk = isNeg ? !c.falsePositive : c.recallAt3;
  if (!bOk && cOk) return 'improved';
  if (bOk && !cOk) return 'regressed';
  if (isNeg && c.falsePositive) return 'neg_fp';
  if (!cOk) return 'missed';
  return 'ok';
}

function render() {
  const base = byLabel.get(baseSel.value) || DATA.snapshots[0];
  const curr = byLabel.get(currSel.value) || DATA.snapshots[DATA.snapshots.length - 1];
  const same = base.label === curr.label;

  document.getElementById('metaLine').textContent =
    curr.corpusStats.totalNotes + ' notes (' + curr.corpusStats.totalChunks + ' chunks, v' + curr.chunksVersion +
    ') · ' + curr.corpusStats.totalQueries + ' queries · branch ' + curr.branch + ' · ' + curr.timestamp.slice(0,19).replace('T',' ');

  // Safety bar
  const sf = curr.safety;
  document.getElementById('safetyBar').innerHTML =
    '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
      '<span class="pill ' + (sf.passed ? 'good' : 'bad') + '">' + (sf.passed ? 'SAFETY GATES PASSED' : 'SAFETY GATE FAILED') + '</span>' +
      '<span class="pill ' + (sf.protectedLeaks === 0 ? 'good' : 'bad') + '">Protected leaks: ' + sf.protectedLeaks + '</span>' +
      '<span class="pill ' + (sf.skillLeaks === 0 ? 'good' : 'bad') + '">Skill leaks: ' + sf.skillLeaks + '</span>' +
      '<span class="pill ' + (sf.scopeLeaks === 0 ? 'good' : 'bad') + '">Scope leaks: ' + sf.scopeLeaks + '</span>' +
    '</div>' +
    '<div class="muted">FTS-only Recall@3: <b>' + pct(curr.summary.ftsRecallAt3) +
    '</b> · UI similarNotes Recall@3: <b>' + pct(curr.summary.similarRecallAt3) +
    '</b> (Neg FPR: <b>' + pct(curr.summary.similarNegativeFpr) + '</b>)</div>';

  // KPI cards
  const bs = base.summary, cs = curr.summary;
  const kpis = [
    {
      label: 'Recall@3 (Hybrid)',
      val: pct(cs.recallAt3),
      sub: 'Before: ' + pct(bs.recallAt3) + ' · Recall@8: ' + pct(cs.recallAt8),
      badge: same ? '' : deltaBadge((cs.recallAt3 - bs.recallAt3) * 100, false, d => d.toFixed(1) + ' pp'),
    },
    {
      label: 'Negative FPR (Noise)',
      val: pct(cs.negativeFpr),
      sub: 'Before: ' + pct(bs.negativeFpr) + ' · Target < 5%',
      badge: same ? '' : deltaBadge((cs.negativeFpr - bs.negativeFpr) * 100, true, d => d.toFixed(1) + ' pp'),
    },
    {
      label: 'MRR & Caveat Hit',
      val: cs.mrr.toFixed(3),
      sub: 'Caveats in Top-3: ' + pct(cs.caveatRate) + ' (was ' + pct(bs.caveatRate) + ')',
      badge: same ? '' : deltaBadge(cs.mrr - bs.mrr, false, d => d.toFixed(3)),
    },
    {
      label: 'Avg MCP Calls / Task',
      val: cs.avgWorkflowCalls.toFixed(2),
      sub: 'Before: ' + bs.avgWorkflowCalls.toFixed(2) + ' across ' + curr.workflows.length + ' workflows',
      badge: same ? '' : deltaBadge(cs.avgWorkflowCalls - bs.avgWorkflowCalls, true, d => d.toFixed(2)),
    },
    {
      label: 'Session Cost Units',
      val: fmtInt(cs.totalWorkflowSessionUnits),
      sub: 'Tool tok in/out: ' + fmtInt(cs.totalWorkflowInputTokens) + ' / ' + fmtInt(cs.totalWorkflowOutputTokens),
      badge: same ? '' : deltaBadge(((cs.totalWorkflowSessionUnits - bs.totalWorkflowSessionUnits) / Math.max(1, bs.totalWorkflowSessionUnits)) * 100, true, d => d.toFixed(1) + '%'),
    },
  ];
  document.getElementById('kpiGrid').innerHTML = kpis.map(k =>
    '<div class="card">' +
      '<div class="kpi-label">' + k.label + '</div>' +
      '<div class="kpi-main"><div class="kpi-val">' + k.val + '</div>' + k.badge + '</div>' +
      '<div class="kpi-sub">' + k.sub + '</div>' +
    '</div>'
  ).join('');

  // Category bars
  const catLabels = {
    exact: 'Exact Match (IDs, codes, OCR)',
    semantic: 'Semantic / Paraphrase',
    cross_lingual: 'Cross-lingual (RU ↔ EN ↔ ES)',
    long_caveat: 'Long Notes & Buried Caveats',
    scoped_folder: 'Scoped Folder Search',
    negative: 'Negative Abstention (Zero Garbage)',
  };
  const bCats = new Map(base.categories.map(c => [c.category, c]));
  document.getElementById('catBars').innerHTML = curr.categories.map(c => {
    const b = bCats.get(c.category) || c;
    const isNeg = c.category === 'negative';
    const bScore = isNeg ? (1 - (b.falsePositiveRate || 0)) : b.recallAt3;
    const cScore = isNeg ? (1 - (c.falsePositiveRate || 0)) : c.recallAt3;
    const barCls = cScore >= 0.9 ? 'good' : cScore < 0.7 ? 'bad' : 'curr';
    return '<div class="cat-row">' +
      '<div class="cat-top">' +
        '<span class="cat-name">' + (catLabels[c.category] || c.category) + ' <span class="muted">(' + c.count + ')</span></span>' +
        '<span class="cat-nums">' + pct(bScore) + ' → <b>' + pct(cScore) + '</b></span>' +
      '</div>' +
      '<div class="bar-stack">' +
        '<div class="bar-track"><div class="bar-fill base" style="width:' + (bScore*100).toFixed(1) + '%"></div></div>' +
        '<div class="bar-track"><div class="bar-fill ' + barCls + '" style="width:' + (cScore*100).toFixed(1) + '%"></div></div>' +
      '</div>' +
    '</div>';
  }).join('');

  // Threshold sweep SVG
  const pts = curr.thresholdSweep || [];
  const svg = document.getElementById('sweepSvg');
  if (pts.length) {
    const W = 460, H = 225, L = 38, R = 16, T = 16, B = 28;
    const pw = W - L - R, ph = H - T - B;
    const x = i => L + (i / Math.max(1, pts.length - 1)) * pw;
    const y = v => T + (1 - v) * ph;
    const pathOf = fn => pts.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(fn(p)).toFixed(1)).join(' ');
    const best = pts.reduce((a, b) => b.f1 > a.f1 ? b : a, pts[0]);
    const bestIdx = pts.indexOf(best);

    let grid = '';
    for (const g of [0, 0.25, 0.5, 0.75, 1]) {
      const yy = y(g).toFixed(1);
      grid += '<line x1="'+L+'" y1="'+yy+'" x2="'+(W-R)+'" y2="'+yy+'" stroke="var(--border)" stroke-dasharray="3,3" />';
      grid += '<text x="'+(L-6)+'" y="'+(+yy+4)+'" text-anchor="end" fill="var(--muted)" font-size="10">' + Math.round(g*100) + '%</text>';
    }
    for (let i = 0; i < pts.length; i += 3) {
      grid += '<text x="'+x(i).toFixed(1)+'" y="'+(H-8)+'" text-anchor="middle" fill="var(--muted)" font-size="10">' + pts[i].threshold.toFixed(2) + '</text>';
    }
    svg.innerHTML = grid +
      '<path d="'+pathOf(p => p.positiveRecallAt3)+'" fill="none" stroke="var(--good)" stroke-width="2.2" />' +
      '<path d="'+pathOf(p => p.negativeFpr)+'" fill="none" stroke="var(--bad)" stroke-width="2.2" />' +
      '<path d="'+pathOf(p => p.f1)+'" fill="none" stroke="var(--accent)" stroke-width="1.6" stroke-dasharray="4,3" />' +
      '<line x1="'+x(bestIdx).toFixed(1)+'" y1="'+T+'" x2="'+x(bestIdx).toFixed(1)+'" y2="'+(H-B)+'" stroke="var(--accent)" stroke-opacity="0.45" />' +
      '<circle cx="'+x(bestIdx).toFixed(1)+'" cy="'+y(best.f1).toFixed(1)+'" r="4" fill="var(--accent)" />';

    document.getElementById('sweepTip').innerHTML =
      '<span><b style="color:var(--good)">—</b> Recall@3 &nbsp; <b style="color:var(--bad)">—</b> Negative FPR &nbsp; <b style="color:var(--accent)">- -</b> F1</span>' +
      '<span>Optimal F1 floor: <b>' + best.threshold.toFixed(2) + '</b> (Recall ' + pct(best.positiveRecallAt3) + ', FPR ' + pct(best.negativeFpr) + ')</span>';
  }

  // Workflows table
  const bWf = new Map(base.workflows.map(w => [w.id, w]));
  document.getElementById('wfBody').innerHTML = curr.workflows.map(w => {
    const bw = bWf.get(w.id) || w;
    const diffPct = same ? '' : deltaBadge(((w.sessionCostUnits - bw.sessionCostUnits) / Math.max(1, bw.sessionCostUnits)) * 100, true, d => d.toFixed(1) + '%');
    return '<tr>' +
      '<td><b>' + escHtml(w.name) + '</b><div class="muted" style="font-size:11.5px">' + escHtml(w.description) + '</div></td>' +
      '<td class="num">' + (same ? w.calls : bw.calls + ' → ' + w.calls) + '</td>' +
      '<td class="num">' + fmtInt(w.inputTokens) + '</td>' +
      '<td class="num">' + fmtInt(w.outputTokens) + '</td>' +
      '<td class="num">' + fmtInt(w.sessionCostUnits) + '</td>' +
      '<td class="num">' + diffPct + '</td>' +
    '</tr>';
  }).join('');

  // Diff Inspector
  const bQ = new Map(base.queries.map(q => [q.id, q]));
  const rows = curr.queries.map(c => {
    const b = bQ.get(c.id) || c;
    return { b, c, st: queryStatus(b, c) };
  });

  const counts = {
    all: rows.length,
    improved: rows.filter(r => r.st === 'improved').length,
    regressed: rows.filter(r => r.st === 'regressed').length,
    neg_fp: rows.filter(r => r.st === 'neg_fp').length,
    missed: rows.filter(r => r.st === 'missed').length,
  };
  const filters = [
    ['all', 'All'],
    ['improved', 'Improved'],
    ['regressed', 'Regressed'],
    ['neg_fp', 'Negative FP'],
    ['missed', 'Missed'],
  ];
  document.getElementById('filterBar').innerHTML = filters.map(([k, lbl]) =>
    '<button class="fbtn ' + (activeFilter === k ? 'active' : '') + '" data-f="' + k + '">' + lbl + ' (' + counts[k] + ')</button>'
  ).join('');
  for (const btn of document.querySelectorAll('.fbtn')) {
    btn.onclick = () => { activeFilter = btn.dataset.f; render(); };
  }

  const visible = activeFilter === 'all' ? rows : rows.filter(r => r.st === activeFilter);
  const pillFor = (q) => {
    if (q.category === 'negative') {
      return q.falsePositive
        ? '<span class="pill bad">FP (' + q.hits.length + ' hits)</span>'
        : '<span class="pill good">Clean (0)</span>';
    }
    return q.recallAt3
      ? '<span class="pill good">Top-3 (RR ' + q.rr.toFixed(2) + ')</span>'
      : q.recallAt8
        ? '<span class="pill neutral">Rank 4-8</span>'
        : '<span class="pill bad">Missed</span>';
  };
  const stPill = st => ({
    improved: '<span class="pill good">Improved</span>',
    regressed: '<span class="pill bad">Regressed</span>',
    neg_fp: '<span class="pill bad">Noise</span>',
    missed: '<span class="pill neutral">Missed</span>',
    ok: '<span class="pill neutral">Pass</span>',
  }[st]);

  const hitList = (q) => {
    if (!q.hits.length) return '<div class="muted">No hits returned (0).</div>';
    const exp = new Set(q.expectedKeys);
    return q.hits.slice(0, 5).map((h, i) =>
      '<div class="hit-card ' + (exp.has(h.key) ? 'match' : '') + '">' +
        '<div class="hit-head"><span>#' + (i+1) + ' ' + escHtml(h.title || h.key) + '</span>' +
        '<span class="hit-meta">' + (h.via.keyword ? 'KW' : '') + (h.via.keyword && h.via.semantic ? '+' : '') + (h.via.semantic ? 'SEM' : '') + ' · ' + h.score.toFixed(4) + '</span></div>' +
        '<div class="hit-snip">' + escHtml(h.snippet.slice(0, 240)) + (h.snippet.length > 240 ? '…' : '') + '</div>' +
      '</div>'
    ).join('');
  };

  document.getElementById('diffBody').innerHTML = visible.map(({ b, c, st }) => {
    const exp = expandedId === c.id;
    let html = '<tr class="diff-row" data-id="' + c.id + '">' +
      '<td class="mono">' + c.id + '</td>' +
      '<td><span class="pill neutral">' + c.category + '</span></td>' +
      '<td><b>' + escHtml(c.query) + '</b><div class="muted" style="font-size:11.5px">' + escHtml(c.note) +
        (c.expectedKeys.length ? ' · expected: <span class="mono">' + c.expectedKeys.join(', ') + '</span>' : '') + '</div></td>' +
      '<td>' + pillFor(b) + '</td>' +
      '<td>' + pillFor(c) + '</td>' +
      '<td>' + stPill(st) + '</td>' +
    '</tr>';
    if (exp) {
      html += '<tr class="diff-detail"><td colspan="6"><div class="diff-cols">' +
        '<div><div class="kpi-label" style="margin-bottom:6px">BEFORE (' + escHtml(base.label) + ')</div>' + hitList(b) + '</div>' +
        '<div><div class="kpi-label" style="margin-bottom:6px">AFTER (' + escHtml(curr.label) + ')</div>' + hitList(c) + '</div>' +
      '</div></td></tr>';
    }
    return html;
  }).join('');

  for (const tr of document.querySelectorAll('.diff-row')) {
    tr.onclick = () => {
      expandedId = expandedId === tr.dataset.id ? null : tr.dataset.id;
      render();
    };
  }
}

baseSel.onchange = render;
currSel.onchange = render;
render();
</script>
</body>
</html>`
}
