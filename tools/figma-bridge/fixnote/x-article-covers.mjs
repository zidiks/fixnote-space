/**
 * Covers of X Articles (5:2, 1500 × 600), on the page "Social" of the open Figma file. Our palette,
 * Geist and the Social textures, in a looser layout than the blog covers: the texture fills the
 * whole picture, a large two-tone headline sits on its dark side, fragments of ciphertext float
 * over it in Geist Mono, and one glass card carries what the article is about.
 *
 *   node tools/figma-bridge/fixnote/x-article-covers.mjs      # writes x-article-covers.json
 *   node tools/figma-bridge/bridge.mjs build tools/figma-bridge/fixnote/x-article-covers.json --page Social
 *
 * Keys `x-article/<name>`; rendered at 1x for the X Article editor.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const logoSvg = readFileSync(join(HERE, '..', '..', '..', 'brand', 'fixnote-wordmark.svg'), 'utf8')
const [, LOGO_VW, LOGO_VH] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(logoSvg).map(Number)

// Social palette and textures (same as blog-covers.mjs).
const PAPER = '#FDFCFB'
const DBG = '#151312'
const ORANGE = '#EC6100'
const WHITE = '#FFFFFF'
const w = (opacity) => ({ color: WHITE, opacity })
const TEX = {
  'dusk-silk': '8e1e48a256291dde7bcb95d9bd54193c563fe1c6',
  'ember-silk': '750a832be64505a99c96a4be59c78d7e89dc0cb8',
}
const tex = (name) => ({ type: 'IMAGE', imageHash: TEX[name], scaleMode: 'FILL' })
// Dark on the left where the headline sits, clear on the right where the texture shows.
const shade = {
  type: 'GRADIENT_LINEAR',
  gradientTransform: [
    [1, 0, 0],
    [0, 1, 0],
  ],
  gradientStops: [
    { position: 0, color: { r: 0.082, g: 0.075, b: 0.071, a: 0.92 } },
    { position: 0.38, color: { r: 0.082, g: 0.075, b: 0.071, a: 0.6 } },
    { position: 0.72, color: { r: 0.082, g: 0.075, b: 0.071, a: 0 } },
  ],
}

const text = (name, str, o = {}) => ({
  type: 'TEXT',
  name,
  text: str,
  family: o.mono ? 'Geist Mono' : 'Geist',
  weight: o.weight ?? 'Regular',
  size: o.size ?? 20,
  lineHeight: o.lh ?? Math.round((o.size ?? 20) * 1.25),
  letterSpacing: o.ls ?? '-1%',
  fill: o.fill ?? PAPER,
  ...(o.runs ? { runs: o.runs } : {}),
  ...(o.w !== undefined ? { w: o.w } : {}),
  ...(o.x !== undefined ? { x: o.x, y: o.y } : {}),
})

// Ciphertext drifting over the texture: [text, x, y, dot before it, ring around it].
const DRIFT = [
  ['a9f2', 905, 58, true],
  ['7c1e', 1010, 92],
  ['04bd e6f0', 1120, 64],
  ['93aa', 1310, 58, true],
  ['1c7d', 975, 176],
  ['5be8', 870, 470, true],
  ['d2f4 77a0', 958, 512],
  ['3e19', 1150, 562],
  ['c5b2', 1012, 420, true],
  ['80fd', 1440, 560],
]
const RING = { label: 'e71a', x: 852, y: 238, size: 86 }

const drift = (key) => [
  ...DRIFT.flatMap(([str, x, y, dot], i) => [
    ...(dot
      ? [{ type: 'ELLIPSE', name: `Dot ${i}`, x: x - 14, y: y + 7, w: 6, h: 6, fill: w(0.85) }]
      : []),
    text(`Hex ${i}`, str, { mono: true, size: 15, lh: 20, ls: '12%', fill: w(0.7), x, y }),
  ]),
  {
    key: `${key}/ring`,
    type: 'FRAME',
    name: 'Ring',
    x: RING.x,
    y: RING.y,
    w: RING.size,
    h: RING.size,
    radius: 999,
    stroke: w(0.8),
    strokeWidth: 1.5,
    layout: 'row',
    justify: 'center',
    align: 'center',
    children: [text('Hex', RING.label, { mono: true, size: 15, lh: 20, ls: '12%', fill: PAPER })],
  },
]

const caseRow = (title, when) => ({
  type: 'FRAME',
  name: `Case / ${title}`,
  layout: 'row',
  align: 'center',
  justify: 'between',
  pad: [11, 0],
  w: 'fill',
  strokeWidth: [0, 0, 1, 0],
  stroke: w(0.1),
  children: [
    text('Title', title, { size: 19, lh: 24, weight: 'Medium' }),
    text('When', when, { mono: true, size: 14, lh: 18, ls: '4%', fill: w(0.6) }),
  ],
})

const COVERS = [
  {
    name: 'secure-notes-app-2026',
    tex: 'dusk-silk',
    head: ['How notes', 'leaked in 2026.'],
    sub: 'Six real incidents, and what a secure notes app should do about each.',
    card: {
      title: 'Six cases, one question',
      sub: 'Would it have reached notes in Fixnote?',
      rows: [
        ['Notion', 'NOV'],
        ['Claude, DeepSeek', 'JUL'],
        ['Otter.ai', 'AUG'],
        ['Obsidian', 'APR'],
        ['MCP', '2026'],
        ['Perseus', 'MAR'],
      ],
    },
  },
]

const nodes = []
COVERS.forEach((c, i) => {
  const key = `x-article/${c.name}`
  const [a, b] = c.head
  nodes.push({
    key,
    type: 'FRAME',
    name: `X Article / ${c.name} / 5x2`,
    x: 0,
    y: 9000 + i * 700,
    w: 1500,
    h: 600,
    clip: true,
    fill: [tex(c.tex), shade],
    children: [
      {
        key: `${key}/logo`,
        type: 'SVG',
        name: 'Fixnote',
        svg: logoSvg
          .replace('fill="currentColor"', `fill="${PAPER}"`)
          .replace(/<title>.*?<\/title>/, ''),
        x: 48,
        y: 44,
        w: Math.round(((30 * LOGO_VW) / LOGO_VH) * 100) / 100,
        h: 30,
      },
      {
        key: `${key}/head`,
        ...text('Headline', `${a}\n${b}`, {
          size: 104,
          lh: 100,
          ls: '-4.5%',
          weight: 'Medium',
          x: 44,
          y: 186,
          runs: [{ start: a.length + 1, end: a.length + 1 + b.length, fill: w(0.55) }],
        }),
      },
      {
        key: `${key}/sub`,
        ...text('Subline', c.sub, {
          size: 24,
          lh: 31,
          ls: '-1.5%',
          fill: w(0.78),
          w: 620,
          x: 48,
          y: 432,
        }),
      },
      ...drift(key),
      {
        key: `${key}/card`,
        type: 'FRAME',
        name: 'Card',
        x: 1060,
        y: 132,
        w: 380,
        layout: 'col',
        gap: 4,
        pad: [22, 24],
        radius: 22,
        fill: { color: DBG, opacity: 0.5 },
        effects: [{ type: 'BACKGROUND_BLUR', blur: 28 }],
        children: [
          {
            type: 'FRAME',
            name: 'Head',
            layout: 'row',
            align: 'center',
            gap: 10,
            pad: [0, 0, 10, 0],
            w: 'fill',
            children: [
              { type: 'ELLIPSE', name: 'Live', w: 8, h: 8, fill: ORANGE },
              text('Title', c.card.title, {
                size: 15,
                lh: 20,
                ls: '0%',
                weight: 'Medium',
                fill: w(0.75),
              }),
            ],
          },
          ...c.card.rows.map(([t, when]) => caseRow(t, when)),
          text('Question', c.card.sub, { size: 15, lh: 20, ls: '-0.5%', fill: w(0.6), w: 'fill' }),
        ],
      },
    ],
  })
})

const out = join(HERE, 'x-article-covers.json')
writeFileSync(out, JSON.stringify({ page: 'Social', nodes }, null, 2))
console.log(`${nodes.length} X Article covers → ${out}`)
