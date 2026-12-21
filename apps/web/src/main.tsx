// Default UI font loads upfront; optional presets load only for full app / shared note views.
import '@fontsource-variable/inter'
import './styles.css'
import { parseShareLocation } from '@fixnote/core'
import { initI18n } from '@fixnote/i18n'
import { StrictMode } from 'react'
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

const root = document.getElementById('root')
if (!root) throw new Error('#root element missing')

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
const consent = location.pathname === '/oauth/consent' ? params.get('authorization_id') || '' : null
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

createRoot(root).render(<StrictMode>{page}</StrictMode>)
