import {
  APP_MAX_HEIGHT,
  APP_MIN_HEIGHT,
  type AppThemeMode,
  extractAppParams,
  extractAppState,
  MAX_APP_CODE_BYTES,
  redactProtectedReferences,
  stripAppStateTag,
} from '@fixnote/core'

export const APP_IFRAME_SANDBOX = 'allow-scripts'
/**
 * Static HTML/CSS/SVG widgets still allow our SHA-256-hashed bootstrap script (for auto-height,
 * live theme sync, and context menu), while `APP_STATIC_SANDBOX_CSP` omits `blob:` so no user
 * script can ever execute.
 */
export const APP_STATIC_IFRAME_SANDBOX = 'allow-scripts'

/**
 * Byte-exact bootstrap script executed inside every `fixnote-app` `srcdoc` iframe.
 * It reads config + extracted user scripts from `#__fn_boot__`, installs the frozen `window.fixnote`
 * bridge, and executes user scripts via same-origin `blob:` URLs inside the iframe's opaque origin.
 *
 * IMPORTANT: if you edit this string, update `APP_BOOTSTRAP_HASH` below plus the matching hash in
 * `apps/web/public/_headers` and `apps/desktop/src-tauri/tauri.conf.json` (verified by unit test).
 */
export const APP_BOOTSTRAP_SCRIPT = [
  '(function(){',
  "  var bootEl = document.getElementById('__fn_boot__');",
  "  if (!bootEl || bootEl.parentNode !== document.head || bootEl.tagName !== 'SCRIPT') return;",
  '  var boot;',
  "  try { boot = JSON.parse(bootEl.textContent || '{}'); } catch (e) { return; }",
  '  bootEl.remove();',
  '  var hasOwn = Object.prototype.hasOwnProperty;',
  '',
  "  var TOKEN = String(boot.token || '');",
  "  var currentTheme = boot.mode === 'dark' ? 'dark' : 'light';",
  '  var currentState = boot.state === undefined ? null : boot.state;',
  '  var currentParams = boot.params && typeof boot.params === "object" ? boot.params : {};',
  '  var readOnly = Boolean(boot.readOnly);',
  '  var minH = Number(boot.minH) || 80;',
  '  var maxH = Number(boot.maxH) || 680;',
  '  var themeCbs = [];',
  '  var paramsCbs = [];',
  '  var lastHeight = 0;',
  '  var resizeRaf = 0;',
  '',
  '  function clone(v) {',
  '    try { return v === undefined ? null : JSON.parse(JSON.stringify(v)); } catch (e) { return null; }',
  '  }',
  '  function post(type, payload) {',
  '    try {',
  '      var msg = { type: type, token: TOKEN };',
  '      if (payload) {',
  '        for (var pk in payload) {',
  '          if (hasOwn.call(payload, pk) && pk !== "type" && pk !== "token") msg[pk] = payload[pk];',
  '        }',
  '      }',
  "      window.parent.postMessage(msg, '*');",
  '    } catch (e) {}',
  '  }',
  '  function measure() {',
  "    var root = document.getElementById('__fn_root__');",
  '    var rectH = root ? Math.ceil(root.getBoundingClientRect().height) : 0;',
  '    var scrollH = root ? Math.ceil(root.scrollHeight) : 0;',
  '    var rawH = Math.max(rectH, scrollH);',
  '    if (!rawH && document.body) rawH = Math.ceil(document.body.scrollHeight);',
  "    var overflow = rawH > maxH ? 'auto' : 'hidden';",
  '    if (document.documentElement.style.overflowY !== overflow) {',
  '      document.documentElement.style.overflowY = overflow;',
  '    }',
  '    if (document.body && document.body.style.overflowY !== overflow) {',
  '      document.body.style.overflowY = overflow;',
  '    }',
  '    var h = Math.max(minH, Math.min(maxH, rawH || minH));',
  '    if (h !== lastHeight) {',
  '      lastHeight = h;',
  "      post('fixnote:resize', { height: h });",
  '    }',
  '  }',
  '  function scheduleResize() {',
  '    if (resizeRaf) return;',
  '    resizeRaf = requestAnimationFrame(function() {',
  '      resizeRaf = 0;',
  '      measure();',
  '    });',
  '  }',
  '',
  "  window.addEventListener('message', function(ev) {",
  '    var d = ev.data;',
  "    if (!d || typeof d !== 'object' || d.token !== TOKEN) return;",
  "    if (d.type === 'fixnote:theme' && d.vars) {",
  "      currentTheme = d.mode === 'dark' ? 'dark' : 'light';",
  '      var root = document.documentElement;',
  '      root.dataset.theme = currentTheme;',
  '      root.style.colorScheme = currentTheme;',
  '      for (var k in d.vars) {',
  '        if (Object.prototype.hasOwnProperty.call(d.vars, k)) root.style.setProperty(k, d.vars[k]);',
  '      }',
  '      for (var i = 0; i < themeCbs.length; i++) {',
  '        try { themeCbs[i](currentTheme); } catch (e) {}',
  '      }',
  '    }',
  "    if (d.type === 'fixnote:params' && d.params && typeof d.params === 'object') {",
  '      currentParams = clone(d.params) || {};',
  '      for (var j = 0; j < paramsCbs.length; j++) {',
  '        try { paramsCbs[j](clone(currentParams)); } catch (e) {}',
  '      }',
  '      scheduleResize();',
  '    }',
  '  });',
  '',
  "  document.addEventListener('contextmenu', function(ev) {",
  '    ev.preventDefault();',
  "    post('fixnote:contextmenu', { x: ev.clientX, y: ev.clientY });",
  '  });',
  "  document.addEventListener('click', function(ev) {",
  "    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;",
  '    if (!a) return;',
  "    var href = String(a.getAttribute('href') || '').trim();",
  "    if (href && href.charAt(0) !== '#') ev.preventDefault();",
  '  }, true);',
  '',
  "  window.addEventListener('error', function(ev) {",
  "    post('fixnote:error', { message: String(ev.message || 'Script error').slice(0, 240) });",
  '  });',
  "  window.addEventListener('unhandledrejection', function(ev) {",
  '    var r = ev.reason;',
  "    post('fixnote:error', { message: String((r && r.message) || r || 'Unhandled rejection').slice(0, 240) });",
  '  });',
  '',
  '  var api = {',
  '    get theme() { return currentTheme; },',
  '    get readOnly() { return readOnly; },',
  '    get params() { return clone(currentParams) || {}; },',
  '    onThemeChange: function(cb) {',
  "      if (typeof cb !== 'function') return function() {};",
  '      themeCbs.push(cb);',
  '      return function() {',
  '        var idx = themeCbs.indexOf(cb);',
  '        if (idx >= 0) themeCbs.splice(idx, 1);',
  '      };',
  '    },',
  '    onParamsChange: function(cb) {',
  "      if (typeof cb !== 'function') return function() {};",
  '      paramsCbs.push(cb);',
  '      return function() {',
  '        var idx = paramsCbs.indexOf(cb);',
  '        if (idx >= 0) paramsCbs.splice(idx, 1);',
  '      };',
  '    },',
  '    getState: function(fallback) {',
  '      return currentState === null || currentState === undefined',
  '        ? (fallback === undefined ? null : clone(fallback))',
  '        : clone(currentState);',
  '    },',
  '    setState: function(next) {',
  '      var cloned = clone(next);',
  '      currentState = cloned;',
  "      if (!readOnly) post('fixnote:state', { state: cloned });",
  '    },',
  '    copy: function(text) {',
  '      if (text === undefined || text === null) return;',
  "      post('fixnote:copy', { text: String(text) });",
  '    },',
  '    toast: function(message) {',
  '      if (message === undefined || message === null) return;',
  "      post('fixnote:toast', { message: String(message) });",
  '    },',
  '    insertMarkdown: function(markdown) {',
  '      if (readOnly || !markdown) return;',
  "      post('fixnote:insert', { markdown: String(markdown) });",
  '    },',
  '    resize: scheduleResize',
  '  };',
  "  Object.defineProperty(window, 'fixnote', { value: Object.freeze(api), configurable: false, writable: false });",
  '',
  '  function runScripts(list, index) {',
  '    if (!Array.isArray(list) || index >= list.length) {',
  '      scheduleResize();',
  '      return;',
  '    }',
  '    var entry = list[index];',
  "    if (!entry || typeof entry.code !== 'string' || !entry.code.trim()) {",
  '      runScripts(list, index + 1);',
  '      return;',
  '    }',
  "    var blob = new Blob([entry.code], { type: 'text/javascript' });",
  '    var url = URL.createObjectURL(blob);',
  "    var s = document.createElement('script');",
  "    if (entry.module) s.type = 'module';",
  '    s.src = url;',
  '    var done = function() {',
  '      URL.revokeObjectURL(url);',
  '      runScripts(list, index + 1);',
  '    };',
  '    s.onload = done;',
  '    s.onerror = function() {',
  '      URL.revokeObjectURL(url);',
  "      post('fixnote:error', { message: 'Failed to execute widget script' });",
  '      runScripts(list, index + 1);',
  '    };',
  '    document.body.appendChild(s);',
  '  }',
  '',
  '  function start() {',
  "    var root = document.getElementById('__fn_root__');",
  "    if (root && typeof ResizeObserver !== 'undefined') {",
  '      new ResizeObserver(scheduleResize).observe(root);',
  '    }',
  "    if (root && typeof MutationObserver !== 'undefined') {",
  '      new MutationObserver(scheduleResize).observe(root, { childList: true, subtree: true, attributes: true });',
  '    }',
  '    runScripts(boot.scripts || [], 0);',
  '    measure();',
  '    setTimeout(measure, 120);',
  '  }',
  '',
  "  if (document.readyState === 'loading') {",
  "    document.addEventListener('DOMContentLoaded', start);",
  '  } else {',
  '    start();',
  '  }',
  "  window.addEventListener('load', scheduleResize);",
  '})();',
].join('\n')

/** SHA-256 CSP source expression for `APP_BOOTSTRAP_SCRIPT` (verified against `_headers` & `tauri.conf.json`). */
export const APP_BOOTSTRAP_HASH = "'sha256-y9+fOfgcOV1hVZJAeBuXJPlKGh1OC7IWL/hsDcuoQcw='"

/**
 * Hardened zero-network CSP embedded as the very first tag in every `fixnote-app` `srcdoc`.
 * Compatible with strict host CSP (no `'unsafe-inline'` scripts): only the exact hashed bootstrap
 * script and opaque-origin `blob:` scripts it spawns may execute.
 */
export const APP_SANDBOX_CSP = [
  "default-src 'none'",
  `script-src ${APP_BOOTSTRAP_HASH} blob:`,
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "media-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ')

/**
 * Static HTML/CSS/SVG CSP: allows ONLY our SHA-256-hashed bootstrap script (for auto-height and
 * theme updates) and omits `blob:` so user scripts can never run.
 */
export const APP_STATIC_SANDBOX_CSP = [
  "default-src 'none'",
  `script-src ${APP_BOOTSTRAP_HASH}`,
  "style-src 'unsafe-inline'",
  'img-src data:',
  'font-src data:',
  "connect-src 'none'",
  "media-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ')

export interface FixnoteThemeSnapshot {
  mode: 'light' | 'dark'
  vars: Record<string, string>
}

const FALLBACK_LIGHT: Record<string, string> = {
  '--fn-bg': '#ffffff',
  '--fn-bg-subtle': '#f5f3f0',
  '--fn-fg': '#211f1c',
  '--fn-fg-muted': '#726e6a',
  '--fn-border': '#e5e3df',
  '--fn-input': '#e1dfdc',
  '--fn-accent': '#ec6100',
  '--fn-accent-fg': '#fdfcfb',
  '--fn-success': '#1d7d3e',
  '--fn-danger': '#df2225',
  '--fn-highlight': '#feed8c',
  '--fn-chart-1': '#ec6100',
  '--fn-chart-2': '#22a355',
  '--fn-chart-3': '#7c5cf6',
  '--fn-chart-4': '#14beaf',
  '--fn-chart-5': '#ec4870',
  '--fn-radius': '10px',
  '--fn-font':
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, Helvetica, Arial, sans-serif",
  '--fn-mono': "ui-monospace, 'SF Mono', 'Cascadia Code', Menlo, Consolas, monospace",
}

const FALLBACK_DARK: Record<string, string> = {
  ...FALLBACK_LIGHT,
  '--fn-bg': '#1d1b1a',
  '--fn-bg-subtle': '#232120',
  '--fn-fg': '#ebe9e6',
  '--fn-fg-muted': '#9b9894',
  '--fn-border': '#2f2d2c',
  '--fn-input': '#353230',
  '--fn-accent': '#f67f2f',
  '--fn-accent-fg': '#fdfcfb',
  '--fn-success': '#62c37a',
  '--fn-danger': '#f14d4c',
  '--fn-highlight': '#756208',
  '--fn-chart-1': '#f67f2f',
}

const CSS_MAP: ReadonlyArray<readonly [target: string, source: string]> = [
  ['--fn-bg', '--card'],
  ['--fn-bg-subtle', '--muted'],
  ['--fn-fg', '--foreground'],
  ['--fn-fg-muted', '--muted-foreground'],
  ['--fn-border', '--border'],
  ['--fn-input', '--input'],
  ['--fn-accent', '--brand'],
  ['--fn-accent-fg', '--brand-foreground'],
  ['--fn-success', '--success'],
  ['--fn-danger', '--destructive'],
  ['--fn-highlight', '--highlight'],
  ['--fn-chart-1', '--brand'],
  ['--fn-chart-2', '--collab-green-solid'],
  ['--fn-chart-3', '--collab-violet-solid'],
  ['--fn-chart-4', '--collab-teal-solid'],
  ['--fn-chart-5', '--collab-rose-solid'],
]

/** Reads current Fixnote Light/Dark design tokens from `<html>` so widgets match the app live. */
export function readFixnoteTheme(): FixnoteThemeSnapshot {
  if (typeof document === 'undefined') return { mode: 'light', vars: { ...FALLBACK_LIGHT } }
  const root = document.documentElement
  const dark = root.classList.contains('dark')
  const mode: 'light' | 'dark' = dark ? 'dark' : 'light'
  const base = dark ? FALLBACK_DARK : FALLBACK_LIGHT
  const vars: Record<string, string> = { ...base }
  try {
    const computed = getComputedStyle(root)
    for (const [target, source] of CSS_MAP) {
      const val = computed.getPropertyValue(source).trim()
      if (val) vars[target] = val
    }
  } catch {
    // Use calibrated fallback tokens in non-DOM test environments.
  }
  return { mode, vars }
}

type ThemeListener = (snapshot: FixnoteThemeSnapshot) => void
const themeListeners = new Set<ThemeListener>()
let themeObserver: MutationObserver | null = null

/** Shares one MutationObserver on `<html>` across all mounted app widgets on the page. */
export function subscribeFixnoteTheme(listener: ThemeListener): () => void {
  themeListeners.add(listener)
  if (
    !themeObserver &&
    typeof document !== 'undefined' &&
    typeof MutationObserver !== 'undefined'
  ) {
    themeObserver = new MutationObserver(() => {
      const snap = readFixnoteTheme()
      for (const cb of themeListeners) cb(snap)
    })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-font'],
    })
  }
  return () => {
    themeListeners.delete(listener)
    if (themeListeners.size === 0 && themeObserver) {
      themeObserver.disconnect()
      themeObserver = null
    }
  }
}

function cssVarBlock(vars: Record<string, string>): string {
  return Object.entries(vars)
    .map(([k, v]) => `${k}:${v.replace(/[;{}<>]/g, '')};`)
    .join('')
}

/**
 * Fixnote Micro-Kit in `@layer base` (zero specificity friction): standard HTML elements look like
 * native Fixnote controls in both Light and Dark modes, while author CSS overrides them effortlessly.
 */
const BASE_KIT_CSS = `
@layer base {
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    overflow-x: hidden;
    overflow-y: hidden;
    background: var(--fn-bg);
    color: var(--fn-fg);
    font-family: var(--fn-font);
    font-size: 14px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
    text-rendering: optimizeLegibility;
    font-variant-numeric: tabular-nums;
  }
  #__fn_root__ { padding: 18px 20px; }
  h1, h2, h3, h4 { margin: 0 0 8px; font-weight: 600; letter-spacing: -0.015em; line-height: 1.3; }
  h1 { font-size: 17px; }
  h2 { font-size: 15px; }
  h3 { font-size: 14px; }
  p { margin: 0 0 8px; color: var(--fn-fg); }
  a { color: var(--fn-accent); text-decoration: none; }
  hr { border: 0; border-top: 1px solid var(--fn-border); margin: 14px 0; }
  code, pre { font-family: var(--fn-mono); font-size: 12.5px; }
  button {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    height: 32px; padding: 0 12px; border-radius: 8px;
    border: 1px solid var(--fn-border); background: var(--fn-bg); color: var(--fn-fg);
    font: 500 13px/1 var(--fn-font); cursor: pointer;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, transform 80ms ease;
  }
  button:hover { background: var(--fn-bg-subtle); }
  button:active { transform: scale(0.985); }
  button:disabled { opacity: 0.45; cursor: not-allowed; transform: none; }
  button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--fn-accent) 45%, transparent); outline-offset: 1px;
  }
  input:not([type="checkbox"]):not([type="radio"]):not([type="range"]), select, textarea {
    width: 100%; padding: 6px 10px; border-radius: 8px;
    border: 1px solid var(--fn-input); background: var(--fn-bg); color: var(--fn-fg);
    font: 400 13.5px/1.4 var(--fn-font);
    transition: border-color 120ms ease;
  }
  input:not([type="checkbox"]):not([type="radio"]):not([type="range"]), select { height: 32px; }
  input[type="range"] {
    -webkit-appearance: none; appearance: none;
    width: 100%; height: 6px; border-radius: 999px;
    background: var(--fn-border); cursor: pointer; outline: none; margin: 6px 0;
  }
  input[type="range"]::-webkit-slider-thumb {
    -webkit-appearance: none; appearance: none;
    width: 16px; height: 16px; border-radius: 50%;
    background: var(--fn-accent); border: 2px solid var(--fn-bg);
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.22);
    transition: transform 100ms ease;
  }
  input[type="range"]::-webkit-slider-thumb:hover { transform: scale(1.1); }
  input[type="range"]::-moz-range-thumb {
    width: 16px; height: 16px; border-radius: 50%;
    background: var(--fn-accent); border: 2px solid var(--fn-bg);
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.22);
  }
  input[type="checkbox"], input[type="radio"] { accent-color: var(--fn-accent); cursor: pointer; }
  progress { width: 100%; height: 6px; accent-color: var(--fn-accent); border-radius: 999px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 8px 10px; text-align: left; border-bottom: 1px solid var(--fn-border); }
  th { font-size: 11.5px; font-weight: 500; color: var(--fn-fg-muted); }
  tr:last-child td { border-bottom: 0; }
  .fn-stack { display: flex; flex-direction: column; gap: 14px; }
  .fn-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .fn-grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); }
  .fn-card {
    background: var(--fn-bg-subtle); border: 1px solid var(--fn-border);
    border-radius: var(--fn-radius); padding: 12px 14px;
  }
  .fn-stat {
    display: flex; flex-direction: column; gap: 4px;
    background: var(--fn-bg-subtle); border: 1px solid color-mix(in srgb, var(--fn-border) 75%, transparent);
    border-radius: var(--fn-radius); padding: 11px 13px;
  }
  .fn-stat strong { font-weight: 600; letter-spacing: -0.02em; line-height: 1.2; }
  .fn-field { display: flex; flex-direction: column; gap: 5px; font-size: 12.5px; color: var(--fn-fg-muted); }
  .fn-field strong { color: var(--fn-fg); font-weight: 600; }
  .fn-muted { color: var(--fn-fg-muted); font-size: 12px; }
  .fn-badge {
    display: inline-flex; align-items: center; gap: 4px;
    padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 500;
    background: var(--fn-bg-subtle); color: var(--fn-fg-muted); border: 1px solid var(--fn-border);
  }
  .fn-btn-primary {
    background: var(--fn-accent); color: var(--fn-accent-fg); border-color: transparent;
  }
  .fn-btn-primary:hover { background: color-mix(in srgb, var(--fn-accent) 90%, black); }
  .fn-btn-ghost { background: transparent; border-color: transparent; color: var(--fn-fg-muted); }
  .fn-btn-ghost:hover { background: var(--fn-bg-subtle); color: var(--fn-fg); }
  .fn-btn-danger { color: var(--fn-danger); border-color: var(--fn-border); background: transparent; }
  .fn-tabs {
    display: inline-flex; gap: 2px; padding: 3px; border-radius: 9px;
    background: var(--fn-bg-subtle); border: 1px solid var(--fn-border);
  }
  .fn-tab { height: 26px; padding: 0 11px; border: 0; background: transparent; color: var(--fn-fg-muted); font-size: 12.5px; border-radius: 6px; }
  .fn-tab:hover { color: var(--fn-fg); background: transparent; }
  .fn-tab[aria-selected="true"], .fn-tab.active { background: var(--fn-bg); color: var(--fn-fg); box-shadow: 0 1px 2px rgb(0 0 0 / 0.08); }
  .fn-bar { width: 100%; height: 6px; border-radius: 999px; background: var(--fn-bg-subtle); overflow: hidden; }
  .fn-bar-fill { height: 100%; border-radius: 999px; background: var(--fn-accent); transition: width 180ms ease; }
}
`

const CUSTOM_BASE_CSS = `
@layer base {
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; overflow-x: hidden; overflow-y: hidden; }
}
`

const DANGEROUS_META_RE = /<\s*(?:meta|base)\b[^>]*>/gi

const SCRIPT_TAG_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
const TYPE_ATTR_RE = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i
const SRC_ATTR_RE = /\bsrc\s*=/i
const JS_MIME_TYPES = new Set([
  '',
  'text/javascript',
  'application/javascript',
  'text/ecmascript',
  'application/ecmascript',
  'module',
])

/**
 * Extracts executable JS `<script>` tags from widget HTML so the hashed bootstrap script can run
 * them via same-origin `blob:` URLs under strict CSP without `'unsafe-inline'`. Non-JS data blocks
 * (like `type="application/json"`) stay in the DOM untouched; external `src=` scripts are stripped.
 */
export function extractWidgetScripts(html: string): {
  markup: string
  scripts: Array<{ code: string; module: boolean }>
} {
  const scripts: Array<{ code: string; module: boolean }> = []
  const markup = html.replace(SCRIPT_TAG_RE, (full, attrs: string, body: string) => {
    const typeMatch = TYPE_ATTR_RE.exec(attrs)
    const mime = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').trim().toLowerCase()
    if (!JS_MIME_TYPES.has(mime)) return full
    if (SRC_ATTR_RE.test(attrs)) return ''
    if (body.trim()) scripts.push({ code: body, module: mime === 'module' })
    return ''
  })
  return { markup, scripts }
}

function escapeJsonScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

export interface BuildSandboxOptions {
  code: string
  themeMode: AppThemeMode
  theme: FixnoteThemeSnapshot
  token: string
  readOnly: boolean
  expanded?: boolean
  /** Pure HTML/CSS/SVG widget: omits bootstrap/blob scripts so it runs under `sandbox=""`. */
  staticMode?: boolean
}

/**
 * Builds the complete sandboxed HTML document for `<iframe srcdoc>`.
 * Redacts any protected fragment references and enforces `MAX_APP_CODE_BYTES`.
 */
export function buildAppSrcdoc(
  opts: BuildSandboxOptions,
): { ok: true; html: string } | { ok: false; reason: 'tooLarge' } {
  const safeCode = redactProtectedReferences(opts.code)
  if (new TextEncoder().encode(safeCode).byteLength > MAX_APP_CODE_BYTES) {
    return { ok: false, reason: 'tooLarge' }
  }
  const parsedState = extractAppState(safeCode)
  const parsedParams = extractAppParams(safeCode)
  const stripped = stripAppStateTag(safeCode).replace(DANGEROUS_META_RE, '')
  const { markup, scripts } = extractWidgetScripts(stripped)
  const minH = APP_MIN_HEIGHT
  const maxH = opts.expanded ? 4000 : APP_MAX_HEIGHT
  const baseCss = opts.themeMode === 'custom' ? CUSTOM_BASE_CSS : BASE_KIT_CSS

  if (opts.staticMode) {
    const bootPayload = escapeJsonScript({
      token: opts.token,
      mode: opts.theme.mode,
      state: null,
      params: {},
      readOnly: true,
      minH,
      maxH,
      scripts: [],
    })
    const html = `<!doctype html>
<html data-theme="${opts.theme.mode}">
<head>
<meta http-equiv="Content-Security-Policy" content="${APP_STATIC_SANDBOX_CSP}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style id="__fn_vars__">:root{color-scheme:${opts.theme.mode};${cssVarBlock(opts.theme.vars)}}</style>
<style>${baseCss}</style>
<script type="application/json" id="__fn_boot__">${bootPayload}</script>
</head>
<body><div id="__fn_root__">${markup}</div><script>${APP_BOOTSTRAP_SCRIPT}</script></body>
</html>`
    return { ok: true, html }
  }

  const bootPayload = escapeJsonScript({
    token: opts.token,
    mode: opts.theme.mode,
    state: parsedState ? parsedState.value : null,
    params: parsedParams ? parsedParams.values : {},
    readOnly: opts.readOnly,
    minH,
    maxH,
    scripts,
  })

  // Note: the CSP meta MUST be the very first tag inside <head>.
  // `#__fn_boot__` lives in <head> before user markup so user HTML can never shadow its id.
  const html = `<!doctype html>
<html data-theme="${opts.theme.mode}">
<head>
<meta http-equiv="Content-Security-Policy" content="${APP_SANDBOX_CSP}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style id="__fn_vars__">:root{color-scheme:${opts.theme.mode};${cssVarBlock(opts.theme.vars)}}</style>
<style>${baseCss}</style>
<script type="application/json" id="__fn_boot__">${bootPayload}</script>
</head>
<body><div id="__fn_root__">${markup}</div><script>${APP_BOOTSTRAP_SCRIPT}</script></body>
</html>`

  return { ok: true, html }
}

/** Stable SHA-256 hex digest of executable app code (excluding `#fixnote-state`) for click-to-run trust. */
export async function hashAppCode(code: string): Promise<string> {
  const normalized = stripAppStateTag(code)
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized))
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
    } catch {
      // Fallback below when subtle crypto is unavailable.
    }
  }
  let h1 = 0x811c9dc5
  let h2 = 0x811c9dc5
  for (let i = 0; i < normalized.length; i++) {
    const c = normalized.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul(h2 ^ (c + i), 0x01000193)
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

/** Persistent LRU cache of explicitly approved executable code hashes (shared notes / public links). */
const APPROVED_STORAGE_KEY = 'fixnote.approvedApps'
const APPROVED_MAX = 200
const approvedHashes = new Set<string>()
let loadedApproved = false

function ensureApprovedLoaded(): void {
  if (loadedApproved) return
  loadedApproved = true
  try {
    if (typeof localStorage === 'undefined') return
    const raw = localStorage.getItem(APPROVED_STORAGE_KEY)
    if (!raw) return
    const list: unknown = JSON.parse(raw)
    if (Array.isArray(list)) {
      for (const item of list) {
        if (typeof item === 'string' && item) approvedHashes.add(item)
      }
    }
  } catch {
    // Storage unavailable (private mode or SSR).
  }
}

export function isAppHashApproved(hash: string): boolean {
  ensureApprovedLoaded()
  return approvedHashes.has(hash)
}

export function approveAppHash(hash: string): void {
  ensureApprovedLoaded()
  approvedHashes.delete(hash)
  approvedHashes.add(hash)
  while (approvedHashes.size > APPROVED_MAX) {
    const oldest = approvedHashes.values().next().value
    if (oldest === undefined) break
    approvedHashes.delete(oldest)
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(APPROVED_STORAGE_KEY, JSON.stringify([...approvedHashes]))
    }
  } catch {
    // Ignore storage quota errors.
  }
}

/** Generates an unguessable per-iframe postMessage token. */
export function newSandboxToken(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

export type AppHostMessage =
  | { type: 'fixnote:resize'; height: number }
  | { type: 'fixnote:state'; state: unknown }
  | { type: 'fixnote:copy'; text: string }
  | { type: 'fixnote:toast'; message: string }
  | { type: 'fixnote:insert'; markdown: string }
  | { type: 'fixnote:error'; message: string }
  | { type: 'fixnote:contextmenu'; x: number; y: number }

/** Validates an incoming postMessage event against the exact iframe window and instance token. */
export function parseAppHostMessage(
  event: MessageEvent,
  expectedWindow: Window | null,
  expectedToken: string,
): AppHostMessage | null {
  if (!expectedWindow || event.source !== expectedWindow) return null
  if (event.origin && event.origin !== 'null') return null
  const data = event.data as Record<string, unknown> | null
  if (!data || typeof data !== 'object' || data.token !== expectedToken) return null
  switch (data.type) {
    case 'fixnote:resize':
      if (typeof data.height === 'number' && Number.isFinite(data.height)) {
        return { type: 'fixnote:resize', height: data.height }
      }
      return null
    case 'fixnote:state':
      return { type: 'fixnote:state', state: data.state }
    case 'fixnote:copy':
      if (typeof data.text === 'string') return { type: 'fixnote:copy', text: data.text }
      return null
    case 'fixnote:toast':
      if (typeof data.message === 'string') return { type: 'fixnote:toast', message: data.message }
      return null
    case 'fixnote:insert':
      if (typeof data.markdown === 'string')
        return { type: 'fixnote:insert', markdown: data.markdown }
      return null
    case 'fixnote:error':
      if (typeof data.message === 'string') return { type: 'fixnote:error', message: data.message }
      return null
    case 'fixnote:contextmenu':
      if (
        typeof data.x === 'number' &&
        Number.isFinite(data.x) &&
        typeof data.y === 'number' &&
        Number.isFinite(data.y)
      ) {
        return { type: 'fixnote:contextmenu', x: data.x, y: data.y }
      }
      return null
    default:
      return null
  }
}
