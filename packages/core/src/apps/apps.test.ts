import { describe, expect, it } from 'vitest'
import { chunkNote } from '../ai/chunk'
import { deriveExcerpt, toPlainText } from '../notes/markdown'
import { buildNoteOutline, collapseLargeDetails, extractSection } from '../notes/sections'
import {
  analyzeAppSafety,
  clearAppState,
  extractAppParams,
  extractAppState,
  formatAppBlockMarkdown,
  formatAppFenceInfo,
  isAppFenceLanguage,
  parseAppFenceInfo,
  replaceAppParams,
  replaceAppState,
  STARTER_APP_CODE,
  stripAppStateTag,
  summarizeAppBlocks,
  validateAppState,
} from './index'

describe('fixnote-app core helpers', () => {
  it('parses and formats fence metadata cleanly', () => {
    const meta = parseAppFenceInfo(
      'fixnote-app title="Unit Economics" theme="custom" height="360" description="SaaS model"',
    )
    expect(meta).toEqual({
      title: 'Unit Economics',
      theme: 'custom',
      height: 360,
      description: 'SaaS model',
    })
    expect(formatAppFenceInfo(meta)).toBe(
      'fixnote-app title="Unit Economics" theme="custom" height="360" description="SaaS model"',
    )
    expect(parseAppFenceInfo('')).toEqual({
      title: '',
      theme: 'auto',
      height: null,
      description: '',
    })
  })

  it('chooses a non-colliding fence marker when code contains triple backticks', () => {
    const md = formatAppBlockMarkdown({ title: 'Demo' }, '<pre>```js\n1+1\n```</pre>')
    expect(md.startsWith('````fixnote-app title="Demo"\n')).toBe(true)
    expect(md.endsWith('\n````')).toBe(true)
  })

  it('persists, reads, escapes, and clears JSON state safely', () => {
    const html = '<div>Hello</div>\n<script>console.log(1)</script>'
    const next = replaceAppState(html, { count: 3, danger: '</script><img src=x>' })
    expect(next).not.toBeNull()
    expect(next).not.toContain('</script><img')
    expect(next).toContain('\\u003c/script>')

    const parsed = extractAppState(next as string)
    expect(parsed?.value).toEqual({ count: 3, danger: '</script><img src=x>' })

    const updated = replaceAppState(next as string, { count: 4 })
    expect(extractAppState(updated as string)?.value).toEqual({ count: 4 })
    expect(stripAppStateTag(updated as string)).toBe(html)
    expect(clearAppState(updated as string)).toBe(html)
  })

  it('rejects deeply nested, oversized, or prototype-polluting state', () => {
    expect(validateAppState(JSON.parse('{"__proto__":{"polluted":true}}'))).toBe(false)
    let deep: unknown = 'leaf'
    for (let i = 0; i < 25; i++) deep = { a: deep }
    expect(validateAppState(deep)).toBe(false)
    expect(replaceAppState('<div/>', { big: 'x'.repeat(70_000) })).toBeNull()
  })

  it('strips HTML/CSS/JS from FTS, excerpts, and chunks while keeping title and description', () => {
    const note = `# Pricing model

Intro text about subscriptions.

\`\`\`fixnote-app title="MRR Calculator" description="Monthly revenue scenarios"
<div class="secret-css-class">
  const internalVar = 42;
</div>

<script>
  function superSecretInternalHelper() {}
</script>
\`\`\`

Closing notes.`

    const plain = toPlainText(note)
    expect(plain).toContain('MRR Calculator — Monthly revenue scenarios')
    expect(plain).not.toContain('secret-css-class')
    expect(plain).not.toContain('superSecretInternalHelper')

    const excerpt = deriveExcerpt(note)
    expect(excerpt).toContain('⚡ MRR Calculator — Monthly revenue scenarios')
    expect(excerpt).not.toContain('internalVar')

    const chunks = chunkNote(note)
    const joined = chunks.map((c) => c.text).join('\n')
    expect(joined).toContain('MRR Calculator — Monthly revenue scenarios')
    expect(joined).not.toContain('superSecretInternalHelper')
    expect(summarizeAppBlocks(note)).not.toContain('<div')
  })

  it('collapses large fixnote-app blocks in MCP get_note while exposing compact JSON state', () => {
    const body = `${'<div>row</div>\n'.repeat(120)}<script type="application/json" id="fixnote-state">{"mrr":4200,"users":350}</script>`
    const note = `# Q4 Plan\n\n\`\`\`fixnote-app title="MRR Tracker"\n${body}\n\`\`\`\n`

    const collapsed = collapseLargeDetails(note)
    expect(collapsed.collapsedBlocks).toHaveLength(1)
    expect(collapsed.collapsedBlocks[0]?.label).toBe('MRR Tracker')
    expect(collapsed.text).toContain('<!-- collapsed fixnote-app "MRR Tracker"')
    expect(collapsed.text).toContain('State: {"mrr":4200,"users":350}')
    expect(collapsed.text).not.toContain('<div>row</div>')

    const outline = buildNoteOutline(note)
    expect(outline).toContain('- <fixnote-app> MRR Tracker')

    const sec = extractSection(note, 'MRR Tracker')
    expect(sec.title).toBe('MRR Tracker')
    expect(sec.content).toContain('<div>row</div>')
  })

  it('extracts and updates declarative #fixnote-params safely', () => {
    const html = [
      '<div id="app"></div>',
      '<script type="application/json" id="fixnote-params">',
      '{"currency":{"label":"Currency","type":"select","options":["$","€"],"value":"$"},"tax":{"label":"Tax %","type":"number","min":0,"max":50,"value":20},"compact":false}',
      '</script>',
    ].join('\n')

    const parsed = extractAppParams(html)
    expect(parsed?.values).toEqual({ currency: '$', tax: 20, compact: false })
    expect(parsed?.fields).toHaveLength(3)

    const updated = replaceAppParams(html, { currency: '€', tax: 15, compact: true })
    expect(updated).not.toBeNull()
    expect(extractAppParams(updated as string)?.values).toEqual({
      currency: '€',
      tax: 15,
      compact: true,
    })
    expect(stripAppStateTag(updated as string)).toBe('<div id="app"></div>')
  })

  it('classifies harmless static and safe-script widgets vs untrusted widgets', () => {
    expect(isAppFenceLanguage('fixnote-app title="Budget"')).toBe(true)
    expect(isAppFenceLanguage('fixnote-app')).toBe(true)
    expect(isAppFenceLanguage('typescript')).toBe(false)

    // Pure HTML/CSS/SVG visual: auto-runs everywhere.
    const staticWidget = analyzeAppSafety(
      '<div class="fn-stack"><div class="fn-stat"><strong>$4,200</strong></div></div>',
    )
    expect(staticWidget).toEqual({
      tier: 'static',
      autoRunShared: true,
      autoRunPublic: true,
      reasons: [],
    })

    // Starter calculator: clean readable JS without loops/network/insertMarkdown.
    const safeCalc = analyzeAppSafety(STARTER_APP_CODE)
    expect(safeCalc).toEqual({
      tier: 'safe-script',
      autoRunShared: false,
      autoRunPublic: false,
      reasons: [],
    })

    // Risky patterns require explicit click-to-run.
    const withTimer = analyzeAppSafety(
      '<div id="t"></div><script>setInterval(() => {}, 50)</script>',
    )
    expect(withTimer.tier).toBe('untrusted')
    expect(withTimer.autoRunShared).toBe(false)
    expect(withTimer.reasons).toContain('heavyLoop')

    const withMetaRefresh = analyzeAppSafety(
      '<meta http-equiv="refresh" content="0;url=https://evil.example"><div>Hi</div>',
    )
    expect(withMetaRefresh.tier).toBe('untrusted')
    expect(withMetaRefresh.reasons).toContain('dangerousTag')
    expect(withMetaRefresh.reasons).toContain('externalUrl')

    const withEval = analyzeAppSafety('<script>eval("1+1")</script>')
    expect(withEval.tier).toBe('untrusted')
    expect(withEval.reasons).toContain('dynamicCode')
  })
})
