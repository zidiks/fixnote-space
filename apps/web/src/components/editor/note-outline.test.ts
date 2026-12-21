import { describe, expect, it } from 'vitest'
import { buildRailDashes, computeVisibleHeadingRange, type OutlineHeading } from './NoteOutline'

const mkHeadings = (n: number): OutlineHeading[] =>
  Array.from({ length: n }, (_, i) => ({
    pos: i * 100,
    level: i === 0 ? 1 : i % 3 === 0 ? 2 : 3,
    text: `Heading ${i + 1}`,
  }))

describe('NoteOutline visible viewport tracking', () => {
  it('highlights all headings currently intersecting the viewport', () => {
    const rects = [
      { top: -200, bottom: -170 },
      { top: 40, bottom: 72 },
      { top: 210, bottom: 240 },
      { top: 450, bottom: 480 },
      { top: 760, bottom: 790 },
    ]
    expect(computeVisibleHeadingRange(rects, 0, 600)).toEqual([1, 3])
  })

  it('falls back to the current section heading above the fold when no heading is on screen', () => {
    const rects = [
      { top: -900, bottom: -870 },
      { top: -320, bottom: -290 },
      { top: 820, bottom: 850 },
    ]
    expect(computeVisibleHeadingRange(rects, 0, 600)).toEqual([1, 1])
  })

  it('marks every tick in the visible range active on 1:1 rails and downsampled rails', () => {
    const small = buildRailDashes(mkHeadings(6), [1, 3], 1, 32)
    expect(small.map((d) => d.active)).toEqual([false, true, true, true, false, false])

    const large = buildRailDashes(mkHeadings(60), [15, 29], 1, 10)
    expect(large).toHaveLength(10)
    // Slots covering indices 15..29: slot 2 (12..17), slot 3 (18..23), slot 4 (24..29).
    expect(large.map((d) => d.active)).toEqual([
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
    ])
  })
})
