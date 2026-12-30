import type { FontMode } from '../app/store'

let geistLoaded = false
let monoLoaded = false
let readingLoaded = false

function loadMono(): void {
  if (monoLoaded) return
  monoLoaded = true
  void import('@fontsource-variable/geist-mono')
}

function loadGeist(): void {
  if (geistLoaded) return
  geistLoaded = true
  void import('@fontsource-variable/geist')
}

function loadReading(): void {
  if (readingLoaded) return
  readingLoaded = true
  void Promise.all([
    import('@fontsource-variable/golos-text'),
    import('@fontsource-variable/literata'),
    import('@fontsource-variable/literata/wght-italic.css'),
  ])
}

/**
 * Loads only the font families required by the active preset, kicking off immediately in parallel
 * with `import('./app/App')` (before desktop `appShown()` reveals the window) so there is zero
 * font-swap flicker (FOUT) while unused presets never download or parse.
 */
export function loadFontsForMode(mode: FontMode | string | undefined): void {
  loadMono()
  if (mode === 'reading') {
    loadReading()
  } else {
    // Sidebar and NoteColumn use Geist Variable in both `classic` and `geist` modes.
    loadGeist()
  }
}
