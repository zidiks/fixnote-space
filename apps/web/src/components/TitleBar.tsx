import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Kbd,
  Logo,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@fixnote/ui'
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  ChevronDown,
  FileText,
  House,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  SquarePen,
} from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { type Route, useUi } from '../app/store'
import { useDocking, useOpenNoteId } from '../lib/layout'
import { navBack, navForward } from '../lib/nav-history'
import { usePlatform } from '../lib/platform'
import { useFolders, useNote, useRecents } from '../lib/queries'
import { useShortcutLabel } from '../lib/shortcuts'
import { formatCardDate } from '../lib/time'
import { NotificationsButton } from './Notifications'
import { RemoteActivityPill } from './RemoteActivityPill'
import { UpdatePill } from './UpdatePill'
import { WindowControls } from './WindowControls'

function Tip({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>
        {label}
        {hint ? (
          <Kbd className="border-transparent bg-primary-foreground/15 text-primary-foreground">
            {hint}
          </Kbd>
        ) : null}
      </TooltipContent>
    </Tooltip>
  )
}

function useRouteLabel(route: Route): string {
  const { t } = useTranslation()
  const folders = useFolders().data
  // The open note, or the one shown beside a list in the notes layout.
  const openId = useOpenNoteId()
  const note = useNote(openId ?? '', { enabled: Boolean(openId) })
  if (openId) return note.data?.title || t('common.untitled')
  switch (route.kind) {
    case 'home':
      return t('nav.home')
    case 'folder':
      return folders?.find((f) => f.id === route.id)?.name ?? ''
    case 'note':
      return note.data?.title || t('common.untitled')
    case 'tidy':
      return t('tidy.title')
    case 'today':
      return t('sidebar.daily')
    case 'overview':
      return t('layout.overview')
    case 'links':
      return t('links.nav')
    case 'skills':
      return t('skills.nav')
  }
}

/** Current place in the middle of the title bar; opens recent notes (like a document switcher). */
function PlaceMenu() {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const route = useUi((s) => s.route)
  const navigate = useUi((s) => s.navigate)
  const label = useRouteLabel(route)
  const recents = useRecents(10, open)

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="group flex h-7 max-w-[min(420px,40vw)] items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium transition-[background-color,transform] duration-150 ease-[var(--ease-apple)] hover:bg-accent active:scale-[0.98] data-[state=open]:bg-accent motion-reduce:transition-none motion-reduce:active:scale-100"
        >
          <span className="truncate">{label}</span>
          <ChevronDown className="size-3.5 shrink-0 opacity-60 transition-transform duration-[var(--duration-spring-fast)] ease-[var(--ease-apple)] group-data-[state=open]:rotate-180" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="w-80">
        <DropdownMenuLabel>{t('nav.recents')}</DropdownMenuLabel>
        {(recents.data ?? []).map((n) => (
          <DropdownMenuItem key={n.id} onSelect={() => navigate({ kind: 'note', id: n.id })}>
            {n.type === 'daily' ? <CalendarDays /> : <FileText />}
            <span className="flex-1 truncate">{n.title || t('common.untitled')}</span>
            <span className="text-xs text-muted-foreground">
              {formatCardDate(n.updatedAt, i18n.resolvedLanguage)}
            </span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate({ kind: 'home' })}>
          <House />
          {t('nav.home')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

let greeted = false

/** The `fn` mark, always the short one (decided), first in the bar. Written once, when the app opens. */
export function Brand() {
  const [first] = useState(!greeted)
  useEffect(() => {
    greeted = true
  }, [])
  return <Logo height={17} variant="mark" intro={first} />
}

/**
 * One bar across the whole window: it is the window's title bar on desktop (drag to move,
 * double-click to maximize) and the app header on the web.
 */
export function TitleBar({ onNewNote }: { onNewNote: () => void }) {
  const { t } = useTranslation()
  const keys = {
    newNote: useShortcutLabel('newNote'),
    sidebar: useShortcutLabel('sidebar'),
    back: useShortcutLabel('back'),
    forward: useShortcutLabel('forward'),
    chat: useShortcutLabel('chat'),
  }
  const platform = usePlatform()
  const sidebarOpen = useUi((s) => s.sidebarOpen)
  const drawerOpen = useUi((s) => s.drawerOpen)
  const chatOpen = useUi((s) => s.chatOpen)
  const hasBack = useUi((s) => s.back.length > 0)
  const hasForward = useUi((s) => s.forward.length > 0)
  const navigate = useUi((s) => s.navigate)
  const toggleSidebar = useUi((s) => s.toggleSidebar)
  const toggleChat = useUi((s) => s.toggleChat)
  const drag = platform.kind === 'desktop' ? { 'data-tauri-drag-region': true } : {}
  // Docked beside the content, or (narrow window, tight columns) opened over it.
  const { sidebarDrawer } = useDocking()
  const docked = sidebarOpen && !sidebarDrawer
  const shown = sidebarDrawer ? drawerOpen : sidebarOpen

  return (
    <header {...drag} className="flex h-11 shrink-0 select-none items-stretch bg-background">
      {!docked ? (
        <div
          {...drag}
          className={cn(
            'flex shrink-0 items-center gap-0.5 pr-1',
            platform.chrome === 'mac-overlay' ? 'fx-mac-inset' : 'pl-3',
          )}
        >
          <button
            type="button"
            onClick={() => navigate({ kind: 'home' })}
            aria-label={t('app.name')}
            className="mr-1 -ml-1 flex items-center rounded-md px-1 py-1 transition-colors hover:text-brand"
          >
            <Brand />
          </button>
          <Tip label={t('sidebar.newNote')} hint={keys.newNote}>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={onNewNote}
              aria-label={t('sidebar.newNote')}
            >
              <SquarePen />
            </Button>
          </Tip>
          <Tip label={shown ? t('sidebar.collapse') : t('sidebar.expand')} hint={keys.sidebar}>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={toggleSidebar}
              aria-label={shown ? t('sidebar.collapse') : t('sidebar.expand')}
            >
              {shown ? <PanelLeftClose /> : <PanelLeftOpen />}
            </Button>
          </Tip>
        </div>
      ) : null}

      <div
        {...drag}
        className={cn(
          'grid min-w-0 flex-1 grid-cols-[1fr_auto_1fr] items-center bg-background px-2',
          docked && 'pl-3',
        )}
      >
        <div {...drag} className="flex items-center gap-0.5">
          <Tip label={t('nav.back')} hint={keys.back}>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={navBack}
              disabled={!hasBack}
              aria-label={t('nav.back')}
            >
              <ArrowLeft />
            </Button>
          </Tip>
          <Tip label={t('nav.forward')} hint={keys.forward}>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={navForward}
              disabled={!hasForward}
              aria-label={t('nav.forward')}
            >
              <ArrowRight />
            </Button>
          </Tip>
        </div>
        <PlaceMenu />
        <div {...drag} className="flex items-center justify-end gap-1">
          <RemoteActivityPill />
          <UpdatePill />
          <NotificationsButton />
          <Tip label={chatOpen ? t('chat.close') : t('chat.open')} hint={keys.chat}>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={toggleChat}
              aria-pressed={chatOpen}
              className={cn(chatOpen && 'bg-accent text-brand')}
              aria-label={chatOpen ? t('chat.close') : t('chat.open')}
            >
              <MessageCircle />
            </Button>
          </Tip>
        </div>
      </div>

      {/* With the assistant open, the caption buttons move to the top of its panel (window corner). */}
      {platform.window && !chatOpen ? <WindowControls controls={platform.window} /> : null}
    </header>
  )
}
