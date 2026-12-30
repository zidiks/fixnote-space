import { describe, expect, it } from 'vitest'
import { shouldSyncResizeWidth } from './resize'

describe('window resize docking threshold guard', () => {
  const base = {
    narrow: false,
    width: 1400,
    layout: 'notes' as const,
    listWidth: 320,
    chatOpen: false,
  }

  it('skips store updates when resizing inside the same docking zone', () => {
    expect(shouldSyncResizeWidth(base, 1390)).toBe(false)
    expect(shouldSyncResizeWidth(base, 1320)).toBe(false)
    expect(shouldSyncResizeWidth(base, 1600)).toBe(false)
  })

  it('triggers an immediate store update when crossing a docking breakpoint', () => {
    // Crossing below listWidth (320) + EDITOR_MIN (460) + CHAT_WIDTH (390) = 1170 flips chatOverlay.
    expect(shouldSyncResizeWidth(base, 1100)).toBe(true)
    // Crossing below listWidth (320) + EDITOR_MIN (460) + SIDEBAR_WIDTH (256) = 1036 flips sidebarDrawer.
    expect(shouldSyncResizeWidth({ ...base, width: 1100 }, 980)).toBe(true)
  })

  it('never fires mid-drag in assistant layout or narrow mode', () => {
    expect(shouldSyncResizeWidth({ ...base, layout: 'assistant' }, 900)).toBe(false)
    expect(shouldSyncResizeWidth({ ...base, narrow: true }, 500)).toBe(false)
  })
})
