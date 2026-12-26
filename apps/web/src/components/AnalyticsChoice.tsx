import { currentLanguage, useTranslation } from '@fixnote/i18n'
import { ChartNoAxesColumn, ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import {
  chooseAnalytics,
  markAnalyticsPromptShown,
  useAnalytics,
  wasAnalyticsPromptShown,
} from '../lib/analytics'
import { usePlatform } from '../lib/platform'

// A gift may have no question, or the card may be below the fold on a small screen.
function observePrompt(card: HTMLElement | null) {
  if (!card) return
  let visible = false
  const record = () => {
    if (!visible || document.hidden) return
    markAnalyticsPromptShown()
    stop()
  }
  const observer = new IntersectionObserver(
    ([entry]) => {
      visible = (entry?.intersectionRatio ?? 0) >= 0.5
      record()
    },
    { threshold: 0.5 },
  )
  function stop() {
    observer.disconnect()
    document.removeEventListener('visibilitychange', record)
  }
  observer.observe(card)
  document.addEventListener('visibilitychange', record)
  return stop
}

function choiceStyle(primary: boolean) {
  const tone = primary
    ? 'border-black bg-black text-white hover:bg-neutral-800 dark:border-white dark:bg-white dark:text-black dark:hover:bg-neutral-200'
    : 'border-border bg-background text-popover-foreground hover:bg-muted dark:border-neutral-600 dark:hover:bg-neutral-800'
  return `min-h-9 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground ${tone}`
}

/** One preference per app/browser. Neither choice changes authentication, billing or gift eligibility. */
export function AnalyticsChoice({
  gift = false,
  settings = false,
}: {
  gift?: boolean
  settings?: boolean
}) {
  const { t } = useTranslation()
  const platform = usePlatform()
  const { available, choice, enabled } = useAnalytics()
  // Keep the current card interactive after marking it shown. Only skip future prompts.
  const [alreadyShown] = useState(() => !settings && wasAnalyticsPromptShown())
  if (!settings && (alreadyShown || !available || choice !== 'unknown')) return null
  const lang = currentLanguage()
  function decide(value: 'allow' | 'decline') {
    if (!chooseAnalytics(value)) toast(t('usage.storageError'))
  }
  const prefix = lang === 'en' ? '' : `/${lang}`
  const url = `https://fixnote.space${prefix}/privacy/#app-analytics`
  const details = (
    <a
      className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
      href={url}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => {
        if (platform.kind === 'desktop') {
          e.preventDefault()
          void platform.openExternal(url)
        }
      }}
    >
      {t('usage.details')}
      <ExternalLink className="size-3" aria-hidden="true" />
    </a>
  )
  const buttons = (
    <div className="mt-3 grid grid-cols-2 gap-2">
      {(['decline', 'allow'] as const).map((value) => (
        <button
          key={value}
          type="button"
          data-analytics-choice={value}
          onClick={() => decide(value)}
          className={choiceStyle(value === 'allow')}
        >
          {t(value === 'allow' ? 'usage.allow' : 'usage.decline')}
        </button>
      ))}
    </div>
  )
  const card = (
    <section
      ref={settings ? undefined : observePrompt}
      aria-label={t('usage.title')}
      className={
        settings
          ? 'max-w-md'
          : `${gift ? 'gift-analytics shadow-float ' : ''}rounded-xl border bg-popover p-4 text-popover-foreground`
      }
    >
      <div className="flex items-center gap-2">
        {!settings && (
          <ChartNoAxesColumn className="size-4 text-muted-foreground" aria-hidden="true" />
        )}
        <h3 className="font-medium">{t(settings ? 'usage.title' : 'usage.ask')}</h3>
      </div>
      <p className="mt-1.5 text-sm text-muted-foreground">
        {t('usage.compact')} {details}
      </p>
      {settings && (!available || choice !== 'unknown') ? (
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-sm">
            {t(!available ? 'usage.paused' : enabled ? 'usage.on' : 'usage.off')}
          </span>
          {(available || choice === 'allow') && (
            <button
              type="button"
              className={choiceStyle(true)}
              data-analytics-choice={choice === 'allow' ? 'decline' : 'allow'}
              onClick={() => decide(choice === 'allow' ? 'decline' : 'allow')}
            >
              {t(choice === 'allow' ? 'usage.stop' : 'usage.allow')}
            </button>
          )}
        </div>
      ) : (
        buttons
      )}
    </section>
  )
  if (settings || gift) return card
  return (
    <aside className="absolute bottom-[calc(1rem+env(safe-area-inset-bottom))] left-1/2 z-20 max-h-[90%] w-[min(22rem,calc(100%-2rem))] -translate-x-1/2 overflow-y-auto rounded-xl shadow-float">
      {card}
    </aside>
  )
}
