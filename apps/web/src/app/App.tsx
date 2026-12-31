import { parseConnectLink } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { cn, isApple, TooltipProvider } from '@fixnote/ui'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef } from 'react'
import { Toaster } from 'sonner'
import { AppAnalytics } from '../components/AppAnalytics'
import { CallBar } from '../components/CallBar'
import { CardPaymentDialog } from '../components/CardPaymentDialog'
import { ConnectDialog } from '../components/connect/ConnectDialog'
import { ExtensionConnectDialog } from '../components/connect/ExtensionConnectDialog'
import { DeleteKey } from '../components/DeleteKey'
import { DesktopTray } from '../components/DesktopTray'
import { DropLayer } from '../components/DropLayer'
import { GiftDialog } from '../components/GiftDialog'
import { Home } from '../components/Home'
import { InvitesDialog } from '../components/InvitesDialog'
import { LayoutOnboarding } from '../components/LayoutOnboarding'
import { LinkMoveDialog } from '../components/LinksBar'
import { LinksView } from '../components/LinksView'
import { ListView } from '../components/ListView'
import { McpSavingsModal } from '../components/McpSavingsModal'
import { NoNoteOpen, NoteColumn } from '../components/NoteColumn'
import { PairingRequestDialog } from '../components/PairingRequestDialog'
import { PaymentDialog } from '../components/PaymentDialog'
import { Paywall, ProDialog, TrialEndedDialog } from '../components/ProCard'
import { SelectionArea } from '../components/SelectionBar'
import { Sidebar } from '../components/Sidebar'
import { SkillsView } from '../components/SkillsView'
import { Spotlight } from '../components/Spotlight'
import { StorageBanner } from '../components/StorageBanner'
import { TitleBar } from '../components/TitleBar'
import { VoiceBar } from '../components/VoiceBar'
import { paymentReturned } from '../lib/account/account'
import { usesDevBackend } from '../lib/account/pick'
import { AccountProvider } from '../lib/account/provider'
import { takeLandingHandoff } from '../lib/analytics'
import { AssistantProvider } from '../lib/assistant/provider'
import { DbProvider, useDb } from '../lib/db'
import { askExtension, parseExtensionLink, takeExtensionParam } from '../lib/extension-connect'
import { useExternalChanges } from '../lib/external-changes'
import { loadFontsForMode } from '../lib/fonts'
import { receiveGift, takeGift, useGift } from '../lib/gifts'
import { isInvitesLink, takeInvitesParam } from '../lib/invites-link'
import { kvStore } from '../lib/kv'
import { currentListRoute, listKey, useDocking, useLayout, useOpenNoteId } from '../lib/layout'
import { useAnimatedPresence } from '../lib/motion'
import { useNativeFeel } from '../lib/native'
import { navBack, navForward, useBackLayer, useNavHistory } from '../lib/nav-history'
import { billingLink } from '../lib/payment'
import { PlatformProvider, usePlatform } from '../lib/platform'
import { useCreateNote, useOpenDaily } from '../lib/queries'
import { RemoteMcpBridge } from '../lib/remote-mcp/bridge'
import { askToConnect } from '../lib/remote-mcp/connect'
import { shouldSyncResizeWidth, useWindowResizeGuard } from '../lib/resize'
import { ScrollPane } from '../lib/scroll'
import { initShortcuts, useShortcut } from '../lib/shortcuts'
import { appShown } from '../lib/shown'
import { useAutoUpdateCheck } from '../lib/updates'
import { useVisualViewport } from '../lib/viewport'
import { toggleVoice } from '../lib/voice/voice'
import { applyFontMode, applyTheme, listOf, useUi } from './store'

// The editor (Tiptap/ProseMirror) and secondary panels load on first open.
const NoteView = lazy(() => import('../components/NoteView').then((m) => ({ default: m.NoteView })))
const ChatPanel = lazy(() =>
  import('../components/ChatPanel').then((m) => ({ default: m.ChatPanel })),
)
const SettingsDialog = lazy(() =>
  import('../components/settings/SettingsDialog').then((m) => ({ default: m.SettingsDialog })),
)
const TidyView = lazy(() => import('../components/TidyView').then((m) => ({ default: m.TidyView })))
const PrivacyLibrary = lazy(() => import('../components/editor/PrivacyLibrary'))

takeLandingHandoff()
takeGift()
const queryClient = new QueryClient({
  defaultOptions: {
    // Local SQLite is the source of truth: no network, so no background refetching. And none to
    // wait for: by default TanStack Query pauses queries and changes while the browser is offline,
    // which left notes blank and edits unsaved without internet. The few that reach the server
    // fail then like any other error.
    queries: {
      staleTime: Number.POSITIVE_INFINITY,
      gcTime: 2 * 60_000,
      retry: false,
      refetchOnWindowFocus: false,
      networkMode: 'always',
    },
    mutations: { networkMode: 'always' },
  },
})

function OpenNote({ id }: { id: string }) {
  return (
    <Suspense fallback={null}>
      {/* Keep NoteView mounted across note switches so its warmed Tiptap/ProseMirror instance can
          swap solo documents in-place (~16ms) instead of tearing down and recreating the editor. */}
      <NoteView id={id} />
    </Suspense>
  )
}

/** The assistant layout: one content area for Home, a folder, Tidy or the open note. */
function Content() {
  const route = useDeferredValue(useUi((s) => s.route))
  switch (route.kind) {
    case 'home':
    case 'overview':
      return <Home />
    case 'tidy':
      return (
        <Suspense fallback={null}>
          <TidyView />
        </Suspense>
      )
    case 'links':
      return <LinksView route={route} />
    case 'skills':
      return <SkillsView route={route} />
    case 'note':
      return <OpenNote id={route.id} />
    default:
      return <ListView route={route} />
  }
}

/**
 * The notes layout (like Bear): the list of the place picked in the sidebar in its own column,
 * the open note beside it. Tidy and the big-card Home take the whole width. A narrow window shows
 * one of them at a time, list then note, and Back goes from the note to the list.
 */
function NotesContent({ onNewNote }: { onNewNote: () => void }) {
  // Zustand is an external store: startTransition around navigate() cannot defer its subscribers.
  // Defer the content snapshot instead, while controls and the route itself update immediately.
  const currentRoute = useUi((s) => s.route)
  const currentBack = useUi((s) => s.back)
  const currentId = useOpenNoteId()
  const snapshot = useMemo(
    () => ({ route: currentRoute, back: currentBack, openId: currentId }),
    [currentRoute, currentBack, currentId],
  )
  const { route, back, openId } = useDeferredValue(snapshot)
  const narrow = useUi((s) => s.narrow)
  // Everything right of the sidebar: the bar for picked notes is centred over it.
  const area = useRef<HTMLDivElement>(null)
  const list = listOf(route, back)
  // With no note picked, the list's first note is open beside it (not on a phone).
  const setShownNote = useUi((s) => s.setShownNote)
  const key = listKey(list)
  const onFirst = useCallback(
    (id: string | null) => setShownNote(id ? { list: key, id } : null),
    [key, setShownNote],
  )
  const whole = (node: React.ReactNode) => (
    <main className="relative flex min-w-0 flex-1 flex-col bg-background [contain:layout_style]">
      <ScrollPane resetKey={route.kind} className="[scrollbar-gutter:stable]">
        {node}
      </ScrollPane>
    </main>
  )
  if (narrow) {
    if (route.kind === 'overview') return whole(<Home />)
    if (route.kind === 'links') return whole(<LinksView route={route} />)
    if (route.kind === 'skills') return whole(<SkillsView route={route} />)
    if (route.kind === 'tidy')
      return whole(
        <Suspense fallback={null}>
          <TidyView />
        </Suspense>,
      )
    if (route.kind === 'note') return whole(<OpenNote id={route.id} />)
    // One instance per list: its search and scroll start fresh in another place.
    return <NoteColumn key={JSON.stringify(list)} list={list} wide />
  }
  return (
    <SelectionArea.Provider value={area}>
      <div ref={area} className="flex min-w-0 flex-1">
        {route.kind === 'overview' ? (
          whole(<Home />)
        ) : route.kind === 'links' ? (
          whole(<LinksView route={route} />)
        ) : route.kind === 'skills' ? (
          whole(<SkillsView route={route} />)
        ) : route.kind === 'tidy' ? (
          whole(
            <Suspense fallback={null}>
              <TidyView />
            </Suspense>,
          )
        ) : (
          <>
            <NoteColumn key={key} list={list} activeId={currentId ?? undefined} onFirst={onFirst} />
            {whole(
              openId ? (
                <OpenNote id={openId} />
              ) : (
                <NoNoteOpen onNew={onNewNote} listKind={list.kind} />
              ),
            )}
          </>
        )}
      </div>
    </SelectionArea.Provider>
  )
}

function AppShell() {
  const { t, i18n } = useTranslation()
  const platform = usePlatform()
  const createNote = useCreateNote()
  const openDaily = useOpenDaily()
  const { driver } = useDb()
  const sidebarOpen = useUi((s) => s.sidebarOpen)
  const chatOpen = useUi((s) => s.chatOpen)
  const theme = useUi((s) => s.theme)
  const fontMode = useUi((s) => s.fontMode)
  const drawerOpen = useUi((s) => s.drawerOpen)
  const gifting = useGift((s) => !!s.active)
  const settingsOpen = useUi((s) => s.settings !== null)
  const toggleSidebar = useUi((s) => s.toggleSidebar)
  const toggleChat = useUi((s) => s.toggleChat)
  const setChatOpen = useUi((s) => s.setChatOpen)
  // Beside the content, or over it when it would squeeze the content too much.
  const { sidebarDrawer, chatOverlay } = useDocking()
  const layout = useLayout()
  // Back from Suby's payment page (supabase/functions/billing): the dialog, then Pro.
  useEffect(() => {
    const url = new URL(location.href)
    const billing = url.searchParams.get('billing')
    if (!billing) return
    url.searchParams.delete('billing')
    history.replaceState(history.state, '', url)
    if (billing === 'success' || billing === 'cancel') paymentReturned(billing)
  }, [])
  // The browser extension's "Connect" opened the web app: ask to confirm.
  useEffect(() => {
    const id = takeExtensionParam()
    if (id) askExtension(id)
  }, [])
  // Invite email link (`/?invites=1`): open the invitations modal directly.
  useEffect(() => {
    if (takeInvitesParam()) useUi.getState().setInvitesDialogOpen(true)
  }, [])
  // The desktop app: the page after paying hands back with fixnote://billing/…, the connect page
  // asks with fixnote://connect?authorization_id=… (`?dev-backend`: from another tab).
  useEffect(() => {
    let off: (() => void) | undefined
    let gone = false
    void (async () =>
      platform.deepLinks ??
      (usesDevBackend() ? (await import('../lib/remote-mcp/dev')).devDeepLinks : null))()
      .then((links) =>
        links?.listen((link) => {
          if (link.startsWith('fixnote://gift') && receiveGift(link)) return
          const result = billingLink(link)
          if (result) paymentReturned(result)
          const connect = parseConnectLink(link)
          if (connect) askToConnect(connect)
          const extension = parseExtensionLink(link)
          if (extension) askExtension(extension)
          if (isInvitesLink(link)) useUi.getState().setInvitesDialogOpen(true)
        }),
      )
      .then((unlisten) => {
        if (gone) unlisten?.()
        else off = unlisten
      })
    return () => {
      gone = true
      off?.()
    }
  }, [platform])

  // Half a laptop screen or less: panels open over the content instead of squeezing it.
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 799px)')
    const update = () => useUi.getState().setNarrow(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  // The notes layout also lets panels open over the content when its columns would be tight.
  // Only push store updates mid-drag when a docking breakpoint actually flips, then sync the exact
  // width once resizing settles so dragging the window edge stays at 60/120fps without re-renders.
  useEffect(() => {
    if (layout !== 'notes') return
    let frame = 0
    let settle: ReturnType<typeof setTimeout> | undefined
    const syncNow = () => {
      useUi.getState().setWidth(window.innerWidth)
    }
    const checkThreshold = () => {
      frame = 0
      const next = window.innerWidth
      if (shouldSyncResizeWidth(useUi.getState(), next)) {
        useUi.getState().setWidth(next)
      }
    }
    const onResize = () => {
      if (!frame) frame = requestAnimationFrame(checkThreshold)
      clearTimeout(settle)
      settle = setTimeout(syncNow, 150)
    }
    syncNow()
    window.addEventListener('resize', onResize, { passive: true })
    return () => {
      window.removeEventListener('resize', onResize)
      if (frame) cancelAnimationFrame(frame)
      clearTimeout(settle)
    }
  }, [layout])

  useWindowResizeGuard()

  const newNote = () => {
    // In the folder on screen, or (notes layout) the folder listed beside the open note.
    const list = currentListRoute()
    createNote.mutate(
      { content: '', folderId: list?.kind === 'folder' ? list.id : null },
      { onSuccess: (n) => useUi.getState().navigate({ kind: 'note', id: n.id }) },
    )
  }
  const nativeActions = useMemo(
    () => ({
      back: navBack,
      forward: navForward,
      search: () => useUi.getState().setSpotlightOpen(true),
    }),
    [],
  )

  // Shortcuts the person changed (Settings → Shortcuts), kept on this device.
  useEffect(() => {
    void initShortcuts(kvStore(driver))
  }, [driver])

  useNavHistory(platform.kind === 'web', takeGift)
  useVisualViewport(platform.kind === 'web')
  // On a phone, back closes the panels that open over the content.
  useBackLayer(sidebarDrawer && drawerOpen, () => useUi.setState({ drawerOpen: false }))
  useBackLayer(chatOverlay && chatOpen, () => useUi.getState().setChatOpen(false))
  useNativeFeel(platform, isApple, nativeActions)
  useExternalChanges()
  useAutoUpdateCheck()
  useShortcut('chat', toggleChat)
  useShortcut('sidebar', toggleSidebar)
  useShortcut('search', () => {
    const s = useUi.getState()
    s.setSpotlightOpen(!s.spotlightOpen)
  })
  useShortcut('back', navBack)
  useShortcut('forward', navForward)
  useShortcut('today', () =>
    openDaily.mutate(undefined, {
      onSuccess: (n) => useUi.getState().navigate({ kind: 'note', id: n.id }),
    }),
  )
  // Dictation: into the chat input when it has focus, else into the open note or a new one.
  useShortcut(
    'voice',
    () =>
      void toggleVoice(
        document.activeElement?.closest('[data-voice-target="chat"]') ? 'chat' : 'auto',
      ),
  )
  // Browsers keep Ctrl/⌘+N for a new window: on the web it has no shortcut unless one is picked.
  useShortcut('newNote', newNote)

  // The app is on screen: the desktop window may appear (it waits hidden until now).
  useEffect(() => appShown(), [])

  // Prewarm the lazy NoteView + Tiptap chunk during idle so the very first note click opens with 0ms chunk lag.
  useEffect(() => {
    const warm = () => {
      void import('../components/NoteView')
    }
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(warm, { timeout: 1200 })
      return () => cancelIdleCallback(id)
    }
    const timer = setTimeout(warm, 350)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    applyFontMode(fontMode)
    loadFontsForMode(fontMode)
  }, [fontMode])

  useEffect(() => {
    if (isApple) document.documentElement.dataset.apple = 'true'
    if (platform.chrome === 'mac-overlay') document.documentElement.dataset.macVibrancy = 'true'
    return () => {
      delete document.documentElement.dataset.macVibrancy
    }
  }, [platform.chrome])

  useEffect(() => {
    document.documentElement.lang = i18n.resolvedLanguage ?? 'en'
  }, [i18n.resolvedLanguage])

  const routeKind = useUi((s) => s.route.kind)
  const dockedSidebar = useAnimatedPresence(sidebarOpen && !sidebarDrawer, 190)
  const overlaySidebar = useAnimatedPresence(sidebarDrawer && drawerOpen, 190)
  const overlayChat = useAnimatedPresence(chatOpen && chatOverlay, 190)
  // On Windows, docked ChatPanel carries the top-right WindowControls, so it unmounts immediately
  // on close while TitleBar restores them cleanly without double controls.
  const dockedChat = useAnimatedPresence(chatOpen && !chatOverlay, platform.window ? 0 : 190)

  return (
    <div className="relative flex h-full bg-background">
      {dockedSidebar.mounted ? (
        <div
          data-state={dockedSidebar.state}
          data-animate={dockedSidebar.animate ? 'true' : undefined}
          className={cn(
            'fx-dock-left flex h-full shrink-0 overflow-hidden',
            platform.chrome === 'mac-overlay' ? 'fx-dock-left-mac py-2 pl-2' : 'py-3 pl-3',
          )}
        >
          <Sidebar onNewNote={newNote} />
        </div>
      ) : null}
      {overlaySidebar.mounted ? (
        <>
          <button
            type="button"
            data-state={overlaySidebar.state}
            aria-label={t('sidebar.collapse')}
            className="fx-scrim absolute inset-0 z-30 bg-scrim"
            onClick={toggleSidebar}
          />
          <div
            data-state={overlaySidebar.state}
            className="fx-drawer-left absolute inset-y-0 left-0 z-40 p-2 shadow-xl"
          >
            <Sidebar drawer onNewNote={newNote} />
          </div>
        </>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <TitleBar onNewNote={newNote} />
        <StorageBanner />
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {layout === 'notes' ? (
            <NotesContent onNewNote={newNote} />
          ) : (
            <main className="relative flex min-w-0 flex-1 flex-col bg-background [contain:layout_style]">
              <ScrollPane resetKey={routeKind}>
                <Content />
              </ScrollPane>
            </main>
          )}
          <div id="comments-panel-slot" className="contents" />
          <AppAnalytics />
        </div>
      </div>
      {/* Full window height, beside the title bar: its buttons end next to the panel. */}
      {overlayChat.mounted ? (
        <>
          <button
            type="button"
            data-state={overlayChat.state}
            aria-label={t('chat.close')}
            className="fx-scrim absolute inset-0 z-30 bg-scrim"
            onClick={() => setChatOpen(false)}
          />
          <div
            data-state={overlayChat.state}
            className="fx-drawer-right absolute inset-y-0 right-0 z-40 flex max-w-full max-sm:left-0"
          >
            <Suspense fallback={null}>
              <ChatPanel />
            </Suspense>
          </div>
        </>
      ) : dockedChat.mounted ? (
        <div
          data-state={dockedChat.state}
          data-animate={dockedChat.animate ? 'true' : undefined}
          className={cn(
            'flex h-full shrink-0 overflow-hidden',
            platform.window ? 'fx-panel-enter-right' : 'fx-dock-right',
          )}
        >
          <Suspense fallback={null}>
            <ChatPanel />
          </Suspense>
        </div>
      ) : null}
      <Spotlight />
      {settingsOpen ? (
        <Suspense fallback={null}>
          <SettingsDialog />
        </Suspense>
      ) : null}
      <ProDialog />
      {!gifting && <TrialEndedDialog />}
      {!gifting && <Paywall />}
      <PaymentDialog />
      <CardPaymentDialog />
      <VoiceBar />
      <CallBar />
      <DesktopTray />
      <RemoteMcpBridge />
      <DropLayer />
      <DeleteKey />
      <LinkMoveDialog />
      <PairingRequestDialog />
      <InvitesDialog />
      <McpSavingsModal />
      <ConnectDialog />
      <ExtensionConnectDialog />
      <GiftDialog />
      {!gifting && <LayoutOnboarding />}
      <Toaster
        theme={theme}
        position="bottom-right"
        // Above the iPhone's home bar.
        mobileOffset={{ bottom: 'calc(env(safe-area-inset-bottom) + 16px)' }}
        toastOptions={{
          className: '!rounded-lg !border !bg-popover !text-popover-foreground !shadow-float',
        }}
      />
    </div>
  )
}

/** Keeps HTML and native desktop window themes synced from the moment `<App>` mounts. */
function ThemeSync() {
  const platform = usePlatform()
  const theme = useUi((s) => s.theme)
  useEffect(() => {
    applyTheme(theme, platform.setWindowTheme)
    if (theme !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyTheme('system', platform.setWindowTheme)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [theme, platform.setWindowTheme])
  return null
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <PlatformProvider>
        <ThemeSync />
        <TooltipProvider delayDuration={400} skipDelayDuration={250}>
          <DbProvider>
            <AccountProvider>
              <AssistantProvider>
                <AppShell />
                <Suspense fallback={null}>
                  <PrivacyLibrary />
                </Suspense>
              </AssistantProvider>
            </AccountProvider>
          </DbProvider>
        </TooltipProvider>
      </PlatformProvider>
    </QueryClientProvider>
  )
}
