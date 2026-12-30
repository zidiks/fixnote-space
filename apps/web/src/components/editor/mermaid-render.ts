import { redactProtectedReferences } from '@fixnote/core'

export type MermaidThemeMode = 'light' | 'dark'

export type MermaidRenderResult =
  | { ok: true; svg: string }
  | { ok: false; empty?: boolean; error: string }

/** Starter flowchart inserted by `/mermaid` in the slash command menu. */
export const STARTER_MERMAID_CODE = [
  'flowchart LR',
  '  A[Capture idea] --> B{Ready?}',
  '  B -->|Yes| C[Ship it]',
  '  B -->|Refine| A',
].join('\n')

/** True when a fenced code block language selects Mermaid diagram rendering. */
export function isMermaidLanguage(language: unknown): boolean {
  if (typeof language !== 'string') return false
  const normalized = language.trim().toLowerCase()
  return normalized === 'mermaid' || normalized === 'mmd'
}

// One-shot hint set when `/mermaid` inserts a new diagram so it opens directly in Split mode.
const pendingSplitCodes = new Set<string>()

export function markMermaidOpenSplit(code: string): void {
  pendingSplitCodes.add(code)
}

export function consumeMermaidOpenSplit(code: string): boolean {
  return pendingSplitCodes.delete(code)
}

type MermaidApi = typeof import('mermaid')['default']

let mermaidLoader: Promise<MermaidApi> | null = null
let activeTheme: MermaidThemeMode | null = null
let renderSeq = 0
let renderQueue: Promise<unknown> = Promise.resolve()

const MAX_CACHE = 80
const svgCache = new Map<string, string>()

function loadMermaid(): Promise<MermaidApi> {
  mermaidLoader ??= import('mermaid').then((mod) => mod.default)
  return mermaidLoader
}

function themeVariablesFor(mode: MermaidThemeMode): Record<string, string> {
  if (mode === 'dark') {
    return {
      darkMode: 'true',
      background: 'transparent',
      primaryColor: '#2a2826',
      primaryTextColor: '#ebe9e6',
      primaryBorderColor: '#4c4945',
      secondaryColor: '#232120',
      secondaryTextColor: '#ebe9e6',
      secondaryBorderColor: '#3f3c39',
      tertiaryColor: '#1d1b1a',
      tertiaryTextColor: '#cfcdcb',
      tertiaryBorderColor: '#353230',
      lineColor: '#9b9894',
      textColor: '#ebe9e6',
      mainBkg: '#2a2826',
      nodeBorder: '#4c4945',
      clusterBkg: '#1d1b1a',
      clusterBorder: '#3a3734',
      edgeLabelBackground: '#232120',
      actorBkg: '#2a2826',
      actorBorder: '#4c4945',
      actorTextColor: '#ebe9e6',
      actorLineColor: '#726e6a',
      signalColor: '#ebe9e6',
      signalTextColor: '#ebe9e6',
      labelBoxBkgColor: '#232120',
      labelBoxBorderColor: '#3f3c39',
      labelTextColor: '#ebe9e6',
      noteBkgColor: '#2f271f',
      noteBorderColor: '#f67f2f',
      noteTextColor: '#ebe9e6',
      activationBkgColor: '#352b22',
      activationBorderColor: '#f67f2f',
      sectionBkgColor: '#232120',
      altSectionBkgColor: '#1a1816',
      gridColor: '#2f2d2c',
      todayLineColor: '#f67f2f',
      pie1: '#f67f2f',
      pie2: '#62c37a',
      pie3: '#7c5cf6',
      pie4: '#14beaf',
      pie5: '#ec4870',
      pie6: '#f5b414',
      pieStrokeColor: '#1d1b1a',
      pieSectionTextColor: '#fdfcfb',
      fontFamily:
        "Inter Variable, Geist Variable, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      fontSize: '14px',
    }
  }
  return {
    darkMode: 'false',
    background: 'transparent',
    primaryColor: '#efefef',
    primaryTextColor: '#1f1e1b',
    primaryBorderColor: '#c9c8c5',
    secondaryColor: '#f5f4f1',
    secondaryTextColor: '#1f1e1b',
    secondaryBorderColor: '#d4d2ce',
    tertiaryColor: '#faf9f7',
    tertiaryTextColor: '#353230',
    tertiaryBorderColor: '#e2e0dc',
    lineColor: '#787774',
    textColor: '#1f1e1b',
    mainBkg: '#efefef',
    nodeBorder: '#c9c8c5',
    clusterBkg: '#f2f1ee',
    clusterBorder: '#d9d7d2',
    edgeLabelBackground: '#f7f6f3',
    actorBkg: '#efefef',
    actorBorder: '#c9c8c5',
    actorTextColor: '#1f1e1b',
    actorLineColor: '#9b9894',
    signalColor: '#1f1e1b',
    signalTextColor: '#1f1e1b',
    labelBoxBkgColor: '#efefef',
    labelBoxBorderColor: '#c9c8c5',
    labelTextColor: '#1f1e1b',
    noteBkgColor: '#fff6ee',
    noteBorderColor: '#ec6100',
    noteTextColor: '#1f1e1b',
    activationBkgColor: '#ffefe2',
    activationBorderColor: '#ec6100',
    sectionBkgColor: '#f5f4f1',
    altSectionBkgColor: '#ffffff',
    gridColor: '#e5e3df',
    todayLineColor: '#ec6100',
    pie1: '#ec6100',
    pie2: '#22a355',
    pie3: '#7c5cf6',
    pie4: '#14beaf',
    pie5: '#ec4870',
    pie6: '#f5b414',
    pieStrokeColor: '#ffffff',
    pieSectionTextColor: '#ffffff',
    fontFamily:
      "Inter Variable, Geist Variable, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    fontSize: '14px',
  }
}

function cleanErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  const first = raw
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0)
  return (first || 'Invalid Mermaid syntax').slice(0, 220)
}

function cleanupStrayMermaidDom(id: string): void {
  if (typeof document === 'undefined') return
  document.getElementById(`d${id}`)?.remove()
  document.getElementById(id)?.remove()
}

/**
 * Lazily loads Mermaid on first use and renders `source` to SVG under `securityLevel: 'strict'`.
 * Renders are serialized and LRU-cached by `(mode, source)` so theme switches and reopening notes
 * repaint instantaneously without blocking startup or leaking stray DOM error elements.
 */
export function renderMermaidSvg(
  source: string,
  mode: MermaidThemeMode,
): Promise<MermaidRenderResult> {
  const safeSource = redactProtectedReferences(source).trim()
  if (!safeSource) {
    return Promise.resolve({ ok: false, empty: true, error: '' })
  }
  const cacheKey = `${mode}\u0000${safeSource}`
  const cached = svgCache.get(cacheKey)
  if (cached) {
    svgCache.delete(cacheKey)
    svgCache.set(cacheKey, cached)
    return Promise.resolve({ ok: true, svg: cached })
  }

  const task = renderQueue.then(async (): Promise<MermaidRenderResult> => {
    // Re-check cache in case an earlier queued task rendered the same diagram.
    const hit = svgCache.get(cacheKey)
    if (hit) return { ok: true, svg: hit }

    const id = `fx-mmd-${++renderSeq}`
    try {
      const mermaid = await loadMermaid()
      if (activeTheme !== mode) {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          suppressErrorRendering: true,
          theme: 'base',
          themeVariables: themeVariablesFor(mode),
          flowchart: { useMaxWidth: true, curve: 'basis' },
          sequence: { useMaxWidth: true },
          gantt: { useMaxWidth: true },
        })
        activeTheme = mode
      }
      const { svg } = await mermaid.render(id, safeSource)
      cleanupStrayMermaidDom(id)
      if (svgCache.size >= MAX_CACHE) {
        const oldest = svgCache.keys().next().value
        if (oldest !== undefined) svgCache.delete(oldest)
      }
      svgCache.set(cacheKey, svg)
      return { ok: true, svg }
    } catch (err) {
      cleanupStrayMermaidDom(id)
      return { ok: false, error: cleanErrorMessage(err) }
    }
  })

  renderQueue = task.catch(() => undefined)
  return task
}

const DISALLOWED_SVG_TAGS = new Set(['script', 'iframe', 'object', 'embed'])

/**
 * Safely parses a Mermaid SVG string into a sanitized DOM `<svg>` element and mounts it inside
 * `container`. Belt-and-suspenders on top of Mermaid's `securityLevel: 'strict'`.
 */
export function mountMermaidSvg(
  container: HTMLElement,
  svgMarkup: string,
  opts?: { fitWidth?: boolean },
): SVGSVGElement | null {
  if (typeof DOMParser === 'undefined') return null
  const doc = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml')
  if (doc.querySelector('parsererror')) return null
  const root = doc.documentElement
  if (root?.tagName.toLowerCase() !== 'svg') return null

  const all = [root, ...root.querySelectorAll('*')]
  for (const el of all) {
    if (DISALLOWED_SVG_TAGS.has(el.tagName.toLowerCase())) {
      el.remove()
      continue
    }
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase()
      const value = attr.value.trim().toLowerCase()
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name)
      } else if (
        (name === 'href' || name === 'xlink:href' || name === 'src') &&
        value.startsWith('javascript:')
      ) {
        el.removeAttribute(attr.name)
      }
    }
  }

  const imported = document.importNode(root, true) as unknown as SVGSVGElement
  if (opts?.fitWidth !== false) {
    imported.style.maxWidth = '100%'
    imported.style.height = 'auto'
  }
  container.replaceChildren(imported)
  return imported
}

/** Triggers a clean `.svg` file download of the rendered Mermaid diagram. */
export function downloadMermaidSvg(svgMarkup: string, filename = 'diagram.svg'): void {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
