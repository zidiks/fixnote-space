import { useTranslation } from '@fixnote/i18n'
import { Button, cn, Dialog, DialogContent, DialogTitle } from '@fixnote/ui'
import {
  Blocks,
  Cable,
  Cpu,
  Database,
  Gem,
  Keyboard,
  Mic,
  Search,
  Settings2,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { type SettingsSection, useUi } from '../../app/store'
import { useBackLayer } from '../../lib/nav-history'
import { SLIDING_INDICATOR, SlidingIndicator } from '../SlidingIndicator'
import { AccountSection } from './AccountSection'
import { AdvancedSection } from './AdvancedSection'
import { AiSection } from './AiSection'
import { DataSection } from './DataSection'
import { GeneralSection, VoiceSection } from './GeneralSection'
import { IntegrationsSection } from './IntegrationsSection'
import { McpSection } from './McpSection'
import { PlanSection } from './PlanSection'
import { ShortcutsSection } from './ShortcutsSection'

const SECTIONS: {
  id: SettingsSection
  icon: typeof Settings2
  group?: 'personal' | 'workspace' | 'tools'
  terms?: string
}[] = [
  { id: 'account', icon: UserRound, group: 'personal' },
  { id: 'plan', icon: Gem, terms: 'pro' },
  { id: 'general', icon: Settings2, group: 'workspace' },
  { id: 'voice', icon: Mic },
  { id: 'shortcuts', icon: Keyboard },
  { id: 'data', icon: Database },
  { id: 'ai', icon: Sparkles, group: 'tools', terms: 'Ollama OpenAI Gemini' },
  { id: 'mcp', icon: Cable, terms: 'ChatGPT Claude Codex Cursor Relay' },
  { id: 'integrations', icon: Blocks, terms: 'Telegram Discord' },
  { id: 'advanced', icon: Cpu },
]

export function SettingsDialog() {
  const { t } = useTranslation()
  const [query, search] = useState('')
  const results = SECTIONS.filter(({ id, terms }) =>
    [t(`settings.${id}`), terms, t(`settings.find.${id}`)]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  const navRef = useRef<HTMLElement>(null)
  const section = useUi((s) => s.settings)
  const open = useUi((s) => s.openSettings)
  useEffect(() => {
    if (section === null) search('')
  }, [section])
  useBackLayer(section !== null, () => open(null))

  return (
    <Dialog open={section !== null} onOpenChange={(o) => !o && open(null)}>
      <DialogContent
        data-back-layer
        aria-describedby={undefined}
        className={cn(
          'top-1/2 left-1/2 flex h-[min(760px,88dvh)] max-h-[88dvh] w-[min(1080px,calc(100vw-3rem))] max-w-none -translate-x-1/2 -translate-y-1/2 overflow-hidden p-0',
          // On phones, a native section picker keeps the close button clear.
          'max-sm:inset-0 max-sm:top-0 max-sm:left-0 max-sm:h-full max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:flex-col max-sm:rounded-none max-sm:border-0 max-sm:pt-[env(safe-area-inset-top)] max-sm:pb-[env(safe-area-inset-bottom)]',
        )}
      >
        <DialogTitle className="sr-only">{t('settings.title')}</DialogTitle>
        <div className="shrink-0 border-b bg-sidebar py-2 pr-14 pl-4 sm:hidden">
          <select
            aria-label={t('settings.title')}
            className="h-10 w-full bg-transparent text-sm font-medium"
            value={section ?? 'general'}
            onChange={(e) => open(e.target.value as SettingsSection)}
          >
            {SECTIONS.map(({ id }) => (
              <option key={id} value={id}>
                {t(`settings.${id}`)}
              </option>
            ))}
          </select>
        </div>
        <nav
          ref={navRef}
          className="relative flex w-48 shrink-0 flex-col gap-0.5 border-r bg-sidebar p-2.5 max-sm:hidden sm:w-52 md:w-60 sm:overflow-y-auto"
        >
          <div className="px-2.5 pt-1.5 pb-3 text-sm font-semibold">{t('settings.title')}</div>
          <label className="mx-1 mb-2 flex items-center gap-2 rounded-md border bg-background px-2 focus-within:ring-2 focus-within:ring-ring/40 max-sm:hidden">
            <Search className="size-4 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => search(e.target.value)}
              aria-label={t('settings.search')}
              placeholder={t('settings.search')}
              className="h-8 min-w-0 flex-1 text-sm outline-none"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && results[0]) {
                  open(results[0].id)
                  search('')
                }
              }}
            />
          </label>
          {!results.length && (
            <p className="px-3 py-2 text-sm text-muted-foreground">{t('layout.noResults')}</p>
          )}
          {!query && (
            <SlidingIndicator
              container={navRef}
              activeKey={section}
              className="rounded-md bg-sidebar-accent"
            />
          )}
          {results.map(({ id, icon: Icon, group }) => (
            <div key={id} className="contents">
              {group && !query && (
                <span className="px-2.5 pt-4 pb-1 text-xs font-medium text-muted-foreground max-sm:hidden">
                  {t(`settings.${group}`)}
                </span>
              )}
              <button
                type="button"
                onClick={(e) => {
                  search('')
                  open(id)
                  e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                }}
                aria-current={section === id ? 'page' : undefined}
                data-active={section === id ? 'true' : undefined}
                className={cn(
                  'relative z-[1] flex min-h-8 items-center gap-2.5 rounded-md px-2.5 py-1 text-left text-[13.5px] leading-tight text-sidebar-foreground transition-[background-color,color,transform] duration-150 ease-[var(--ease-apple)] hover:bg-sidebar-accent/70 active:scale-[0.988] motion-reduce:transition-none motion-reduce:active:scale-100 max-sm:min-h-9 max-sm:shrink-0 max-sm:whitespace-nowrap',
                  section === id && 'font-medium text-foreground',
                  section === id && !SLIDING_INDICATOR && 'bg-sidebar-accent',
                )}
              >
                <Icon className="size-4 shrink-0 opacity-70" />
                {t(`settings.${id}`)}
              </button>
            </div>
          ))}
        </nav>
        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          <Button
            variant="ghost"
            size="icon-xs"
            className="absolute top-3.5 right-3.5 z-10 max-sm:fixed max-sm:top-[calc(env(safe-area-inset-top)+0.625rem)] max-sm:right-2 max-sm:size-9 max-sm:bg-sidebar"
            onClick={() => open(null)}
            aria-label={t('window.close')}
          >
            <X />
          </Button>
          <div
            key={section}
            className="fx-view-enter min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-8 sm:py-7 lg:px-10"
          >
            <h2 className="mb-6 pr-8 text-2xl tracking-tight font-semibold max-sm:sr-only">
              {section ? t(`settings.${section}`) : ''}
            </h2>
            {section === 'mcp' ? <McpSection /> : null}
            {section === 'voice' ? <VoiceSection /> : null}
            {section === 'general' ? <GeneralSection /> : null}
            {section === 'account' ? <AccountSection /> : null}
            {section === 'plan' ? <PlanSection /> : null}
            {section === 'integrations' ? <IntegrationsSection /> : null}
            {section === 'ai' ? <AiSection /> : null}
            {section === 'data' ? <DataSection /> : null}
            {section === 'shortcuts' ? <ShortcutsSection /> : null}
            {section === 'advanced' ? <AdvancedSection /> : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
