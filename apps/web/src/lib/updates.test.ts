import { describe, expect, it } from 'vitest'
import {
  ACTIVE_CHECK_MS,
  nextUpdateCheckDelay,
  PENDING_CHECK_MS,
  RETRY_BACKOFF_MS,
  shouldCheckOnWake,
  WAKE_MIN_GAP_MS,
} from './update-schedule'

describe('auto-update scheduling', () => {
  it('polls actively every 5 minutes when up to date, and slows to 60 minutes once an update is pending', () => {
    expect(nextUpdateCheckDelay({ hasPending: false, failures: 0 })).toBe(ACTIVE_CHECK_MS)
    expect(nextUpdateCheckDelay({ hasPending: true, failures: 0 })).toBe(PENDING_CHECK_MS)
  })

  it('uses progressive backoff after transient errors instead of freezing for hours', () => {
    expect(nextUpdateCheckDelay({ hasPending: false, failures: 1 })).toBe(RETRY_BACKOFF_MS[0])
    expect(nextUpdateCheckDelay({ hasPending: false, failures: 2 })).toBe(RETRY_BACKOFF_MS[1])
    expect(nextUpdateCheckDelay({ hasPending: false, failures: 3 })).toBe(RETRY_BACKOFF_MS[2])
    expect(nextUpdateCheckDelay({ hasPending: false, failures: 9 })).toBe(RETRY_BACKOFF_MS[2])
  })

  it('checks immediately on focus/wake once cooldown passes, but throttles rapid window switching', () => {
    const now = 1_000_000
    // Rapid alt-tabbing within cooldown skips.
    expect(
      shouldCheckOnWake({
        now,
        lastSuccessAt: now - 10_000,
        lastAttemptAt: now - 10_000,
        failures: 0,
        hasPending: false,
        startupMissed: false,
      }),
    ).toBe(false)

    // Returning after cooldown triggers immediately.
    expect(
      shouldCheckOnWake({
        now,
        lastSuccessAt: now - WAKE_MIN_GAP_MS,
        lastAttemptAt: now - WAKE_MIN_GAP_MS,
        failures: 0,
        hasPending: false,
        startupMissed: false,
      }),
    ).toBe(true)

    // Missed startup check runs immediately upon becoming visible.
    expect(
      shouldCheckOnWake({
        now,
        lastSuccessAt: now - 1_000,
        lastAttemptAt: now - 1_000,
        failures: 0,
        hasPending: false,
        startupMissed: true,
      }),
    ).toBe(true)

    // Already have a pending update: do not re-check on every focus.
    expect(
      shouldCheckOnWake({
        now,
        lastSuccessAt: now - 10 * 60_000,
        lastAttemptAt: now - 10 * 60_000,
        failures: 0,
        hasPending: true,
        startupMissed: false,
      }),
    ).toBe(false)
  })
})
