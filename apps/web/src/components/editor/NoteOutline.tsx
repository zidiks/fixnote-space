import { redactProtectedReferences } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { cn, Tooltip, TooltipContent, TooltipTrigger } from '@fixnote/ui'
import type { Node as PmNode } from '@tiptap/pm/model'
import type { Editor } from '@tiptap/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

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
/** Scroll-spy threshold below the top of the scroll container (px). */
const SPY_ANCHOR_PX = 96
/** Top breathing room when scrolling smoothly to a clicked heading (px). */
const SCROLL_OFFSET_PX = 24
/** Max dashes shown on the right rail so very long notes stay readable without collapsing or clipping. */
const MAX_RAIL_DASHES = 32

export interface RailDash {
  key: number
  rel: 0 | 1 | 2
  active: boolean
}

/**
 * Projects headings onto the right-hand rail dashes. Up to `maxDashes` headings are rendered 1:1;
 * beyond that, the rail evenly downsamples to `maxDashes` minimap ticks while preserving the active
 * heading's relative position and indentation level.
 */
export function buildRailDashes(
  headings: readonly OutlineHeading[],
  activeIndex: number,
  minLevel: number,
  maxDashes = MAX_RAIL_DASHES,
): RailDash[] {
  const count = headings.length
  if (count === 0) return []
  const clampedActive = Math.min(count - 1, Math.max(0, activeIndex))
  const toRel = (level: number): 0 | 1 | 2 =>
    Math.min(2, Math.max(0, level - minLevel)) as 0 | 1 | 2

  if (count <= maxDashes) {
    return headings.map((h, i) => ({
      key: h.pos,
      rel: toRel(h.level),
      active: i === clampedActive,
    }))
  }

  const slots = Math.max(2, maxDashes)
  const activeSlot = Math.round((clampedActive / (count - 1)) * (slots - 1))
  const out: RailDash[] = []
  for (let s = 0; s < slots; s++) {
    const isActive = s === activeSlot
    const idx = isActive ? clampedActive : Math.round((s / (slots - 1)) * (count - 1))
    const h = headings[idx]
    out.push({
      key: s,
      rel: toRel(h ? h.level : minLevel),
      active: isActive,
    })
  }
  return out
}

/** Extracts non-empty headings (H1–H3) in document order, redacting protected fragment markers. */
export function extractOutlineHeadings(doc: PmNode): OutlineHeading[] {
  const out: OutlineHeading[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'heading') return true
    const text = redactProtectedReferences(node.textContent).replace(/\s+/g, ' ').trim()
    if (!text) return false
    const rawLevel = Number(node.attrs.level)
    const level = Number.isFinite(rawLevel) ? Math.min(3, Math.max(1, rawLevel)) : 1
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
  if (editor.isDestroyed) return null
  const direct = editor.view.nodeDOM(pos)
  if (direct instanceof HTMLElement) return direct
  try {
    const { node } = editor.view.domAtPos(Math.min(pos + 1, editor.state.doc.content.size))
    return node instanceof HTMLElement ? node : node.parentElement
  } catch {
    return null
  }
}

const DASH_WIDTH = [
  { idle: 'w-4', active: 'w-5' },
  { idle: 'w-3', active: 'w-4' },
  { idle: 'w-2', active: 'w-3' },
] as const

const ITEM_INDENT = ['pl-2.5', 'pl-5', 'pl-7.5'] as const

function OutlinePopoverItem({
  heading,
  relLevel,
  active,
  onSelect,
}: {
  heading: OutlineHeading
  relLevel: 0 | 1 | 2
  active: boolean
  onSelect: (pos: number) => void
}) {
  const textRef = useRef<HTMLSpanElement>(null)
  const itemRef = useRef<HTMLButtonElement>(null)
  const [clamped, setClamped] = useState(false)

  useEffect(() => {
    if (active) {
      itemRef.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [active])

  const checkClamped = () => {
    const el = textRef.current
    if (!el) return
    setClamped(el.scrollHeight > el.clientHeight + 1)
  }

  const button = (
    <button
      ref={itemRef}
      type="button"
      onClick={() => onSelect(heading.pos)}
      onMouseEnter={checkClamped}
      onFocus={checkClamped}
      aria-current={active ? 'location' : undefined}
      className={cn(
        'group/item relative flex w-full items-start rounded-md py-1.5 pr-2.5 text-left transition-colors',
        ITEM_INDENT[relLevel],
        active
          ? 'bg-accent/70 font-medium text-foreground'
          : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
      )}
    >
      {active ? (
        <span
          aria-hidden="true"
          className="absolute top-1.5 bottom-1.5 left-1 w-[2px] rounded-full bg-brand"
        />
      ) : null}
      <span ref={textRef} className="line-clamp-2 break-words text-[12.5px] leading-[1.35]">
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
 * Minimal ChatGPT/Notion-style heading dashes pinned to the right edge of NoteView.
 * Hovering or focusing the rail reveals a floating table of contents with scroll-spy,
 * 2-line clamping for long headings, and a tooltip when a title exceeds 2 lines.
 */
export function NoteOutline({
  editor,
  portal,
  scrollContainer,
}: {
  editor: Editor
  /** Non-scrolling outer NoteView container so the rail stays fixed while the note scrolls. */
  portal: HTMLElement | null
  /** Scrollable NoteView body element used for scroll-spy and smooth jump-to-heading. */
  scrollContainer: HTMLElement | null
}) {
  const { t } = useTranslation()
  const [headings, setHeadings] = useState<OutlineHeading[]>(() =>
    editor.isDestroyed ? [] : extractOutlineHeadings(editor.state.doc),
  )
  const [activeIndex, setActiveIndex] = useState(0)
  const [open, setOpen] = useState(false)
  const [wideEnough, setWideEnough] = useState(false)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const navRef = useRef<HTMLElement>(null)

  // Track NoteView container width so the rail hides cleanly in narrow panes (Notes 2-col, Chat open, mobile).
  useEffect(() => {
    if (!portal) return
    const update = () => setWideEnough(portal.clientWidth >= MIN_CONTAINER_WIDTH)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(portal)
    return () => ro.disconnect()
  }, [portal])

  // Keep headings synced with document edits (debounced so typing stays silky smooth).
  useEffect(() => {
    if (editor.isDestroyed) return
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
  }, [editor])

  const minLevel = useMemo(
    () => (headings.length ? Math.min(...headings.map((h) => h.level)) : 1),
    [headings],
  )

  const computeActive = useCallback(() => {
    if (!scrollContainer || headings.length === 0 || editor.isDestroyed) return
    const rect = scrollContainer.getBoundingClientRect()
    const anchor = rect.top + SPY_ANCHOR_PX

    // Near the very bottom of the note: highlight the last heading if it is on screen.
    const atBottom =
      scrollContainer.scrollHeight > scrollContainer.clientHeight + 8 &&
      scrollContainer.scrollTop + scrollContainer.clientHeight >= scrollContainer.scrollHeight - 12
    if (atBottom) {
      const last = headings[headings.length - 1]
      const lastEl = last ? headingDomElement(editor, last.pos) : null
      if (lastEl && lastEl.getBoundingClientRect().top <= rect.bottom) {
        setActiveIndex(headings.length - 1)
        return
      }
    }

    let current = 0
    for (let i = 0; i < headings.length; i++) {
      const h = headings[i]
      if (!h) continue
      const el = headingDomElement(editor, h.pos)
      if (!el) continue
      if (el.getBoundingClientRect().top <= anchor) {
        current = i
      } else {
        break
      }
    }
    setActiveIndex(current)
  }, [scrollContainer, headings, editor])

  // rAF-throttled scroll-spy on the NoteView scroll container.
  useEffect(() => {
    if (!scrollContainer || headings.length < 2 || !wideEnough) return
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        computeActive()
      })
    }
    computeActive()
    scrollContainer.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scrollContainer.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [scrollContainer, headings.length, wideEnough, computeActive])

  useEffect(() => () => clearTimeout(closeTimer.current), [])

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
      if (scrollContainer) {
        const containerRect = scrollContainer.getBoundingClientRect()
        const elRect = el.getBoundingClientRect()
        const top = Math.max(
          0,
          scrollContainer.scrollTop + (elRect.top - containerRect.top) - SCROLL_OFFSET_PX,
        )
        scrollContainer.scrollTo({ top, behavior: reduced ? 'auto' : 'smooth' })
      } else {
        el.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
      }
      const idx = headings.findIndex((h) => h.pos === pos)
      if (idx >= 0) setActiveIndex(idx)
    },
    [editor, scrollContainer, headings],
  )

  const railDashes = useMemo(
    () => buildRailDashes(headings, activeIndex, minLevel),
    [headings, activeIndex, minLevel],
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
          <div className="max-h-[min(60vh,420px)] w-64 max-w-[min(272px,42vw)] overflow-y-auto rounded-xl border bg-popover/95 p-1.5 text-popover-foreground shadow-float backdrop-blur-sm animate-in fade-in-0 slide-in-from-right-1 duration-150">
            <div className="flex flex-col gap-0.5">
              {headings.map((h, i) => {
                const rel = Math.min(2, Math.max(0, h.level - minLevel)) as 0 | 1 | 2
                return (
                  <OutlinePopoverItem
                    key={h.pos}
                    heading={h}
                    relLevel={rel}
                    active={i === activeIndex}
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
        {railDashes.map((dash) => {
          const widths = DASH_WIDTH[dash.rel]
          return (
            <span
              key={dash.key}
              aria-hidden="true"
              className={cn(
                'block shrink-0 rounded-full transition-all duration-150',
                dash.active
                  ? cn('h-[2.5px] bg-foreground', widths.active)
                  : cn(
                      'h-[2px] bg-muted-foreground/30 group-hover/rail:bg-muted-foreground/50',
                      widths.idle,
                    ),
              )}
            />
          )
        })}
      </button>
    </nav>
  )

  return createPortal(rail, portal)
}
