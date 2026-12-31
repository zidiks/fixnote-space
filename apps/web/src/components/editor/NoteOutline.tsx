import { redactProtectedReferences } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { cn, Tooltip, TooltipContent, TooltipTrigger } from '@fixnote/ui'
import type { Node as PmNode } from '@tiptap/pm/model'
import type { Editor } from '@tiptap/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isResizing, onResizeSettled } from '../../lib/resize'
import { getEditorView } from './editor-view'

export interface OutlineHeading {
  pos: number
  level: number
  text: string
}

/** Minimum NoteView container width (px) to show the right-rail dashes without touching text. */
const MIN_CONTAINER_WIDTH = 860
/** Hover leave grace period (ms) so moving between dashes and popover never flickers. */
const CLOSE_DELAY_MS = 180
/** Debounce for re-extracting headings while typing. */
const EXTRACT_DEBOUNCE_MS = 150
/** Fallback scroll-spy threshold below the top of the scroll container when no heading is on screen. */
const SPY_ANCHOR_PX = 96
/** Top breathing room when scrolling smoothly to a clicked heading (px). */
const SCROLL_OFFSET_PX = 24
/** Small inset so a heading barely touching the viewport edge doesn't flicker on/off. */
const VIEWPORT_EDGE_PX = 6
/** Safety timeout for unlocking scroll-spy after a programmatic smooth jump. */
const JUMP_LOCK_FALLBACK_MS = 450
/** Max dashes shown on the right rail so very long notes stay readable without collapsing or clipping. */
const MAX_RAIL_DASHES = 32

export type VisibleRange = readonly [start: number, end: number]

export interface RailDash {
  key: number
  rel: 0 | 1 | 2 | 3
  active: boolean
}

/**
 * Computes the inclusive `[start, end]` range of headings currently visible in the viewport.
 * If no heading element itself intersects the viewport (inside a long section), falls back to
 * the single active section heading above the viewport top.
 */
export function computeVisibleHeadingRange(
  rects: readonly { top: number; bottom: number }[],
  viewTop: number,
  viewBottom: number,
): VisibleRange {
  const count = rects.length
  if (count === 0) return [0, 0]

  const topEdge = viewTop + VIEWPORT_EDGE_PX
  const bottomEdge = viewBottom - VIEWPORT_EDGE_PX
  let firstVisible = -1
  let lastVisible = -1

  for (let i = 0; i < count; i++) {
    const r = rects[i]
    if (!r) continue
    if (r.bottom > topEdge && r.top < bottomEdge) {
      if (firstVisible === -1) firstVisible = i
      lastVisible = i
    }
  }

  if (firstVisible !== -1) return [firstVisible, lastVisible]

  // No heading element is on screen: keep the current section heading above the fold highlighted.
  const anchor = viewTop + SPY_ANCHOR_PX
  let current = 0
  for (let i = 0; i < count; i++) {
    const r = rects[i]
    if (!r) continue
    if (r.top <= anchor) {
      current = i
    } else {
      break
    }
  }
  return [current, current]
}

/**
 * Projects headings onto the right-hand rail dashes. Up to `maxDashes` headings are rendered 1:1;
 * beyond that, the rail evenly downsamples to `maxDashes` minimap ticks and highlights every tick
 * overlapping the visible heading range.
 */
export function buildRailDashes(
  headings: readonly OutlineHeading[],
  activeRange: VisibleRange,
  minLevel: number,
  maxDashes = MAX_RAIL_DASHES,
): RailDash[] {
  const count = headings.length
  if (count === 0) return []
  const start = Math.min(count - 1, Math.max(0, activeRange[0]))
  const end = Math.min(count - 1, Math.max(start, activeRange[1]))
  const toRel = (level: number): 0 | 1 | 2 | 3 =>
    Math.min(3, Math.max(0, level - minLevel)) as 0 | 1 | 2 | 3

  if (count <= maxDashes) {
    return headings.map((h, i) => ({
      key: h.pos,
      rel: toRel(h.level),
      active: i >= start && i <= end,
    }))
  }

  const slots = Math.max(2, maxDashes)
  const out: RailDash[] = []
  for (let s = 0; s < slots; s++) {
    const slotStart = Math.floor((s * count) / slots)
    const slotEnd = Math.max(slotStart, Math.floor(((s + 1) * count) / slots) - 1)
    const repIdx = Math.round((s / (slots - 1)) * (count - 1))
    const h = headings[repIdx]
    out.push({
      key: s,
      rel: toRel(h ? h.level : minLevel),
      active: slotEnd >= start && slotStart <= end,
    })
  }
  return out
}

/** Extracts non-empty headings (H1–H4) in document order, redacting protected fragment markers. */
export function extractOutlineHeadings(doc: PmNode): OutlineHeading[] {
  const out: OutlineHeading[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'heading') return true
    const text = redactProtectedReferences(node.textContent).replace(/\s+/g, ' ').trim()
    if (!text) return false
    const rawLevel = Number(node.attrs.level)
    const level = Number.isFinite(rawLevel) ? Math.min(4, Math.max(1, rawLevel)) : 1
    out.push({ pos, level, text })
    return false
  })
  return out
}

function sameHeadings(a: readonly OutlineHeading[], b: readonly OutlineHeading[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i]?.pos !== b[i]?.pos || a[i]?.level !== b[i]?.level || a[i]?.text !== b[i]?.text) {
      return false
    }
  }
  return true
}

function headingDomElement(editor: Editor, pos: number): HTMLElement | null {
  const view = getEditorView(editor)
  if (!view) return null
  const direct = view.nodeDOM(pos)
  if (direct instanceof HTMLElement) return direct
  try {
    const { node } = view.domAtPos(Math.min(pos + 1, editor.state.doc.content.size))
    return node instanceof HTMLElement ? node : node.parentElement
  } catch {
    return null
  }
}

// Constant widths per heading level: active state changes only color/opacity, never width or height.
const DASH_WIDTH = ['w-4', 'w-3', 'w-2', 'w-1.5'] as const
const ITEM_INDENT = ['pl-2.5', 'pl-5', 'pl-7.5', 'pl-10'] as const

function OutlinePopoverItem({
  heading,
  relLevel,
  active,
  onSelect,
}: {
  heading: OutlineHeading
  relLevel: 0 | 1 | 2 | 3
  active: boolean
  onSelect: (pos: number) => void
}) {
  const textRef = useRef<HTMLSpanElement>(null)
  const [clamped, setClamped] = useState(false)

  const checkClamped = () => {
    const el = textRef.current
    if (!el) return
    setClamped(el.scrollWidth > el.clientWidth + 1)
  }

  const button = (
    <button
      type="button"
      data-outline-active={active ? 'true' : undefined}
      onClick={() => onSelect(heading.pos)}
      onMouseEnter={checkClamped}
      onFocus={checkClamped}
      aria-current={active ? 'location' : undefined}
      className={cn(
        'flex w-full items-center rounded-md py-1.5 pr-2.5 text-left transition-colors',
        ITEM_INDENT[relLevel],
        active ? 'text-foreground' : 'text-muted-foreground/55 hover:text-foreground',
      )}
    >
      <span ref={textRef} className="block min-w-0 flex-1 truncate text-[12.5px] leading-[1.35]">
        {heading.text}
      </span>
    </button>
  )

  if (!clamped) return button

  return (
    <Tooltip delayDuration={250}>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent
        side="left"
        align="center"
        className="max-w-72 break-words text-xs leading-snug"
      >
        {heading.text}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * Minimal heading dashes pinned to the right edge of NoteView.
 * Highlights every heading currently inside the viewport purely via color/opacity (constant dash
 * widths, no accent bar or background fill in the hover popover).
 */
export function NoteOutline({
  editor,
  noteId,
  portal,
  scrollContainer,
}: {
  editor: Editor
  /** Re-extracts headings and resets scroll-spy when the editor swaps notes in-place. */
  noteId?: string
  /** Non-scrolling outer NoteView container so the rail stays fixed while the note scrolls. */
  portal: HTMLElement | null
  /** Scrollable NoteView body element used for scroll-spy and smooth jump-to-heading. */
  scrollContainer: HTMLElement | null
}) {
  const { t } = useTranslation()
  const [headings, setHeadings] = useState<OutlineHeading[]>(() =>
    editor.isDestroyed ? [] : extractOutlineHeadings(editor.state.doc),
  )
  const [activeRange, setActiveRange] = useState<VisibleRange>([0, 0])
  const [open, setOpen] = useState(false)
  const [wideEnough, setWideEnough] = useState(false)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const jumpLock = useRef(false)
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const navRef = useRef<HTMLElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  // Track NoteView container width so the rail hides cleanly in narrow panes (Notes 2-col, Chat open, mobile).
  useEffect(() => {
    if (!portal) return
    let frame = 0
    let latestWidth = portal.clientWidth
    setWideEnough(latestWidth >= MIN_CONTAINER_WIDTH)
    const ro = new ResizeObserver((entries) => {
      const nextWidth = entries[0]?.contentRect.width ?? portal.clientWidth
      latestWidth = nextWidth
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        setWideEnough(latestWidth >= MIN_CONTAINER_WIDTH)
      })
    })
    ro.observe(portal)
    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
    }
  }, [portal])

  const prevNoteId = useRef(noteId)
  // Keep headings synced with document edits and in-place note swaps (skipped while rail is hidden).
  useEffect(() => {
    if (editor.isDestroyed) return
    if (prevNoteId.current !== noteId) {
      prevNoteId.current = noteId
      setOpen(false)
      setActiveRange([0, 0])
    }
    if (!wideEnough) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      if (editor.isDestroyed) return
      const next = extractOutlineHeadings(editor.state.doc)
      setHeadings((prev) => (sameHeadings(prev, next) ? prev : next))
    }
    const onTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (!transaction.docChanged) return
      clearTimeout(timer)
      timer = setTimeout(refresh, EXTRACT_DEBOUNCE_MS)
    }
    refresh()
    editor.on('transaction', onTransaction)
    return () => {
      clearTimeout(timer)
      editor.off('transaction', onTransaction)
    }
  }, [editor, noteId, wideEnough])

  const minLevel = useMemo(
    () => (headings.length ? Math.min(...headings.map((h) => h.level)) : 1),
    [headings],
  )

  const computeActive = useCallback(() => {
    if (!scrollContainer || headings.length === 0 || editor.isDestroyed) return
    const view = scrollContainer.getBoundingClientRect()
    const rects: { top: number; bottom: number }[] = []
    for (let i = 0; i < headings.length; i++) {
      const h = headings[i]
      const el = h ? headingDomElement(editor, h.pos) : null
      if (el) {
        const r = el.getBoundingClientRect()
        rects.push({ top: r.top, bottom: r.bottom })
      } else {
        rects.push({ top: Number.POSITIVE_INFINITY, bottom: Number.POSITIVE_INFINITY })
      }
    }
    const next = computeVisibleHeadingRange(rects, view.top, view.bottom)
    setActiveRange((prev) => (prev[0] === next[0] && prev[1] === next[1] ? prev : next))
  }, [scrollContainer, headings, editor])

  // Throttled scroll-spy (~80ms) on the NoteView scroll container; deferred during active resize.
  useEffect(() => {
    if (!scrollContainer || headings.length < 2 || !wideEnough) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let frame = 0
    const run = () => {
      if (!jumpLock.current && !isResizing()) computeActive()
    }
    const onScroll = () => {
      if (jumpLock.current || isResizing() || timer) return
      timer = setTimeout(() => {
        timer = undefined
        if (!frame) {
          frame = requestAnimationFrame(() => {
            frame = 0
            run()
          })
        }
      }, 80)
    }
    const onScrollEnd = () => {
      if (jumpLock.current) {
        jumpLock.current = false
        clearTimeout(jumpTimer.current)
      }
      run()
    }
    const cancelJumpLock = () => {
      if (!jumpLock.current) return
      jumpLock.current = false
      clearTimeout(jumpTimer.current)
    }
    run()
    scrollContainer.addEventListener('scroll', onScroll, { passive: true })
    scrollContainer.addEventListener('scrollend', onScrollEnd, { passive: true })
    scrollContainer.addEventListener('wheel', cancelJumpLock, { passive: true })
    scrollContainer.addEventListener('touchstart', cancelJumpLock, { passive: true })
    const ro = new ResizeObserver(() => {
      if (!isResizing()) onScroll()
    })
    ro.observe(scrollContainer)
    const unsubSettled = onResizeSettled(run)
    return () => {
      scrollContainer.removeEventListener('scroll', onScroll)
      scrollContainer.removeEventListener('scrollend', onScrollEnd)
      scrollContainer.removeEventListener('wheel', cancelJumpLock)
      scrollContainer.removeEventListener('touchstart', cancelJumpLock)
      ro.disconnect()
      unsubSettled()
      clearTimeout(timer)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [scrollContainer, headings.length, wideEnough, computeActive])

  // Scroll only the popover list itself once when opened, never ancestor containers.
  useEffect(() => {
    if (!open) return
    const list = listRef.current
    if (!list) return
    const first = list.querySelector<HTMLElement>('[data-outline-active="true"]')
    if (!first) return
    const top = first.offsetTop
    const bottom = top + first.offsetHeight
    if (top < list.scrollTop || bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = Math.max(0, top - list.clientHeight / 3)
    }
  }, [open])

  useEffect(
    () => () => {
      clearTimeout(closeTimer.current)
      clearTimeout(jumpTimer.current)
    },
    [],
  )

  const openPanel = () => {
    clearTimeout(closeTimer.current)
    setOpen(true)
  }

  const scheduleClose = () => {
    clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS)
  }

  const jumpTo = useCallback(
    (pos: number) => {
      if (editor.isDestroyed) return
      const el = headingDomElement(editor, pos)
      if (!el) return
      const reduced =
        typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
      const idx = headings.findIndex((h) => h.pos === pos)
      if (idx >= 0) {
        setActiveRange((prev) => (prev[0] === idx && prev[1] === idx ? prev : [idx, idx]))
      }
      clearTimeout(jumpTimer.current)
      if (scrollContainer && !reduced) {
        // Hold scroll-spy steady while smooth scroll glides to the clicked heading.
        jumpLock.current = true
        jumpTimer.current = setTimeout(() => {
          jumpLock.current = false
          computeActive()
        }, JUMP_LOCK_FALLBACK_MS)
      }
      if (scrollContainer) {
        const containerRect = scrollContainer.getBoundingClientRect()
        const elRect = el.getBoundingClientRect()
        const top = Math.max(
          0,
          scrollContainer.scrollTop + (elRect.top - containerRect.top) - SCROLL_OFFSET_PX,
        )
        scrollContainer.scrollTo({ top, behavior: reduced ? 'auto' : 'smooth' })
        if (reduced) computeActive()
      } else {
        el.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
      }
    },
    [editor, scrollContainer, headings, computeActive],
  )

  // Dismiss the outline popover on outside click, Escape, or window blur.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (target && navRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
    }
    const onBlur = () => setOpen(false)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [open])

  const railDashes = useMemo(
    () => buildRailDashes(headings, activeRange, minLevel),
    [headings, activeRange, minLevel],
  )

  if (!portal || !wideEnough || headings.length < 2) return null

  const compactGap =
    railDashes.length > 24
      ? 'gap-1'
      : railDashes.length > 16
        ? 'gap-1.5'
        : railDashes.length > 10
          ? 'gap-2'
          : 'gap-2.5'

  const rail = (
    <nav
      ref={navRef}
      aria-label={t('outline.label')}
      onMouseEnter={openPanel}
      onMouseLeave={scheduleClose}
      onFocus={openPanel}
      onBlur={(e) => {
        if (!navRef.current?.contains(e.relatedTarget as Node | null)) {
          setOpen(false)
        }
      }}
      className="group/rail absolute top-1/2 right-3 z-20 -translate-y-1/2 select-none"
    >
      {/* Floating table of contents popover to the left of the dashes (pr-2.5 acts as hover bridge). */}
      {open ? (
        <div className="absolute top-1/2 right-full -translate-y-1/2 pr-2.5">
          <div
            ref={listRef}
            className="max-h-[min(60vh,420px)] w-64 max-w-[min(272px,42vw)] overflow-y-auto rounded-xl border bg-popover/95 p-1.5 text-popover-foreground shadow-float backdrop-blur-sm animate-in fade-in-0 slide-in-from-right-1 duration-150"
          >
            <div className="flex flex-col gap-0.5">
              {headings.map((h, i) => {
                const rel = Math.min(3, Math.max(0, h.level - minLevel)) as 0 | 1 | 2 | 3
                const isActive = i >= activeRange[0] && i <= activeRange[1]
                return (
                  <OutlinePopoverItem
                    key={h.pos}
                    heading={h}
                    relLevel={rel}
                    active={isActive}
                    onSelect={jumpTo}
                  />
                )
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Minimal right-aligned dashes rail */}
      <button
        type="button"
        aria-label={t('outline.label')}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'flex max-h-[48vh] flex-col items-end overflow-hidden rounded-lg px-1.5 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring',
          compactGap,
        )}
      >
        {railDashes.map((dash) => (
          <span
            key={dash.key}
            aria-hidden="true"
            className={cn(
              'block h-[2px] shrink-0 rounded-full transition-colors duration-150',
              DASH_WIDTH[dash.rel],
              dash.active
                ? 'bg-foreground'
                : 'bg-muted-foreground/25 group-hover/rail:bg-muted-foreground/45',
            )}
          />
        ))}
      </button>
    </nav>
  )

  return createPortal(rail, portal)
}
