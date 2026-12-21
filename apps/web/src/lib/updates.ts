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

/** kv key: '0' turns the automatic check off (on by default). */
export const AUTO_UPDATE = 'updates.auto'

const FIRST_CHECK = 15_000
const EVERY = 2 * 3600_000

let lastCheckedAt = 0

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
export async function checkForUpdate(updater: AppUpdater, quiet: boolean) {
  const phase = useUpdates.getState().phase
  if (phase.kind === 'checking' || phase.kind === 'installing') return
  lastCheckedAt = Date.now()
  set({ kind: 'checking' })
  try {
    const update = await updater.check()
    if (!update) {
      useUpdates.setState({ phase: { kind: 'latest' }, pending: null })
      return
    }
    useUpdates.setState({ phase: { kind: 'available', update }, pending: update })
    // Automatic checks use the bell and release dialog. Manual checks still get immediate feedback.
    if (quiet) return
    toast(i18n.t('updates.available', { version: update.version }), {
      id: TOAST_ID,
      duration: Number.POSITIVE_INFINITY,
      description: i18n.t('updates.availableBody'),
      action: { label: i18n.t('updates.install'), onClick: () => void installUpdate(update) },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.warn('update check failed', err)
    set(quiet ? { kind: 'idle' } : { kind: 'failed', message })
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

/** Desktop only: checks shortly after start and every couple of hours, plus on window return. */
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
    let startupMissed = false
    const run = (isStartup = false) => {
      if (useLlm.getState().localOnly) return
      if (document.hidden) {
        if (isStartup) startupMissed = true
        return
      }
      startupMissed = false
      void checkForUpdate(updater, true)
    }
    const first = setTimeout(() => run(true), FIRST_CHECK)
    const every = setInterval(() => run(false), EVERY)
    const onVisibility = () => {
      if (document.hidden || useLlm.getState().localOnly) return
      const stale = lastCheckedAt > 0 && Date.now() - lastCheckedAt >= EVERY
      if (startupMissed || stale) run(false)
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearTimeout(first)
      clearInterval(every)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [updater, enabled, localOnly])
}
