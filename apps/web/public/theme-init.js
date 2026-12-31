// Runs synchronously in <head> before first paint so the viewport already has the saved theme
// and font preset while JS/CSS bundles and SQLite initialize.
;(() => {
  try {
    const root = document.documentElement
    const params = new URLSearchParams(location.search)
    if (params.get('call-pill') === '1') {
      root.dataset.transparent = 'true'
    }
    let theme = localStorage.getItem('fixnote.theme')
    if (!theme) {
      const rawUi = localStorage.getItem('fixnote.ui')
      if (rawUi) {
        const parsed = JSON.parse(rawUi)
        if (typeof parsed?.state?.theme === 'string') {
          theme = parsed.state.theme
        }
      }
    }
    const resolved = theme || 'system'
    const dark =
      resolved === 'dark' ||
      (resolved === 'system' &&
        typeof matchMedia === 'function' &&
        matchMedia('(prefers-color-scheme: dark)').matches)
    root.classList.toggle('dark', dark)
    root.style.colorScheme = dark ? 'dark' : 'light'
    const font = localStorage.getItem('fixnote.font')
    if (font) root.dataset.font = font
  } catch {
    // Storage unavailable (private browsing): CSS defaults still apply.
  }
})()
