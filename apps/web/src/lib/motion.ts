import { useEffect, useRef, useState } from 'react'

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Keeps a conditionally rendered surface mounted briefly while its CSS exit animation plays,
 * skipping exit delay under `prefers-reduced-motion` or active OS window resizing so breakpoint
 * transitions never lag behind the cursor. Also reports `animate` (`false` when already open on
 * initial mount so the docked sidebar never slides in on app launch).
 */
export function useAnimatedPresence(
  open: boolean,
  exitMs = 190,
): {
  mounted: boolean
  state: 'open' | 'closed'
  animate: boolean
} {
  const [mounted, setMounted] = useState(open)
  const [animate, setAnimate] = useState(!open)
  const prevOpen = useRef(open)

  useEffect(() => {
    if (prevOpen.current !== open) {
      prevOpen.current = open
      setAnimate(true)
    }
    if (open) {
      setMounted(true)
      return
    }
    if (!mounted) return
    if (
      exitMs <= 0 ||
      prefersReducedMotion() ||
      document.documentElement.dataset.windowResizing === 'true'
    ) {
      setMounted(false)
      return
    }
    const timer = setTimeout(() => setMounted(false), exitMs)
    return () => clearTimeout(timer)
  }, [open, mounted, exitMs])

  return {
    mounted: open || mounted,
    state: open ? 'open' : 'closed',
    animate: animate || prevOpen.current !== open,
  }
}
