// Default UI font loads upfront; optional presets load only for full app / shared note views.
import '@fontsource-variable/inter'
import './styles.css'
import { parseShareLocation } from '@fixnote/core'
import { i18n, initI18n } from '@fixnote/i18n'
import { Component, type ReactNode, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

function loadExtraFonts() {
  void Promise.all([
    import('@fontsource-variable/geist'),
    import('@fontsource-variable/geist-mono'),
    import('@fontsource-variable/golos-text'),
    import('@fontsource-variable/literata'),
    import('@fontsource-variable/literata/wght-italic.css'),
  ])
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function notifyErrorShown() {
  // Make sure the desktop window reveals the error UI instead of waiting on Rust's fallback timer.
  void import('./lib/shown').then(({ appShown }) => appShown()).catch(() => {})
}

function BootError({ message }: { message: string }) {
  const title = i18n.isInitialized ? i18n.t('app.startFailed') : 'Could not start Fixnote.'
  const retry = i18n.isInitialized ? i18n.t('common.retry') : 'Try again'
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
      <p className="font-medium">{title}</p>
      <p className="max-w-md font-mono text-xs text-muted-foreground">{message}</p>
      <button
        type="button"
        onClick={() => location.reload()}
        className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        {retry}
      </button>
    </div>
  )
}

interface ErrorBoundaryState {
  error: string | null
}

class RootErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: errorMessage(error) }
  }

  componentDidCatch(error: unknown) {
    console.error('[fixnote] render failed:', error)
    void import('./lib/analytics')
      .then(({ captureError }) => captureError('render', error, { handled: false }))
      .catch(() => {})
    notifyErrorShown()
  }

  render() {
    if (this.state.error !== null) return <BootError message={this.state.error} />
    return this.props.children
  }
}

const rootEl = document.getElementById('root')
if (!rootEl) throw new Error('#root element missing')
const root = createRoot(rootEl)

async function boot() {
  await initI18n()

  // A shared link (?s=<id>#<key>) opens a read-only page: no local database, no account.
  const shared = parseShareLocation(location.search, location.hash)
  // Back from paying in the desktop app (?billing=…&to=app), or from ListoPays' static return pages
  // (?billing=…&via=card, the same for everyone): a page that sends to the app, not the app.
  const params = new URLSearchParams(location.search)
  const callPill = params.get('call-pill') === '1'
  const card = params.get('via') === 'card'
  const billing = params.get('to') === 'app' || card ? params.get('billing') : null
  // `?dev-backend`: the fake card payment page (lib/account/dev-plan.ts).
  const devCard =
    import.meta.env.DEV && params.has('dev-backend') ? params.get('dev-card') || null : null
  // An AI app asks to read the notes (Supabase Auth's OAuth consent step, docs/remote-mcp.md): a page
  // that asks the Fixnote app (fixnote://connect) or signs in for this tab only; not the app.
  const consent =
    location.pathname === '/oauth/consent' ? params.get('authorization_id') || '' : null
  if (
    shared ||
    (!callPill && billing !== 'success' && billing !== 'cancel' && !devCard && consent === null)
  ) {
    loadExtraFonts()
  }
  const page = callPill
    ? await import('./components/CallPillWindow').then(({ CallPillWindow }) => <CallPillWindow />)
    : shared
      ? await import('./components/SharePage').then(({ SharePage }) => (
          <SharePage id={shared.id} linkKey={shared.key} />
        ))
      : billing === 'success' || billing === 'cancel'
        ? await import('./components/PaidPage').then(({ PaidPage }) => (
            <PaidPage result={billing} card={card} />
          ))
        : devCard
          ? await import('./components/DevCardPage').then(({ DevCardPage }) => (
              <DevCardPage order={devCard} />
            ))
          : consent !== null
            ? await import('./components/connect/ConnectPage').then(({ ConnectPage }) => (
                <ConnectPage authorizationId={consent} />
              ))
            : await import('./app/App').then(({ App }) => <App />)

  root.render(
    <StrictMode>
      <RootErrorBoundary>{page}</RootErrorBoundary>
    </StrictMode>,
  )
}

boot().catch((error: unknown) => {
  console.error('[fixnote] startup failed:', error)
  void import('./lib/analytics')
    .then(({ captureError }) =>
      captureError('render', error, { handled: false, fingerprint: 'app:boot_failed' }),
    )
    .catch(() => {})
  notifyErrorShown()
  root.render(<BootError message={errorMessage(error)} />)
})
