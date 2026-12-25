import { describe, expect, it } from 'vitest'
import { clampMenuRange, isContextClick } from './menu-selection'

describe('menu-selection helpers', () => {
  it('detects right-click on all platforms and Ctrl+click only on Apple', () => {
    expect(isContextClick({ button: 2, ctrlKey: false }, false)).toBe(true)
    expect(isContextClick({ button: 2, ctrlKey: false }, true)).toBe(true)
    expect(isContextClick({ button: 0, ctrlKey: true }, true)).toBe(true)
    expect(isContextClick({ button: 0, ctrlKey: true }, false)).toBe(false)
    expect(isContextClick({ button: 0, ctrlKey: false }, true)).toBe(false)
  })

  it('clamps ranges safely and returns null for empty ranges', () => {
    expect(clampMenuRange({ from: 2, to: 10 }, 20)).toEqual({ from: 2, to: 10 })
    expect(clampMenuRange({ from: -5, to: 40 }, 12)).toEqual({ from: 0, to: 12 })
    expect(clampMenuRange({ from: 5, to: 5 }, 12)).toBeNull()
    expect(clampMenuRange({ from: 10, to: 4 }, 12)).toBeNull()
  })
})
