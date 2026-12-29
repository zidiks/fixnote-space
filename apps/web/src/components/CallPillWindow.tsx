import { useTranslation } from '@fixnote/i18n'
import { type CallPillSnapshot, callPillBridge } from '@fixnote/platform-tauri'
import { Maximize2, PhoneCall, Square, X } from 'lucide-react'
import { useEffect, useState } from 'react'

function formatElapsed(ms: number) {
  const s = Math.floor(ms / 1000)
  const clock = `${Math.floor((s % 3600) / 60)}:${String(s % 60).padStart(2, '0')}`
  return s >= 3600 ? `${Math.floor(s / 3600)}:${clock.padStart(5, '0')}` : clock
}

/**
 * Compact floating always-on-top widget rendered in its own lightweight Tauri window (`call-pill`)
 * when Fixnote is hidden or minimized while a meeting recording is in progress.
 */
export function CallPillWindow() {
  const { t } = useTranslation()
  const [snap, setSnap] = useState<CallPillSnapshot>({
    active: true,
    startedAt: Date.now(),
    status: 'recording',
    left: 0,
    theme: 'system',
  })
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    // Transparent window background so only the rounded pill and its soft shadow are visible.
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
    document.body.style.overflow = 'hidden'
    const root = document.getElementById('root')
    if (root) root.style.background = 'transparent'
  }, [])

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = snap.theme === 'dark' || (snap.theme === 'system' && mq.matches)
      document.documentElement.classList.toggle('dark', dark)
    }
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [snap.theme])

  useEffect(() => {
    let alive = true
    void callPillBridge
      .getState()
      .then((initial) => {
        if (alive && initial) setSnap(initial)
      })
      .catch(() => undefined)
    let unlisten: (() => void) | undefined
    void callPillBridge
      .onState((next) => {
        if (alive) setSnap(next)
      })
      .then((fn) => {
        unlisten = fn
      })
    return () => {
      alive = false
      unlisten?.()
    }
  }, [])

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [])

  const isRecording = snap.status === 'recording'
  const statusLabel = isRecording
    ? t('call.recording')
    : snap.status === 'transcribing' && (snap.left ?? 0) > 0
      ? t('call.transcribing', { count: snap.left ?? 0 })
      : t('call.summarizing')

  return (
    <div className="flex h-screen w-screen items-start justify-center bg-transparent px-6 pt-4 pb-8 select-none">
      <div
        data-tauri-drag-region
        className="flex h-11 w-full items-center gap-2 rounded-full border border-border/90 bg-popover px-2 text-popover-foreground shadow-[0_6px_16px_-2px_rgb(0_0_0/0.16),0_2px_6px_rgb(0_0_0/0.08)] dark:border-white/12 dark:shadow-[0_8px_18px_-2px_rgb(0_0_0/0.5),0_2px_6px_rgb(0_0_0/0.3)]"
      >
        <span
          data-tauri-drag-region
          className="flex min-w-0 shrink items-center gap-1.5 rounded-full bg-brand px-2.5 py-1 text-xs font-medium text-brand-foreground"
        >
          <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-brand-foreground" />
          <PhoneCall className="size-3 shrink-0" />
          <span className="truncate">{statusLabel}</span>
        </span>

        <span
          data-tauri-drag-region
          className="min-w-0 flex-1 text-xs font-medium text-muted-foreground tabular-nums"
        >
          {isRecording ? formatElapsed(Math.max(0, now - snap.startedAt)) : ''}
        </span>

        <button
          type="button"
          onClick={() => void callPillBridge.open()}
          title={t('tray.open')}
          aria-label={t('tray.open')}
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Maximize2 className="size-3.5" />
        </button>

        {isRecording ? (
          <button
            type="button"
            onClick={() => void callPillBridge.stop()}
            title={t('call.stop')}
            aria-label={t('call.stop')}
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand transition-colors hover:bg-brand hover:text-brand-foreground"
          >
            <Square className="size-3 fill-current" />
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => void callPillBridge.dismiss()}
          title={t('call.hideWidget')}
          aria-label={t('call.hideWidget')}
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  )
}
