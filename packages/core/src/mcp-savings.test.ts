import { beforeEach, describe, expect, it } from 'vitest'
import { prepareDatabase } from './db/migrate'
import {
  markMcpRecapShown,
  readMcpSavings,
  recordMcpSavings,
  setMcpRecapMuted,
} from './mcp-savings'
import type { SqlDriver } from './platform'
import { createMemoryDriver } from './testing/memory-driver'

let db: SqlDriver

beforeEach(async () => {
  db = await createMemoryDriver()
  await prepareDatabase(db)
})

describe('MCP token savings tracker', () => {
  it('stays hidden until meaningful savings accumulate, then triggers weekly recap at most once per 7 days', async () => {
    const t0 = Date.UTC(2026, 11, 6, 12, 0, 0)
    const empty = await readMcpSavings(db, t0)
    expect(empty.showInSettings).toBe(false)
    expect(empty.shouldAutoShowRecap).toBe(false)

    // Small usage below threshold stays hidden.
    await recordMcpSavings(db, { category: 'edit_note', savedChars: 2000 }, t0)
    await recordMcpSavings(db, { category: 'daily_append', savedChars: 2000 }, t0)
    const small = await readMcpSavings(db, t0)
    expect(small.showInSettings).toBe(false)
    expect(small.shouldAutoShowRecap).toBe(false)

    // Cross Settings threshold (>= 5K tokens & >= 3 events), still below weekly modal (15K).
    await recordMcpSavings(db, { category: 'selective_read', savedChars: 20_000 }, t0)
    const mid = await readMcpSavings(db, t0)
    expect(mid.showInSettings).toBe(true)
    expect(mid.shouldAutoShowRecap).toBe(false)

    // Cross weekly modal threshold (>= 15K tokens).
    await recordMcpSavings(db, { category: 'selective_read', savedChars: 42_000 }, t0)
    await recordMcpSavings(db, { category: 'ocr', savedChars: 3800 }, t0)
    const ready = await readMcpSavings(db, t0)
    expect(ready.showInSettings).toBe(true)
    expect(ready.shouldAutoShowRecap).toBe(true)
    expect(ready.week.breakdown.selectiveTokens).toBeGreaterThan(15_000)
    expect(ready.week.breakdown.ocrTokens).toBe(1000)

    // Once marked shown, cooldown suppresses auto-popup for 7 days.
    await markMcpRecapShown(db, t0)
    expect((await readMcpSavings(db, t0 + 3 * 86_400_000)).shouldAutoShowRecap).toBe(false)
    // After 7 days, if muted, still suppressed even if new weekly savings arrive.
    const nextWeek = t0 + 8 * 86_400_000
    await recordMcpSavings(db, { category: 'selective_read', savedChars: 60_000 }, nextWeek)
    await recordMcpSavings(db, { category: 'edit_note', savedChars: 2000 }, nextWeek)
    await recordMcpSavings(db, { category: 'daily_append', savedChars: 2000 }, nextWeek)
    expect((await readMcpSavings(db, nextWeek)).shouldAutoShowRecap).toBe(true)

    await setMcpRecapMuted(db, true)
    const muted = await readMcpSavings(db, nextWeek)
    expect(muted.recapMuted).toBe(true)
    expect(muted.shouldAutoShowRecap).toBe(false)
    expect(muted.showInSettings).toBe(true)
  })
})
