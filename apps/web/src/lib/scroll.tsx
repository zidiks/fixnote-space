import { cn } from '@fixnote/ui'
import { type ReactNode, type RefObject, useEffect, useRef } from 'react'

/**
 * Toggles `.fx-scroll-fade-top` directly on a scroll container inside a `{ passive: true }`
 * native scroll listener. Causes zero React re-renders on scroll start and lets the browser
 * compositor keep inertial scrolling off the main thread.
 */
export function useScrollFadeTop(
  target: RefObject<HTMLElement | null> | HTMLElement | null,
  resetKey?: unknown,
) {
  useEffect(() => {
    const el = target && 'current' in target ? target.current : target
    if (!el) return
    const sync = () => {
      const next = el.scrollTop > 1
      if (next !== el.classList.contains('fx-scroll-fade-top')) {
        el.classList.toggle('fx-scroll-fade-top', next)
      }
    }
    sync()
    el.addEventListener('scroll', sync, { passive: true })
    return () => {
      el.removeEventListener('scroll', sync)
      el.classList.remove('fx-scroll-fade-top')
    }
  }, [target])

  const prevKey = useRef(resetKey)
  useEffect(() => {
    if (prevKey.current === resetKey) return
    prevKey.current = resetKey
    const el = target && 'current' in target ? target.current : target
    if (el) el.classList.toggle('fx-scroll-fade-top', el.scrollTop > 1)
  }, [target, resetKey])
}

/**
 * Scrollable page surface with an automatic soft top fade-out mask once scrolled past 1px,
 * matching the note editor's top scroll fade without triggering React re-renders on scroll.
 */
export function ScrollPane({
  className,
  resetKey,
  children,
}: {
  className?: string
  resetKey?: unknown
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useScrollFadeTop(ref, resetKey)
  return (
    <div ref={ref} className={cn('min-h-0 flex-1 overflow-y-auto', className)}>
      {children}
    </div>
  )
}
