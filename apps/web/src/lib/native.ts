import type { Platform } from '@fixnote/core'
import { useEffect } from 'react'

interface NativeActions {
  back: () => void
  forward: () => void
  search: () => void
}

/**
 * Browser shortcuts that make no sense in a desktop app (reload, print, find, view source…).
 * On a Mac ⌘H (hide) and ⌘W (close the window) belong to the app menu: a key the page swallows
 * never reaches the menu in WKWebView, so they pass.
 */
function isBrowserShortcut(e: KeyboardEvent, apple: boolean): boolean {
  const mod = apple ? e.metaKey : e.ctrlKey
  // Physical key first, so the same shortcuts are caught on any layout.
  const key = e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase()
  if (['f3', 'f5', 'f7'].includes(key)) return true
  const keys = apple
    ? ['r', 'p', 'g', 'u', 's', 'o', 'l', 't']
    : ['r', 'p', 'g', 'u', 's', 'h', 'o', 'l', 't', 'w']
  if (mod && keys.includes(key) && !e.altKey) return true
  if (mod && e.shiftKey && ['r', 'p', 'g'].includes(key)) return true
  // Zoom stays available on the web only.
  if (mod && ['+', '=', '-', '0'].includes(key)) return true
  return false
}

/**
 * Makes the app behave like an app, not a page.
 * Everywhere: mouse back/forward buttons and Alt+←/→ (not on a Mac, where ⌥←/→ moves by a word
 * and ⌘[ / ⌘] go back and forward) drive in-app history; dropped files never
 * replace the page. Desktop only: no browser context menu (our own menus still open), no browser
 * shortcuts, Ctrl/⌘+F opens search. Dev tools stay reachable in development builds.
 */
export function useNativeFeel(platform: Platform, apple: boolean, actions: NativeActions) {
  useEffect(() => {
    const desktop = platform.kind === 'desktop'
    const dev = import.meta.env.DEV

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault()
        actions.back()
      } else if (e.button === 4) {
        e.preventDefault()
        actions.forward()
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (
        !apple &&
        e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      ) {
        e.preventDefault()
        if (e.key === 'ArrowLeft') actions.back()
        else actions.forward()
        return
      }
      if (e.defaultPrevented) return
      const mod = apple ? e.metaKey : e.ctrlKey
      const isF = e.code === 'KeyF' || e.key.toLowerCase() === 'f'
      // Ctrl+Shift+F / ⌘⇧F opens global search everywhere (standard across editors & note apps).
      if (mod && e.shiftKey && !e.altKey && (!apple || !e.ctrlKey) && isF) {
        if (!document.querySelector('[role="dialog"], [role="alertdialog"]')) {
          e.preventDefault()
          actions.search()
        }
        return
      }
      if (!desktop) return
      // When a note is open, NoteEditor claims Mod+F in capture phase for in-note Find.
      // Outside a note, Mod+F falls back to global search so the shortcut is never dead.
      if (mod && !e.shiftKey && !e.altKey && (!apple || !e.ctrlKey) && isF) {
        e.preventDefault()
        if (!document.querySelector('[role="dialog"], [role="alertdialog"]')) {
          actions.search()
        }
        return
      }
      if (isBrowserShortcut(e, apple)) e.preventDefault()
    }
    const onContextMenu = (e: MouseEvent) => {
      // Custom menus (Radix) open on their triggers first; this only hides the browser's menu.
      if (desktop && !dev) e.preventDefault()
      if (desktop && dev && !e.shiftKey) e.preventDefault() // Shift+right-click → inspect in dev
    }
    const onDrag = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
    }

    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('keydown', onKey)
    window.addEventListener('contextmenu', onContextMenu)
    window.addEventListener('dragover', onDrag)
    window.addEventListener('drop', onDrag)
    return () => {
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('contextmenu', onContextMenu)
      window.removeEventListener('dragover', onDrag)
      window.removeEventListener('drop', onDrag)
    }
  }, [platform, apple, actions])
}
