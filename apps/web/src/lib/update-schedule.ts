/** Initial startup check: short delay so first paint and local DB open stay instant. */
export const FIRST_CHECK_MS = 2_000
/** Active foreground poll when no update is pending yet (~1.5 KB manifest off the UI thread). */
export const ACTIVE_CHECK_MS = 5 * 60_000
/** Once an update is already pending in the title bar, check much less often (only for hotfixes). */
export const PENDING_CHECK_MS = 60 * 60_000
/** Minimum gap between focus/visibility-triggered checks so rapid alt-tabbing never spams. */
export const WAKE_MIN_GAP_MS = 60_000
/** Delay after network reconnect before re-checking so DNS/TLS settles. */
export const ONLINE_SETTLE_MS = 1_500
/** Exponential backoff on transient failures (never freezes updates for hours after a startup miss). */
export const RETRY_BACKOFF_MS = [30_000, 120_000, 300_000] as const

/** Computes the next automatic check delay based on whether an update is pending or checks failed. */
export function nextUpdateCheckDelay(opts: { hasPending: boolean; failures: number }): number {
  if (opts.failures > 0) {
    const idx = Math.min(opts.failures - 1, RETRY_BACKOFF_MS.length - 1)
    return RETRY_BACKOFF_MS[idx] ?? ACTIVE_CHECK_MS
  }
  return opts.hasPending ? PENDING_CHECK_MS : ACTIVE_CHECK_MS
}

/** True when a focus/visibility wake should trigger an immediate background check. */
export function shouldCheckOnWake(opts: {
  now: number
  lastSuccessAt: number
  lastAttemptAt: number
  failures: number
  hasPending: boolean
  startupMissed: boolean
}): boolean {
  if (opts.startupMissed) return true
  if (opts.failures > 0) {
    return opts.now - opts.lastAttemptAt >= (RETRY_BACKOFF_MS[0] ?? 30_000)
  }
  const minGap = opts.hasPending ? PENDING_CHECK_MS : WAKE_MIN_GAP_MS
  return opts.lastSuccessAt === 0 || opts.now - opts.lastSuccessAt >= minGap
}
