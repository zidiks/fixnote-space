import { currentLanguage, useTranslation } from '@fixnote/i18n'
import { ChartNoAxesColumn, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { chooseAnalytics, useAnalytics } from '../lib/analytics'
import { usePlatform } from '../lib/platform'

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
  if (!settings && (!available || choice !== 'unknown')) return null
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
  return (
    <section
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
        {t(settings ? 'usage.body' : 'usage.compact')} {details}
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
}
