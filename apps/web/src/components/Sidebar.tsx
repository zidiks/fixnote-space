import { useTranslation } from '@fixnote/i18n'
import { appInfo } from '@fixnote/platform-tauri'
import { Button, cn, Kbd, Logo, Tooltip, TooltipContent, TooltipTrigger } from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CloudAlert, CloudOff, HardDrive, LayoutDashboard, RefreshCw } from 'lucide-react'
import { useRef } from 'react'
import { useUi } from '../app/store'
import { useAccount } from '../lib/account/account'
import { useLlm } from '../lib/assistant/llm'
import { useTidy } from '../lib/assistant/tidy'
import { useRepo } from '../lib/db'
import { listFilter, useLayout, useListRoute } from '../lib/layout'
import { usePlatform } from '../lib/platform'
import {
  prefetchNoteList,
  useCounts,
  useOpenDaily,
  usePendingSkillProposalCount,
  usePrefetchIntent,
} from '../lib/queries'
import { useScrollFadeTop } from '../lib/scroll'
import { useShortcutLabel } from '../lib/shortcuts'
import { startOfDay } from '../lib/time'
import { ProCard } from './ProCard'
import { SidebarFolders } from './SidebarFolders'
import {
  CalendarDays,
  CloudCheck,
  House,
  Link2,
  PanelLeftClose,
  Search,
  Settings,
  SkillIcon,
  SquarePen,
  WandSparkles,
} from './SidebarIcons'
import { SLIDING_INDICATOR, SlidingIndicator } from './SlidingIndicator'

function NavItem({
  icon: Icon,
  label,
  active,
  count,
  onClick,
  onWarm,
}: {
  icon: React.ComponentType<{ className: string }>
  label: string
  active?: boolean
  count?: number
  onClick: () => void
  onWarm?: () => void
}) {
  const prefetch = usePrefetchIntent(onWarm)
  return (
    <button
      type="button"
      onClick={onClick}
      {...prefetch}
      aria-current={active ? 'page' : undefined}
      data-active={active ? 'true' : undefined}
      className={cn(
        'relative z-[1] flex h-9.5 w-full items-center gap-2.5 rounded-sm px-2.5 text-[13px] leading-5 text-sidebar-foreground transition-[background-color,color,transform] duration-75 ease-[var(--ease-apple)] hover:bg-sidebar-accent/70 active:scale-[0.988] motion-reduce:transition-none motion-reduce:active:scale-100',
        active && 'font-medium text-foreground',
        active && (SLIDING_INDICATOR ? 'hover:bg-transparent' : 'bg-sidebar-accent'),
      )}
    >
      <Icon className="size-4 opacity-70" />
      <span className="flex-1 truncate text-left">{label}</span>
      {count ? (
        <span className="text-xs font-medium text-muted-foreground tabular-nums">{count}</span>
      ) : null}
    </button>
  )
}

export function Sidebar({
  drawer = false,
  onNewNote,
}: {
  drawer?: boolean
  onNewNote: () => void
}) {
  const { t } = useTranslation()
  const platform = usePlatform()
  const qc = useQueryClient()
  const repo = useRepo()
  const sort = useUi((s) => s.noteSort)
  const navRef = useRef<HTMLElement>(null)
  const navGroup = useRef<HTMLDivElement>(null)
  useScrollFadeTop(navRef)
  const searchKeys = useShortcutLabel('search')
  const newNoteKeys = useShortcutLabel('newNote')
  const sidebarKeys = useShortcutLabel('sidebar')
  const setSpotlightOpen = useUi((s) => s.setSpotlightOpen)
  const toggleSidebar = useUi((s) => s.toggleSidebar)
  const drag = platform.kind === 'desktop' && !drawer ? { 'data-tauri-drag-region': true } : {}
  const route = useUi((s) => s.route)
  const navigate = useUi((s) => s.navigate)
  const counts = useCounts().data
  const pendingSkills = usePendingSkillProposalCount().data ?? 0
  const openDaily = useOpenDaily()
  const tidyPending = useTidy((s) => s.pending)
  const layout = useLayout()
  // The list on screen, or (notes layout) the one beside the open note.
  const list = useListRoute()
  const whole =
    route.kind === 'overview' ||
    route.kind === 'tidy' ||
    route.kind === 'links' ||
    route.kind === 'skills'
  const homeActive = layout === 'notes' ? list?.kind === 'home' && !whole : route.kind === 'home'
  const todayActive = layout === 'notes' && list?.kind === 'today' && !whole
  const linksActive = route.kind === 'links'
  const skillsActive = route.kind === 'skills'
  const overviewActive = layout === 'notes' && route.kind === 'overview'
  const tidyActive = route.kind === 'tidy'
  const activeNav = homeActive
    ? 'home'
    : todayActive
      ? 'today'
      : linksActive
        ? 'links'
        : skillsActive
          ? 'skills'
          : overviewActive
            ? 'overview'
            : tidyActive
              ? 'tidy'
              : null
  // Today: the daily note; in the notes layout also what was edited today, listed beside it.
  const today = () =>
    openDaily.mutate(undefined, {
      onSuccess: (n) => {
        if (layout === 'notes') navigate({ kind: 'today' })
        navigate({ kind: 'note', id: n.id })
      },
    })
  const reading = useUi((s) => s.fontMode === 'reading')
  const macOverlay = platform.chrome === 'mac-overlay'
  return (
    <aside
      className={cn(
        'flex h-full w-[300px] shrink-0 select-none flex-col overflow-hidden rounded-lg bg-sidebar [contain:layout_style]',
        !reading && "font-['Geist_Variable',var(--ui-font)] [font-feature-settings:normal]",
        !drawer && 'fx-mac-sidebar',
      )}
    >
      <div
        {...drag}
        className={cn(
          'flex shrink-0 items-center gap-0.5 pr-2',
          macOverlay ? 'fx-mac-inset h-[26px] justify-end mb-2.5' : 'h-13 py-3 pl-3',
        )}
      >
        {!macOverlay ? (
          <button
            type="button"
            onClick={() => navigate({ kind: 'home' })}
            aria-label={t('app.name')}
            className="mr-auto ml-1 flex items-center rounded-md px-1 py-1 transition-colors hover:text-brand"
          >
            <Logo height={14} />
          </button>
        ) : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={onNewNote}
              aria-label={t('sidebar.newNote')}
            >
              <SquarePen />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {t('sidebar.newNote')}
            {newNoteKeys ? (
              <Kbd className="border-transparent bg-primary-foreground/15 text-primary-foreground">
                {newNoteKeys}
              </Kbd>
            ) : null}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={toggleSidebar}
              aria-label={t('sidebar.collapse')}
            >
              <PanelLeftClose />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {t('sidebar.collapse')}
            {sidebarKeys ? (
              <Kbd className="border-transparent bg-primary-foreground/15 text-primary-foreground">
                {sidebarKeys}
              </Kbd>
            ) : null}
          </TooltipContent>
        </Tooltip>
      </div>
      <div className="px-2">
        <button
          type="button"
          onClick={() => setSpotlightOpen(true)}
          className="flex h-9.5 w-full items-center gap-2 rounded-sm border border-sidebar-border bg-background px-2.25 text-[13px] leading-5 text-muted-foreground transition-colors hover:bg-card"
        >
          <Search className="size-3.5" />
          <span className="flex-1 text-left">{t('sidebar.search')}</span>
          {searchKeys ? <Kbd>{searchKeys}</Kbd> : null}
        </button>
      </div>

      <nav ref={navRef} className="mt-1 flex-1 overflow-y-auto px-2 pt-2">
        <div ref={navGroup} className="relative flex flex-col gap-0.5">
          <SlidingIndicator
            container={navGroup}
            activeKey={activeNav}
            className="rounded-sm bg-sidebar-accent"
          />
          <NavItem
            icon={House}
            label={t('nav.home')}
            count={counts?.all}
            active={homeActive}
            onClick={() => navigate({ kind: 'home' })}
            onWarm={() =>
              prefetchNoteList(qc, repo, listFilter({ kind: 'home' }, startOfDay()), sort, true)
            }
          />
          <NavItem
            icon={CalendarDays}
            label={t('sidebar.daily')}
            active={todayActive}
            onClick={today}
            onWarm={() =>
              prefetchNoteList(qc, repo, listFilter({ kind: 'today' }, startOfDay()), sort, false)
            }
          />
          <NavItem
            icon={Link2}
            label={t('links.nav')}
            count={counts?.links}
            active={linksActive}
            onClick={() => navigate({ kind: 'links' })}
            onWarm={() =>
              prefetchNoteList(qc, repo, listFilter({ kind: 'links' }, startOfDay()), sort, true)
            }
          />
          <NavItem
            icon={SkillIcon}
            label={t('skills.nav')}
            count={pendingSkills > 0 ? pendingSkills : counts?.skills}
            active={skillsActive}
            onClick={() => navigate({ kind: 'skills' })}
            onWarm={() =>
              prefetchNoteList(qc, repo, listFilter({ kind: 'skills' }, startOfDay()), sort, true)
            }
          />
          {layout === 'notes' ? (
            <NavItem
              icon={LayoutDashboard}
              label={t('layout.overview')}
              active={overviewActive}
              onClick={() => navigate({ kind: 'overview' })}
            />
          ) : null}
          <NavItem
            icon={WandSparkles}
            label={t('tidy.nav')}
            count={tidyPending || undefined}
            active={tidyActive}
            onClick={() => navigate({ kind: 'tidy' })}
          />
        </div>
        <SidebarFolders />
      </nav>

      <ProCard />
      <SidebarFooter />
    </aside>
  )
}

function SyncIndicator() {
  const { t } = useTranslation()
  const phase = useAccount((s) => s.phase)
  const status = useAccount((s) => s.sync.status)
  const openSettings = useUi((s) => s.openSettings)
  const localOnly = useLlm((s) => s.localOnly)
  if (localOnly) {
    return (
      <button
        type="button"
        onClick={() => openSettings('general')}
        className="flex items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-sidebar-accent hover:text-foreground pointer-coarse:py-2"
      >
        <HardDrive className="size-3.5" />
        {t('aiProvider.localOnly')}
      </button>
    )
  }
  if (phase === 'disabled') return null
  if (phase !== 'ready') {
    return (
      <button
        type="button"
        onClick={() => openSettings('account')}
        className="flex items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-sidebar-accent hover:text-foreground pointer-coarse:py-2"
      >
        <CloudOff className="size-3.5" />
        {t('account.signInToSync')}
      </button>
    )
  }
  if (status === 'free') {
    return (
      <button
        type="button"
        onClick={() => openSettings('plan')}
        className="flex items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-sidebar-accent hover:text-foreground pointer-coarse:py-2"
      >
        <CloudOff className="size-3.5" />
        {t('plan.syncInPro')}
      </button>
    )
  }
  const Icon =
    status === 'syncing'
      ? RefreshCw
      : status === 'offline'
        ? CloudOff
        : status === 'error'
          ? CloudAlert
          : CloudCheck
  const label =
    status === 'syncing'
      ? t('account.status.syncing')
      : status === 'offline'
        ? t('status.offline')
        : status === 'error'
          ? t('account.status.error', { message: '' }).replace(/[:：]\s*$/, '')
          : t('settings.account')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={() => openSettings('account')}
          aria-label={label}
          className={cn(
            'flex size-7 items-center justify-center rounded-md hover:bg-sidebar-accent hover:text-foreground',
            status === 'error' && 'text-destructive',
          )}
        >
          <Icon className={cn('size-3.5', status === 'syncing' && 'animate-spin')} />
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function SidebarFooter() {
  const { t } = useTranslation()
  const platform = usePlatform()
  const openSettings = useUi((s) => s.openSettings)
  const info = useQuery({
    queryKey: ['app-info'],
    queryFn: appInfo,
    enabled: platform.kind === 'desktop',
    staleTime: Number.POSITIVE_INFINITY,
  })

  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-t border-sidebar-border px-2 text-xs text-muted-foreground">
      <div className="flex min-w-0 items-center gap-1">
        <SyncIndicator />
        {info.data ? <span className="px-1 tabular-nums">v{info.data.version}</span> : null}
      </div>
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={() => openSettings('general')}
        aria-label={t('sidebar.settings')}
      >
        <Settings className="size-3.5" />
      </Button>
    </div>
  )
}
