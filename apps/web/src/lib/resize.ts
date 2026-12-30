import { useEffect } from 'react'
import { docking, type Layout } from '../app/store'

const RESIZE_SETTLE_MS = 140

/**
 * Returns true when resizing the window to `nextWidth` flips either docking breakpoint
 * (sidebar drawer or right-hand overlay), requiring an immediate store update mid-drag.
 */
export function shouldSyncResizeWidth(
  state: {
    narrow: boolean
    width: number
    layout: Layout | null
    listWidth: number
    chatOpen: boolean
  },
  nextWidth: number,
): boolean {
  const prev = docking(state)
  const next = docking({ ...state, width: nextWidth })
  return prev.sidebarDrawer !== next.sidebarDrawer || prev.chatOverlay !== next.chatOverlay
}

/**
 * Marks `<html>` with `data-window-resizing="true"` while an OS/browser window resize drag is
 * active, clearing it once resizing settles. CSS uses this flag to temporarily pause decorative
 * transitions and hover hit-testing so resizing tracks the cursor at native 60/120fps.
 */
export function useWindowResizeGuard() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const root = document.documentElement
    const onResize = () => {
      if (root.dataset.windowResizing !== 'true') {
        root.dataset.windowResizing = 'true'
      }
      clearTimeout(timer)
      timer = setTimeout(() => {
        delete root.dataset.windowResizing
      }, RESIZE_SETTLE_MS)
    }
    window.addEventListener('resize', onResize, { passive: true })
    return () => {
      clearTimeout(timer)
      window.removeEventListener('resize', onResize)
      delete root.dataset.windowResizing
    }
  }, [])
}
