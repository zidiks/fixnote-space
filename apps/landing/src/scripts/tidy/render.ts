import {
  clamp01,
  DURATION,
  FOLDER_COUNT_STEPS,
  glide,
  inout,
  pressAt,
  STATUS_KEYS,
  STATUS_STEPS,
  span,
  swapOpacities,
  T,
} from './timeline'

export interface TidyRenderer {
  duration: number
  render(t: number, still?: boolean): void
  measure(): void
}

interface Pt {
  x: number
  y: number
}

/** Leaves over `out`, comes back over `back` (the scan at the end). */
const leaveReturn = (t: number, out: readonly [number, number], back: readonly [number, number]) =>
  t < back[0] ? 1 - span(t, out, inout) : span(t, back)

/**
 * Binds frames to the TidyCard DOM. Row heights, section heights, the menu
 * rows and the pointer targets are measured from the real layout in card px
 * (scale-independent), cached, and re-measured on demand.
 */
export function tidyRenderer(root: HTMLElement): TidyRenderer {
  const $ = (n: string) => {
    const el = root.querySelector<HTMLElement>(`[data-a="${n}"]`)
    if (!el) throw new Error(`TidyCard: missing [data-a="${n}"]`)
    return el
  }

  const el = {
    status: STATUS_KEYS.map((k) => [k, $(`status-${k}`)] as const),
    fcount: (['3', '2'] as const).map((k) => [k, $(`fcount${k}`)] as const),
    frow: [$('frow0'), $('frow1'), $('frow2')] as const,
    foldersList: $('foldersList'),
    secTitles: $('secTitles'),
    trow: [$('trow0'), $('trow1')] as const,
    secDups: $('secDups'),
    drow: $('drow'),
    chip0: $('chip0'),
    accept0: $('accept0'),
    titlesAll: $('titlesAll'),
    merge: $('merge'),
    scan: $('scan'),
    menu: $('menu'),
    menuHover: $('menuHover'),
    itemFirst: $('mi0'),
    itemPersonal: $('mi4'),
    itemIdeas: $('mi5'),
    itemCount: root.querySelectorAll('[data-a^="mi"]').length,
    pointer: $('pointer'),
    arrow: $('arrow'),
  }

  const cache = new Map<HTMLElement, Record<string, string>>()
  const set = (node: HTMLElement, prop: string, value: string) => {
    let c = cache.get(node)
    if (!c) {
      c = {}
      cache.set(node, c)
    }
    if (c[prop] === value) return
    c[prop] = value
    node.style.setProperty(prop, value)
  }
  const op = (node: HTMLElement, v: number) =>
    set(node, 'opacity', v <= 0 ? '0' : v >= 1 ? '1' : v.toFixed(3))
  const tf = (node: HTMLElement, y: number, scale = 1) =>
    set(
      node,
      'transform',
      Math.abs(y) < 0.005 && scale === 1
        ? 'none'
        : `translateY(${y.toFixed(2)}px)${scale !== 1 ? ` scale(${scale.toFixed(4)})` : ''}`,
    )

  /* ── Measurement (card px) ─────────────────────────────────────────── */
  let rowH = 76
  let listH = 228
  let titlesShift = 208
  let itemsTop = 0
  let itemsLeft = 0
  let itemsRight = 0
  const p = {
    chip: { x: 0, y: 0 },
    ideas: { x: 0, y: 0 },
    personal: { x: 0, y: 0 },
    accept: { x: 0, y: 0 },
    titlesAll: { x: 0, y: 0 },
    merge: { x: 0, y: 0 },
    scan: { x: 0, y: 0 },
  }

  const measure = () => {
    for (const n of [
      ...el.frow,
      el.secDups,
      el.menu,
      el.chip0,
      el.accept0,
      el.titlesAll,
      el.merge,
      el.scan,
    ]) {
      n.style.transform = 'none'
    }
    el.foldersList.style.height = ''
    cache.clear()

    const box = root.getBoundingClientRect()
    const k = box.width / root.offsetWidth || 1
    const r = (n: HTMLElement) => {
      const b = n.getBoundingClientRect()
      return {
        x: (b.left - box.left) / k,
        y: (b.top - box.top) / k,
        w: b.width / k,
        h: b.height / k,
      }
    }
    const at = (n: HTMLElement, dx = -6, dy = -1): Pt => {
      const q = r(n)
      return { x: q.x + q.w / 2 + dx, y: q.y + q.h / 2 + dy }
    }

    // Align the dropdown directly below the first folder chip (works across all locales).
    const chipBox = r(el.chip0)
    el.menu.style.left = `${chipBox.x.toFixed(2)}px`
    el.menu.style.top = `${(chipBox.y + chipBox.h + 6).toFixed(2)}px`

    rowH = r(el.frow[0]).h
    listH = r(el.foldersList).h
    titlesShift = r(el.secDups).y - r(el.secTitles).y
    const first = r(el.itemFirst)
    itemsTop = first.y
    itemsLeft = first.x
    itemsRight = first.x + first.w
    p.chip = at(el.chip0, -4)
    p.ideas = at(el.itemIdeas, -40, 2)
    p.personal = at(el.itemPersonal, -46, 1)
    p.accept = at(el.accept0)
    p.titlesAll = { ...at(el.titlesAll), y: at(el.titlesAll).y - rowH }
    p.merge = { ...at(el.merge), y: at(el.merge).y - rowH - titlesShift }
    p.scan = at(el.scan)
  }
  measure()

  /* ── Pointer path: soft arcs that slow down at the end ─────────────── */
  const OUT: Pt = { x: 880, y: 860 }
  const ASIDE: Pt = { x: 600, y: 560 }
  const arc = (a: Pt, b: Pt, u: number): Pt => {
    const e = glide(u)
    const cx = (a.x + b.x) / 2 - (b.y - a.y) * 0.16
    const cy = (a.y + b.y) / 2 + (b.x - a.x) * 0.16
    const v = 1 - e
    return {
      x: v * v * a.x + 2 * v * e * cx + e * e * b.x,
      y: v * v * a.y + 2 * v * e * cy + e * e * b.y,
    }
  }
  const pointerAt = (t: number): Pt => {
    const legs: [readonly [number, number], Pt, Pt][] = [
      [T.toChip, OUT, p.chip],
      [T.toIdeas, p.chip, p.ideas],
      [T.toPersonal, p.ideas, p.personal],
      [T.toAccept, p.personal, p.accept],
      [T.toTitlesAll, p.accept, p.titlesAll],
      [T.toMerge, p.titlesAll, p.merge],
      [T.aside, p.merge, ASIDE],
      [T.toScan, ASIDE, p.scan],
      [T.pointerOut, p.scan, OUT],
    ]
    let pos = OUT
    for (const [[a, b], from, to] of legs) {
      if (t < a) break
      pos = t < b ? arc(from, to, clamp01((t - a) / (b - a))) : to
    }
    return pos
  }

  const render = (time: number, still = false) => {
    const t = time >= DURATION - 1e-9 || time < 0 ? 0 : time
    const restore = span(t, T.restore, inout)
    const c1 = span(t, T.foldersClose, inout) * (1 - restore)
    const c2 = span(t, T.titlesClose, inout) * (1 - restore)

    /* Status line and folder count. */
    const st = swapOpacities(STATUS_STEPS, t)
    for (const [key, n] of el.status) op(n, st.get(key) ?? 0)
    const fc = swapOpacities(FOLDER_COUNT_STEPS, t)
    for (const [key, n] of el.fcount) op(n, fc.get(key) ?? 0)

    /* Folders: row 1 accepted, the others close up. */
    op(el.frow[0], leaveReturn(t, T.row0Out, T.back.row0))
    set(el.foldersList, 'height', `${(listH - rowH * c1).toFixed(2)}px`)
    tf(el.frow[1], -rowH * c1)
    tf(el.frow[2], -rowH * c1)

    /* Titles: both applied (staggered), then the section closes. */
    op(el.secTitles, leaveReturn(t, T.titlesOut, T.back.titles))
    op(el.trow[0], leaveReturn(t, T.titleRowOut[0], T.back.trow[0]))
    op(el.trow[1], leaveReturn(t, T.titleRowOut[1], T.back.trow[1]))

    /* Duplicates: merged; the section slides up as the ones above close. */
    tf(el.secDups, -titlesShift * c2)
    op(el.secDups, leaveReturn(t, T.dupsOut, T.back.dups))
    op(el.drow, t < T.back.drow[0] ? 1 : span(t, T.back.drow))

    /* Folder menu (frame 2). */
    const mIn = span(t, T.menuIn)
    const mOut = span(t, T.menuOut, inout)
    const open = t < T.menuIn[0] ? 0 : mIn * (1 - mOut)
    op(el.menu, open)
    tf(
      el.menu,
      t < T.menuOut[0] ? -4 * (1 - mIn) : 0,
      t < T.menuOut[0] ? 0.97 + 0.03 * mIn : 1 - 0.02 * mOut,
    )

    /* Pointer and the menu row under it. */
    const vis = still ? 0 : span(t, T.pointerIn) * (1 - span(t, T.pointerFade))
    const ptr = vis > 0 ? pointerAt(t) : OUT
    op(el.pointer, vis)
    set(el.pointer, 'transform', `translate(${ptr.x.toFixed(2)}px, ${ptr.y.toFixed(2)}px)`)
    const row = Math.floor((ptr.y - itemsTop) / 32)
    const inside =
      open > 0 && ptr.x >= itemsLeft && ptr.x <= itemsRight && row >= 0 && row < el.itemCount
    op(el.menuHover, inside ? open : 0)
    if (inside) tf(el.menuHover, row * 32)

    /* Clicks: the arrow and the pressed control dip slightly. */
    const clicks = [
      T.clickChip,
      T.clickPersonal,
      T.clickAccept,
      T.clickTitlesAll,
      T.clickMerge,
      T.clickScan,
    ]
    const press = Math.max(...clicks.map((c) => pressAt(t, c)))
    set(el.arrow, 'transform', press > 0 ? `scale(${(1 - 0.1 * press).toFixed(4)})` : 'none')
    const dip = (n: HTMLElement, at: number) => tf(n, 0, 1 - 0.03 * pressAt(t, at))
    dip(el.chip0, T.clickChip)
    dip(el.accept0, T.clickAccept)
    dip(el.titlesAll, T.clickTitlesAll)
    dip(el.merge, T.clickMerge)
    dip(el.scan, T.clickScan)
  }

  return { duration: DURATION, render, measure }
}
