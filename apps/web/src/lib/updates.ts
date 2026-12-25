import type { AppUpdater, AvailableUpdate } from '@fixnote/core'
import { i18n } from '@fixnote/i18n'
import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { create } from 'zustand'
import { useLlm } from './assistant/llm'
import { useDb } from './db'
import { kvStore } from './kv'
import { usePlatform } from './platform'
import {
  FIRST_CHECK_MS,
  nextUpdateCheckDelay,
  ONLINE_SETTLE_MS,
  shouldCheckOnWake,
} from './update-schedule'

/** kv key: '0' turns the automatic check off (on by default). */
export const AUTO_UPDATE = 'updates.auto'

let lastSuccessAt = 0
let lastAttemptAt = 0
let consecutiveFailures = 0

type Phase =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'latest' }
  | { kind: 'available'; update: AvailableUpdate }
  | { kind: 'installing'; version: string; progress: number | null }
  | { kind: 'failed'; message: string }

// Keep the last confirmed update in the bell across background checks and transient errors.
export const useUpdates = create<{ phase: Phase; pending: AvailableUpdate | null }>(() => ({
  phase: { kind: 'idle' },
  pending: null,
}))
const set = (phase: Phase) => useUpdates.setState({ phase })

const TOAST_ID = 'app-update'

/** Looks for a newer version; `quiet` keeps "you're up to date" and errors out of sight. */
export async function checkForUpdate(updater: AppUpdater, quiet: boolean): Promise<boolean> {
  const phase = useUpdates.getState().phase
  if (phase.kind === 'checking' || phase.kind === 'installing') return false
  lastAttemptAt = Date.now()
  set({ kind: 'checking' })
  try {
    const update = await updater.check()
    lastSuccessAt = Date.now()
    consecutiveFailures = 0
    if (!update) {
      useUpdates.setState({ phase: { kind: 'latest' }, pending: null })
      return true
    }
    useUpdates.setState({ phase: { kind: 'available', update }, pending: update })
    // Automatic checks use the titlebar pill, bell and release dialog. Manual checks also toast.
    if (quiet) return true
    toast(i18n.t('updates.available', { version: update.version }), {
      id: TOAST_ID,
      duration: Number.POSITIVE_INFINITY,
      description: i18n.t('updates.availableBody'),
      action: { label: i18n.t('updates.install'), onClick: () => void installUpdate(update) },
    })
    return true
  } catch (err) {
    consecutiveFailures++
    const message = err instanceof Error ? err.message : String(err)
    console.warn('update check failed', err)
    set(quiet ? { kind: 'idle' } : { kind: 'failed', message })
    return false
  }
}

/** Downloads and installs; the app restarts into the new version when it is done. */
export async function installUpdate(update: AvailableUpdate) {
  if (useUpdates.getState().phase.kind === 'installing') return
  set({ kind: 'installing', version: update.version, progress: null })
  const progress = (p: number | null) =>
    toast.loading(
      p === null
        ? i18n.t('updates.downloading', { version: update.version })
        : i18n.t('updates.downloadingPct', {
            version: update.version,
            pct: Math.round(p * 100),
          }),
      { id: TOAST_ID, duration: Number.POSITIVE_INFINITY },
    )
  progress(null)
  try {
    await update.install((p) => {
      set({ kind: 'installing', version: update.version, progress: p })
      progress(p)
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    set({ kind: 'failed', message })
    toast.error(i18n.t('updates.failed', { message }), { id: TOAST_ID, duration: 10_000 })
  }
}

/**
 * Desktop only: fast, low-overhead update detection.
 * - Checks 2 s after launch so newly shipped versions appear right away.
 * - Checks on window focus, visibility return (throttled to 1/min), and network reconnect.
 * - Polls every 5 min only while visible & online (0 requests while hidden/tray/offline), and
 *   backs off to 60 min once an update is already detected.
 */
export function useAutoUpdateCheck() {
  const updater = usePlatform().updater
  const { driver } = useDb()
  const localOnly = useLlm((s) => s.localOnly)
  const enabled =
    useQuery({
      queryKey: ['kv', AUTO_UPDATE],
      queryFn: async () => (await kvStore(driver).get(AUTO_UPDATE)) !== '0',
      enabled: Boolean(updater) && !localOnly,
    }).data ?? false
  useEffect(() => {
    if (!updater || !enabled || localOnly) return
    let disposed = false
    let startupMissed = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const schedule = (ms: number, isStartup = false) => {
      clearTimeout(timer)
      timer = undefined
      if (disposed) return
      timer = setTimeout(() => {
        timer = undefined
        void run(isStartup)
      }, ms)
    }

    const run = async (isStartup: boolean) => {
      if (disposed || useLlm.getState().localOnly) return
      if (document.hidden || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        if (isStartup) startupMissed = true
        // Stay completely quiet while hidden or offline; wake/online events resume immediately.
        return
      }
      startupMissed = false
      await checkForUpdate(updater, true)
      if (disposed) return
      schedule(
        nextUpdateCheckDelay({
          hasPending: Boolean(useUpdates.getState().pending),
          failures: consecutiveFailures,
        }),
      )
    }

    const onWake = () => {
      if (disposed || document.hidden || useLlm.getState().localOnly) return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      const shouldRun = shouldCheckOnWake({
        now: Date.now(),
        lastSuccessAt,
        lastAttemptAt,
        failures: consecutiveFailures,
        hasPending: Boolean(useUpdates.getState().pending),
        startupMissed,
      })
      if (shouldRun) {
        clearTimeout(timer)
        timer = undefined
        void run(false)
      } else if (!timer) {
        schedule(
          nextUpdateCheckDelay({
            hasPending: Boolean(useUpdates.getState().pending),
            failures: consecutiveFailures,
          }),
        )
      }
    }

    const onOnline = () => {
      if (disposed || document.hidden || useLlm.getState().localOnly) return
      consecutiveFailures = 0
      schedule(ONLINE_SETTLE_MS)
    }

    schedule(FIRST_CHECK_MS, true)
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('focus', onWake)
    window.addEventListener('online', onOnline)
    return () => {
      disposed = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('focus', onWake)
      window.removeEventListener('online', onOnline)
    }
  }, [updater, enabled, localOnly])
}
