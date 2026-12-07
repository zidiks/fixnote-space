/*
 * "Tidy up" card timeline — one loop of 10.6 s.
 *
 *  0.00–0.60  frame 1: six suggestions (folders, titles, duplicates)
 *  0.60–1.30  the pointer comes to the folder picked by AI for row 1
 *  1.38       click → folder menu 1.46–1.64 (frame 2: Personal ✓ by AI)
 *  1.80–2.25  pointer browses down to Ideas (hover follows it), pauses
 *  2.75–3.00  back to Personal, click 3.10 → menu closes 3.20–3.35
 *  3.35–3.95  to Accept, click → row 1 leaves, the rest closes up (4.02–4.50)
 *  4.60–5.20  to Titles → Accept all: both titles applied, section closes
 *  6.05–6.65  to Merge: the duplicate is merged, section closes
 *  6.80–8.30  rest on the tidier list ("2 suggestions")
 *  8.30–8.90  to Scan, click → "Scanning…" → suggestions come back
 *             (layout opens 9.20–9.60, rows fade back 9.50–10.10), pointer
 *             leaves; 10.10–10.60 hold = frame 0
 */

export const DURATION = 10.6
export const STILL_TIME = 0

type Bezier = [number, number, number, number]
const SETTLE: Bezier = [0.22, 0.61, 0.36, 1]
const INOUT: Bezier = [0.45, 0, 0.25, 1]
const GLIDE: Bezier = [0.35, 0, 0.15, 1]

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

function bezier([x1, y1, x2, y2]: Bezier) {
  const cx = (u: number) => 3 * (1 - u) ** 2 * u * x1 + 3 * (1 - u) * u * u * x2 + u ** 3
  const cy = (u: number) => 3 * (1 - u) ** 2 * u * y1 + 3 * (1 - u) * u * u * y2 + u ** 3
  return (x: number) => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let lo = 0
    let hi = 1
    for (let i = 0; i < 26; i++) {
      const m = (lo + hi) / 2
      if (cx(m) < x) lo = m
      else hi = m
    }
    return cy((lo + hi) / 2)
  }
}

export const settle = bezier(SETTLE)
export const inout = bezier(INOUT)
export const glide = bezier(GLIDE)

export const span = (t: number, [a, b]: readonly [number, number], ease = settle) =>
  ease(clamp01((t - a) / (b - a)))

/** 0…1…0 over a press (scale 1 → 0.97 → 1). */
export const pressAt = (t: number, at: number, d = 0.12) =>
  t >= at && t < at + d ? Math.sin((Math.PI * (t - at)) / d) : 0

const F = 0.2
const w = (a: number, d = F): [number, number] => [a, a + d]

export const T = {
  pointerIn: [0.6, 0.75] as [number, number],
  toChip: [0.6, 1.3] as [number, number],
  clickChip: 1.38,
  menuIn: [1.46, 1.64] as [number, number],
  toIdeas: [1.8, 2.25] as [number, number],
  toPersonal: [2.75, 3.0] as [number, number],
  clickPersonal: 3.1,
  menuOut: [3.2, 3.35] as [number, number],
  toAccept: [3.35, 3.85] as [number, number],
  clickAccept: 3.95,
  row0Out: w(4.02),
  foldersClose: [4.12, 4.5] as [number, number],
  toTitlesAll: [4.6, 5.1] as [number, number],
  clickTitlesAll: 5.2,
  titleRowOut: [w(5.27), w(5.35)] as readonly [
    readonly [number, number],
    readonly [number, number],
  ],
  titlesOut: w(5.5),
  titlesClose: [5.6, 6.0] as [number, number],
  toMerge: [6.05, 6.55] as [number, number],
  clickMerge: 6.65,
  dupsOut: w(6.72, 0.24),
  aside: [6.8, 7.3] as [number, number],
  toScan: [8.3, 8.8] as [number, number],
  clickScan: 8.9,
  pointerOut: [9.05, 9.65] as [number, number],
  pointerFade: [9.3, 9.6] as [number, number],
  restore: [9.2, 9.6] as [number, number],
  back: {
    row0: w(9.5, 0.26),
    titles: w(9.58, 0.26),
    trow: [w(9.64, 0.26), w(9.7, 0.26)] as readonly [
      readonly [number, number],
      readonly [number, number],
    ],
    dups: w(9.78, 0.26),
    drow: w(9.84, 0.26),
  },
} as const

export const STATUS_KEYS = ['s6', 's5', 's3', 's2', 'scanning'] as const
export type StatusKey = (typeof STATUS_KEYS)[number]

/** Status line under the title: which text is shown from when. */
export const STATUS_STEPS: readonly { t: number; key: StatusKey }[] = [
  { t: -1, key: 's6' },
  { t: 4.04, key: 's5' },
  { t: 5.3, key: 's3' },
  { t: 6.76, key: 's2' },
  { t: 8.96, key: 'scanning' },
  { t: 9.9, key: 's6' },
]

/** Folder count in its section header. */
export const FOLDER_COUNT_STEPS = [
  { t: -1, key: '3' },
  { t: 4.04, key: '2' },
  { t: 9.5, key: '3' },
] as const

/** Swap time of stacked texts: the old one out, then the new one in. */
export const SWAP = 0.18

/**
 * Opacity of each variant of a stacked text at t: the outgoing one fades
 * out in the first half of SWAP, the incoming one in during the second half,
 * so two texts of different widths never overlap.
 */
export function swapOpacities<K extends string>(
  steps: readonly { t: number; key: K }[],
  t: number,
) {
  const out = new Map<K, number>()
  for (const s of steps) out.set(s.key, 0)
  let i = 0
  while (i + 1 < steps.length) {
    const next = steps[i + 1]
    if (!next || next.t > t) break
    i++
  }
  const cur = steps[i]
  if (!cur) return out
  const prev = steps[i - 1]
  const p = clamp01((t - cur.t) / SWAP)
  if (prev && p < 1) {
    if (p < 0.5) out.set(prev.key, 1 - inout(p * 2))
    else out.set(cur.key, inout(p * 2 - 1))
    if (prev.key === cur.key) out.set(cur.key, 1)
  } else {
    out.set(cur.key, 1)
  }
  return out
}
