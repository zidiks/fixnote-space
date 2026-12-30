import { useEffect, useRef, useState } from 'react'
import { useUi } from '../app/store'
import { useAccount } from '../lib/account/account'
import {
  captureError,
  configureAnalytics,
  listenForAnalyticsChanges,
  setAnalyticsAccount,
  setAnalyticsMeta,
  track,
  useAnalytics,
  useAnalyticsEnabled,
  wasAnalyticsPromptShown,
} from '../lib/analytics'
import { useLlm } from '../lib/assistant/llm'
import { useGift } from '../lib/gifts'
import { usePlan } from '../lib/plan'
import { usePlatform } from '../lib/platform'
import { supabase } from '../lib/supabase'
import { AnalyticsChoice } from './AnalyticsChoice'

/** One shared control for the web app and the Tauri shell. No capture of DOM, URLs or error text. */
export function AppAnalytics() {
  const { kind } = usePlatform()
  const enabled = useAnalyticsEnabled()
  const offered = useAnalytics((s) => s.available && s.choice === 'unknown')
  const gifting = useGift((s) => !!s.active)
  const hasLayout = useUi((s) => s.layout !== null)
  const settled = useUi((s) => !s.settings && !s.spotlightOpen && !s.drawerOpen)
  const [delay] = useState(() => (useUi.getState().layout === null ? 15000 : 1500))
  const [ready, setReady] = useState(false)
  const screen = useUi((s) => s.route.kind)
  const section = useUi((s) => s.settings)
  const theme = useUi((s) => s.theme)
  const layout = useUi((s) => s.layout)
  const planInfo = usePlan((s) => s.info)
  const previous = useRef<string | null>(null)

  useEffect(() => {
    const plan = !planInfo
      ? 'signed_out'
      : planInfo.status === 'trialing'
        ? 'trial'
        : planInfo.plan === 'pro'
          ? 'pro'
          : 'free'
    setAnalyticsMeta({
      plan,
      theme,
      ...(layout ? { layout } : {}),
    })
  }, [planInfo, theme, layout])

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
    const recordUnexpected = () => {
      const now = Date.now()
      if (now - lastError < 30000) return
      lastError = now
      track('unexpected_error', { screen: useUi.getState().route.kind })
    }
    const onError = (event: ErrorEvent) => {
      recordUnexpected()
      captureError('unhandled', event.error ?? event.message ?? 'Script error', {
        handled: false,
        screen: useUi.getState().route.kind,
      })
    }
    const onRejection = (event: PromiseRejectionEvent) => {
      recordUnexpected()
      captureError('rejection', event.reason ?? 'Unhandled rejection', {
        handled: false,
        screen: useUi.getState().route.kind,
      })
    }
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      off()
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [enabled])

  // Give newcomers time after onboarding. A restored workspace can ask on startup.
  // Briefly opening search or settings shouldn't restart the delay.
  useEffect(() => {
    if (!offered || !hasLayout || gifting || ready || wasAnalyticsPromptShown()) return
    const offer = () => {
      if (
        document.hidden ||
        useAccount.getState().phase === 'loading' ||
        document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')
      ) {
        timer = setTimeout(offer, 500)
        return
      }
      setReady(true)
    }
    let timer = setTimeout(offer, delay)
    return () => clearTimeout(timer)
  }, [offered, hasLayout, gifting, ready, delay])
  return ready && offered && settled && !gifting ? <AnalyticsChoice /> : null
}
