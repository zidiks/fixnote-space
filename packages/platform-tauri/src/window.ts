import type { WindowControls } from '@fixnote/core'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'

export function windowControls(): WindowControls {
  const win = getCurrentWindow()
  return {
    minimize: () => win.minimize(),
    toggleMaximize: () => win.toggleMaximize(),
    close: () => win.close(),
    isMaximized: () => win.isMaximized(),
    onResized: (cb) => win.onResized(() => cb()),
  }
}

// One subscription per desktop window, independently of sidebar mounts. AppKit can finish
// the Space transition after the last resize. Recheck once settled and ignore stale IPC.
export function trackMacFullscreen() {
  const win = getCurrentWindow()
  let generation = 0
  let timer: ReturnType<typeof setTimeout>
  const read = async () => {
    const current = ++generation
    const fullscreen = await win.isFullscreen().catch(() => false)
    if (generation !== current) return
    const root = document.documentElement
    root.toggleAttribute('data-mac-fullscreen', fullscreen)
    const bounds = fullscreen
      ? null
      : await invoke<[number, number] | null>('traffic_light_bounds').catch(() => null)
    if (generation !== current) return
    const [right, center] = bounds ?? [76, 22]
    root.style.setProperty('--mac-inset', `${right + 16}px`)
    root.style.setProperty('--mac-offset', `${center - 22}px`)
  }
  const update = () => {
    clearTimeout(timer)
    generation++
    timer = setTimeout(read, 120)
  }
  void read()
  timer = setTimeout(read, 500)
  void win.onResized(update)
  void win.onFocusChanged(update)
  void win.onScaleChanged(update)
}
