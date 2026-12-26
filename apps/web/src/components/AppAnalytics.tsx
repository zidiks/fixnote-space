import { useEffect, useRef, useState } from 'react'
import { useUi } from '../app/store'
import { useAccount } from '../lib/account/account'
import {
  configureAnalytics,
  listenForAnalyticsChanges,
  setAnalyticsAccount,
  track,
  useAnalytics,
  useAnalyticsEnabled,
} from '../lib/analytics'
import { useLlm } from '../lib/assistant/llm'
import { useGift } from '../lib/gifts'
import { usePlatform } from '../lib/platform'
import { supabase } from '../lib/supabase'
import { AnalyticsChoice } from './AnalyticsChoice'

/** One shared control for the web app and the Tauri shell. No capture of DOM, URLs or error text. */
export function AppAnalytics() {
  const { kind } = usePlatform()
  const enabled = useAnalyticsEnabled()
  const offered = useAnalytics((s) => s.available && s.choice === 'unknown')
  const gifting = useGift((s) => !!s.active)
  const settled = useUi(
    (s) => s.layout !== null && !s.settings && !s.spotlightOpen && !s.drawerOpen,
  )
  const [shown, setShown] = useState(false)
  const [seenGift, setSeenGift] = useState(gifting)
  const screen = useUi((s) => s.route.kind)
  const section = useUi((s) => s.settings)
  const previous = useRef<string | null>(null)

  useEffect(() => {
    const update = () => {
      const mode = useLlm.getState()
      configureAnalytics(kind, mode.loaded && !mode.localOnly)
    }
    update()
    const off = useLlm.subscribe((s, prev) => {
      if (s.loaded !== prev.loaded || s.localOnly !== prev.localOnly) update()
    })
    const unlisten = listenForAnalyticsChanges()
    const client = supabase
    const updateAccount = (ready: boolean) =>
      setAnalyticsAccount(
        ready && client
          ? async (signal) => {
              const { data, error } = await client.rpc('app_metrics_link').abortSignal(signal)
              return error ? null : data
            }
          : null,
      )
    updateAccount(useAccount.getState().phase === 'ready')
    const offAccount = useAccount.subscribe((s, prev) => {
      if (s.phase !== prev.phase) updateAccount(s.phase === 'ready')
    })
    return () => {
      offAccount()
      off()
      unlisten()
    }
  }, [kind])

  useEffect(() => {
    // Measure the rendered surface, not transient store changes while reopening a gift.
    const current = enabled ? (section ?? (gifting ? null : screen)) : null
    if (previous.current === current) return
    previous.current = current
    if (!current) return
    if (section) track('settings_viewed', { section })
    else track('screen_viewed', { screen })
  }, [enabled, gifting, screen, section])

  useEffect(() => {
    if (!enabled) return
    const off = useUi.subscribe((s, prev) => {
      if (s.layout && s.layout !== prev.layout) track('layout_chosen', { layout: s.layout })
      if (s.chatOpen && !prev.chatOpen) track('assistant_opened')
    })
    let lastError = -Infinity
    const failure = () => {
      const now = Date.now()
      if (now - lastError < 30000) return
      lastError = now
      track('unexpected_error', { screen: useUi.getState().route.kind })
    }
    window.addEventListener('error', failure)
    window.addEventListener('unhandledrejection', failure)
    return () => {
      off()
      window.removeEventListener('error', failure)
      window.removeEventListener('unhandledrejection', failure)
    }
  }, [enabled])

  // Never compete with onboarding or prompt a gift visitor twice in the same visit.
  useEffect(() => {
    if (gifting) setSeenGift(true)
    if (!offered || !settled || gifting || seenGift) return
    const timer = setTimeout(() => setShown(true), 15000)
    return () => clearTimeout(timer)
  }, [offered, settled, gifting, seenGift])
  if (!shown || !offered || !settled || seenGift || gifting) return null
  return (
    <aside className="absolute bottom-[calc(1rem+env(safe-area-inset-bottom))] left-1/2 z-20 max-h-[90%] w-[min(22rem,calc(100%-2rem))] -translate-x-1/2 overflow-y-auto rounded-xl shadow-float">
      <AnalyticsChoice />
    </aside>
  )
}
