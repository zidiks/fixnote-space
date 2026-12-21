/**
 * Interactive HTML/CSS/JS mini-apps embedded in Markdown notes as ` ```fixnote-app ... ` fenced
 * blocks. Pure parsing, metadata, state serialization, and validation helpers (no DOM/React).
 */

export type AppThemeMode = 'auto' | 'custom'

export interface AppBlockMeta {
  /** Human-readable card title (also indexed by search and shown in MCP outlines). */
  title: string
  /** `auto`: inherits Fixnote's Light/Dark tokens + base component styles; `custom`: blank canvas. */
  theme: AppThemeMode
  /** Initial height hint in px, or `null` for automatic ResizeObserver sizing. */
  height: number | null
  /** Optional short description indexed by search / shown in MCP summaries. */
  description: string
}

/** Language identifier on the Markdown code fence. */
export const APP_FENCE_LANG = 'fixnote-app'
/** Maximum size of a single app block's source code (128 KB). */
export const MAX_APP_CODE_BYTES = 128 * 1024
/** Maximum serialized JSON state persisted inside `#fixnote-state` (64 KB). */
export const MAX_APP_STATE_BYTES = 64 * 1024
/** Maximum nesting depth of JSON state to prevent stack/DoS abuse. */
export const MAX_APP_STATE_DEPTH = 16
/** Inline iframe height clamp in px. */
export const APP_MIN_HEIGHT = 80
export const APP_MAX_HEIGHT = 680

/** Matches a complete `` ```fixnote-app ... ``` `` or `~~~fixnote-app ... ~~~` block. */
export const APP_FENCE_RE =
  /^(`{3,}|~{3,})[ \t]*fixnote-app(?:[ \t]+([^\r\n]*))?[ \t]*\r?\n([\s\S]*?)^\1+[ \t]*\r?$/gm

/** Returns true when a codeBlock's `language` attribute marks an interactive `fixnote-app` block. */
export function isAppFenceLanguage(language: string | null | undefined): boolean {
  return Boolean(language && /^fixnote-app(?:\s|$)/i.test(language.trim()))
}

const ATTR_RE = /([a-zA-Z][\w-]*)\s*=\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s"']+))/g

const STATE_SCRIPT_RE =
  /<script(?:\s+(?:id\s*=\s*["']fixnote-state["']\s+type\s*=\s*["']application\/json["']|type\s*=\s*["']application\/json["']\s+id\s*=\s*["']fixnote-state["']))\s*>([\s\S]*?)<\/script>/i

const PARAMS_SCRIPT_RE =
  /<script(?:\s+(?:id\s*=\s*["']fixnote-params["']\s+type\s*=\s*["']application\/json["']|type\s*=\s*["']application\/json["']\s+id\s*=\s*["']fixnote-params["']))\s*>([\s\S]*?)<\/script>/i

export type AppParamType = 'string' | 'number' | 'boolean' | 'select' | 'color'

export interface AppParamField {
  key: string
  label: string
  type: AppParamType
  value: string | number | boolean
  options?: string[]
  min?: number
  max?: number
  step?: number
}

/** Parses fence info attributes after `fixnote-app` (e.g. `title="Budget" theme="custom" height="320"`). */
export function parseAppFenceInfo(raw: string): AppBlockMeta {
  const attrs: Record<string, string> = {}
  const trimmed = raw.trim()
  // Allow both `fixnote-app title="..."` and just `title="..."`.
  const rest = trimmed.startsWith(APP_FENCE_LANG)
    ? trimmed.slice(APP_FENCE_LANG.length).trim()
    : trimmed

  for (const m of rest.matchAll(ATTR_RE)) {
    const key = (m[1] ?? '').toLowerCase()
    const val = (m[2] ?? m[3] ?? m[4] ?? '').replace(/\\(["'\\])/g, '$1')
    if (key) attrs[key] = val
  }

  const title = (attrs.title ?? '').trim().slice(0, 120)
  const theme: AppThemeMode =
    attrs.theme === 'custom' || attrs.style === 'custom' ? 'custom' : 'auto'
  const parsedHeight = attrs.height && attrs.height !== 'auto' ? Number(attrs.height) : Number.NaN
  const height =
    Number.isFinite(parsedHeight) && parsedHeight >= APP_MIN_HEIGHT
      ? Math.round(Math.min(APP_MAX_HEIGHT, parsedHeight))
      : null
  const description = (attrs.description ?? attrs.desc ?? '').trim().slice(0, 240)

  return { title, theme, height, description }
}

function escapeAttr(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ').trim()
}

/** Serializes metadata back into a Markdown fence info string (`fixnote-app title="..."`). */
export function formatAppFenceInfo(meta: Partial<AppBlockMeta>): string {
  const parts = [APP_FENCE_LANG]
  const title = meta.title?.trim()
  if (title) parts.push(`title="${escapeAttr(title)}"`)
  if (meta.theme === 'custom') parts.push('theme="custom"')
  if (typeof meta.height === 'number' && Number.isFinite(meta.height) && meta.height > 0) {
    parts.push(
      `height="${Math.round(Math.max(APP_MIN_HEIGHT, Math.min(APP_MAX_HEIGHT, meta.height)))}"`,
    )
  }
  const desc = meta.description?.trim()
  if (desc) parts.push(`description="${escapeAttr(desc)}"`)
  return parts.join(' ')
}

/** Picks a fence marker (at least 3 backticks) that never collides with backticks inside `code`. */
export function appFenceMarker(code: string): string {
  let max = 2
  for (const m of code.matchAll(/`{3,}/g)) {
    if (m[0].length > max) max = m[0].length
  }
  return '`'.repeat(max + 1)
}

/** Formats a complete Markdown `fixnote-app` fenced block. */
export function formatAppBlockMarkdown(meta: Partial<AppBlockMeta>, code: string): string {
  const body = code.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  const fence = appFenceMarker(body)
  const info = formatAppFenceInfo(meta)
  return body ? `${fence}${info}\n${body}\n${fence}` : `${fence}${info}\n${fence}`
}

/** Returns true when `value` is a plain JSON-safe value within `MAX_APP_STATE_DEPTH`. */
export function validateAppState(value: unknown, depth = 0): boolean {
  if (depth > MAX_APP_STATE_DEPTH) return false
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every((item) => validateAppState(item, depth + 1))
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return false
      if (v !== undefined && !validateAppState(v, depth + 1)) return false
    }
    return true
  }
  return false
}

/** Escapes `<` sequences inside JSON so serialized state can never close `<script>`. */
export function serializeAppStateJson(value: unknown): string | null {
  if (!validateAppState(value)) return null
  let json: string
  try {
    json = JSON.stringify(value)
  } catch {
    return null
  }
  if (typeof json !== 'string') return null
  const safe = json
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
  if (new TextEncoder().encode(safe).byteLength > MAX_APP_STATE_BYTES) return null
  return safe
}

/** Extracts parsed JSON from `<script type="application/json" id="fixnote-state">…</script>`. */
export function extractAppState(code: string): { raw: string; value: unknown } | null {
  const m = STATE_SCRIPT_RE.exec(code)
  if (!m?.[1]) return null
  const raw = m[1].trim()
  if (!raw || new TextEncoder().encode(raw).byteLength > MAX_APP_STATE_BYTES) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (!validateAppState(value)) return null
    return { raw, value }
  } catch {
    return null
  }
}

/**
 * Replaces (or appends) `<script type="application/json" id="fixnote-state">…</script>` inside
 * `code`. Returns `null` when `nextState` fails JSON validation or size/depth limits.
 */
export function replaceAppState(code: string, nextState: unknown): string | null {
  const safe = serializeAppStateJson(nextState)
  if (safe === null) return null
  const tag = `<script type="application/json" id="fixnote-state">${safe}</script>`
  if (STATE_SCRIPT_RE.test(code)) {
    return code.replace(STATE_SCRIPT_RE, () => tag)
  }
  const trimmed = code.replace(/\s+$/, '')
  return trimmed ? `${trimmed}\n${tag}` : tag
}

/** Removes the persisted `#fixnote-state` block (used by "Reset state"). */
export function clearAppState(code: string): string {
  return code
    .replace(STATE_SCRIPT_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()
}

/** Removes `#fixnote-state` and `#fixnote-params` when hashing or comparing executable app code. */
export function stripAppStateTag(code: string): string {
  return code.replace(STATE_SCRIPT_RE, '').replace(PARAMS_SCRIPT_RE, '').trim()
}

/** Extracts declarative widget parameters from `<script type="application/json" id="fixnote-params">`. */
export function extractAppParams(code: string): {
  fields: AppParamField[]
  values: Record<string, string | number | boolean>
} | null {
  const m = PARAMS_SCRIPT_RE.exec(code)
  if (!m?.[1]) return null
  const raw = m[1].trim()
  if (!raw || new TextEncoder().encode(raw).byteLength > MAX_APP_STATE_BYTES) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null

  const fields: AppParamField[] = []
  const values: Record<string, string | number | boolean> = {}

  for (const [key, entry] of Object.entries(parsed as Record<string, unknown>)) {
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    if (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') {
      const type: AppParamType =
        typeof entry === 'boolean' ? 'boolean' : typeof entry === 'number' ? 'number' : 'string'
      fields.push({ key, label: key, type, value: entry })
      values[key] = entry
      continue
    }
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const rec = entry as Record<string, unknown>
      const val = rec.value
      if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') continue
      const options = Array.isArray(rec.options)
        ? rec.options.filter((o): o is string => typeof o === 'string')
        : undefined
      let type: AppParamType =
        typeof val === 'boolean' ? 'boolean' : typeof val === 'number' ? 'number' : 'string'
      if (
        rec.type === 'string' ||
        rec.type === 'number' ||
        rec.type === 'boolean' ||
        rec.type === 'select' ||
        rec.type === 'color'
      ) {
        type = rec.type
      } else if (options?.length) {
        type = 'select'
      }
      fields.push({
        key,
        label: typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : key,
        type,
        value: val,
        ...(options?.length ? { options } : {}),
        ...(typeof rec.min === 'number' && Number.isFinite(rec.min) ? { min: rec.min } : {}),
        ...(typeof rec.max === 'number' && Number.isFinite(rec.max) ? { max: rec.max } : {}),
        ...(typeof rec.step === 'number' && Number.isFinite(rec.step) ? { step: rec.step } : {}),
      })
      values[key] = val
    }
  }
  return fields.length ? { fields, values } : null
}

/** Updates parameter values inside `<script type="application/json" id="fixnote-params">`. */
export function replaceAppParams(
  code: string,
  nextValues: Record<string, string | number | boolean>,
): string | null {
  const m = PARAMS_SCRIPT_RE.exec(code)
  if (!m?.[1]) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(m[1].trim())
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const updated: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(parsed as Record<string, unknown>)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    if (!(key in nextValues)) {
      updated[key] = entry
      continue
    }
    const nextVal = nextValues[key]
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      updated[key] = { ...(entry as Record<string, unknown>), value: nextVal }
    } else {
      updated[key] = nextVal
    }
  }
  const safe = serializeAppStateJson(updated)
  if (safe === null) return null
  const tag = `<script type="application/json" id="fixnote-params">${safe}</script>`
  return code.replace(PARAMS_SCRIPT_RE, () => tag)
}

/**
 * Short plain-text summary for a `fixnote-app` block (used in FTS, embeddings, and card previews)
 * so raw HTML/CSS/JS never pollutes search or triggers false semantic matches.
 */
export function appBlockPlainSummary(infoRaw: string, forCard = false): string {
  const meta = parseAppFenceInfo(infoRaw)
  const label = meta.title || 'Interactive app'
  const prefix = forCard ? '⚡ ' : ''
  return meta.description ? `${prefix}${label} — ${meta.description}` : `${prefix}${label}`
}

/** Replaces all `fixnote-app` fenced blocks in Markdown with compact plain-text summaries. */
export function summarizeAppBlocks(markdown: string, forCard = false): string {
  if (!markdown.includes(APP_FENCE_LANG)) return markdown
  return markdown.replace(APP_FENCE_RE, (_full, _fence, info: string | undefined) =>
    appBlockPlainSummary(info ?? '', forCard),
  )
}

// ── Static safety classifier for auto-run vs click-to-run gating ─────────────

export type AppSafetyTier = 'static' | 'safe-script' | 'untrusted'

export type AppSafetyReason =
  | 'dangerousTag'
  | 'externalUrl'
  | 'largeCode'
  | 'dynamicCode'
  | 'navigation'
  | 'heavyLoop'
  | 'insertMarkdown'

export interface AppSafetyResult {
  tier: AppSafetyTier
  /** Harmless widgets render immediately in shared notes without an extra Run click. */
  autoRunShared: boolean
  /** Only pure static HTML/CSS/SVG widgets auto-run on public share links. */
  autoRunPublic: boolean
  reasons: AppSafetyReason[]
}

const STATIC_MAX_BYTES = 48 * 1024
const SAFE_SCRIPT_MAX_BYTES = 24 * 1024
const SAFE_SCRIPT_MAX_LINE_CHARS = 600

const SAFETY_SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
const SAFETY_TYPE_RE = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i
const SAFETY_JS_MIMES = new Set([
  '',
  'text/javascript',
  'application/javascript',
  'text/ecmascript',
  'application/ecmascript',
  'module',
])

const DANGEROUS_TAG_RE =
  /<\s*(?:meta|base|iframe|frame|frameset|object|embed|applet|link|form|portal|foreignobject)\b/i
const INLINE_HANDLER_RE = /[\s/]on[a-z]{2,}\s*=/i
const EXTERNAL_URL_RE =
  /\b(?:https?:|ftp:|ws:|wss:|javascript:|vbscript:)|(?:^|[\s"'(=])\/\/[a-z0-9.-]|data\s*:\s*(?:text\/html|image\/svg\+xml)|@import\b|url\(\s*["']?(?!#)/i
const DYNAMIC_CODE_RE =
  /\\x[0-9a-f]{2}|\\u[0-9a-f]{4}|\\u\{[0-9a-f]+\}|\b(?:eval|Function|atob|fromCharCode|Blob|createObjectURL|Worker|SharedWorker|WebAssembly|Proxy|Reflect|__proto__|constructor|prototype)\b|\bimport\s*\(/
const NAVIGATION_OR_INJECT_RE =
  /\b(?:location|fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|navigator|globalThis)\b|\bwindow\s*\.\s*open\b|\bwindow\s*\[|\bdocument\s*\[|\bdocument\s*\.\s*(?:write|writeln)\b|\b(?:outerHTML|insertAdjacentHTML)\b|\b(?:top|parent|frames)\s*[.[]/
const HEAVY_LOOP_RE =
  /\b(?:while|do)\s*[({]|\bsetInterval\b|\brequestAnimationFrame\b|\bwebgl2?\b|\bfor\s*\(\s*;/i
const INSERT_MD_RE = /\binsertMarkdown\b/

/**
 * Classifies a `fixnote-app` widget statically (fail-closed) so harmless visuals and simple
 * interactive calculators/trackers render immediately, while complex, obfuscated, external-link,
 * timer/loop, or note-mutating widgets prompt the user before running.
 */
export function analyzeAppSafety(code: string): AppSafetyResult {
  const exec = stripAppStateTag(code)
  const reasons = new Set<AppSafetyReason>()
  const bytes = new TextEncoder().encode(exec).byteLength

  if (DANGEROUS_TAG_RE.test(exec) || INLINE_HANDLER_RE.test(exec)) {
    reasons.add('dangerousTag')
  }

  // Separate executable JS scripts from HTML/CSS markup.
  const scripts: string[] = []
  let hasExternalScriptSrc = false
  const markupOnly = exec.replace(SAFETY_SCRIPT_RE, (full, attrs: string, body: string) => {
    const m = SAFETY_TYPE_RE.exec(attrs)
    const rawMime = (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim().toLowerCase()
    const mime = (rawMime.split(';')[0] ?? '').trim()
    if (!SAFETY_JS_MIMES.has(mime)) return full
    if (/\bsrc\s*=/i.test(attrs)) hasExternalScriptSrc = true
    if (body.trim()) scripts.push(body)
    return ''
  })

  // Fail closed on any residual <script tag (unclosed, malformed, or non-JS script type).
  if (/<script\b/i.test(markupOnly)) {
    reasons.add('dangerousTag')
  }

  if (hasExternalScriptSrc || EXTERNAL_URL_RE.test(markupOnly)) {
    reasons.add('externalUrl')
  }

  if (scripts.length === 0) {
    if (bytes > STATIC_MAX_BYTES) reasons.add('largeCode')
    if (reasons.size === 0) {
      return { tier: 'static', autoRunShared: true, autoRunPublic: true, reasons: [] }
    }
    return { tier: 'untrusted', autoRunShared: false, autoRunPublic: false, reasons: [...reasons] }
  }

  const joinedScripts = scripts.join('\n')
  if (bytes > SAFE_SCRIPT_MAX_BYTES) reasons.add('largeCode')
  for (const line of joinedScripts.split(/\r?\n/)) {
    if (line.length > SAFE_SCRIPT_MAX_LINE_CHARS) {
      reasons.add('largeCode')
      break
    }
  }
  if (EXTERNAL_URL_RE.test(joinedScripts)) reasons.add('externalUrl')
  if (DYNAMIC_CODE_RE.test(joinedScripts)) reasons.add('dynamicCode')
  if (NAVIGATION_OR_INJECT_RE.test(joinedScripts)) reasons.add('navigation')
  if (HEAVY_LOOP_RE.test(joinedScripts)) reasons.add('heavyLoop')
  if (INSERT_MD_RE.test(joinedScripts)) reasons.add('insertMarkdown')

  // Security policy: only pure-HTML static widgets auto-run; any executable JS requires click-to-run.
  if (reasons.size === 0) {
    return { tier: 'safe-script', autoRunShared: false, autoRunPublic: false, reasons: [] }
  }
  return { tier: 'untrusted', autoRunShared: false, autoRunPublic: false, reasons: [...reasons] }
}

/** Starter template inserted via `/app` in the editor SlashMenu. */
export const STARTER_APP_TITLE = 'Quick Calculator'
export const STARTER_APP_CODE = `<div class="fn-stack">
  <div class="fn-row" style="justify-content: space-between; align-items: baseline;">
    <strong style="font-size: 15px;">Quick Calculator</strong>
    <span class="fn-badge" id="count">0 saved</span>
  </div>
  <div class="fn-grid" style="grid-template-columns: 1fr 1fr;">
    <label class="fn-field">
      <span>Price ($)</span>
      <input id="price" type="number" min="0" step="1" value="12" />
    </label>
    <label class="fn-field">
      <span>Users</span>
      <input id="users" type="number" min="0" step="10" value="100" />
    </label>
  </div>
  <div class="fn-stat">
    <span class="fn-muted">Monthly revenue</span>
    <strong id="total" style="font-size: 24px;">$1,200</strong>
  </div>
  <div class="fn-row">
    <button type="button" class="fn-btn-primary" id="save">Save scenario</button>
    <button type="button" id="copy">Copy result</button>
  </div>
</div>
<script>
  const state = Object.assign({ price: 12, users: 100, saved: 0 }, fixnote.getState() || {});
  const priceEl = document.getElementById('price');
  const usersEl = document.getElementById('users');
  const totalEl = document.getElementById('total');
  const countEl = document.getElementById('count');
  priceEl.value = state.price;
  usersEl.value = state.users;
  function render() {
    state.price = Number(priceEl.value) || 0;
    state.users = Number(usersEl.value) || 0;
    const rev = state.price * state.users;
    totalEl.textContent = '$' + rev.toLocaleString('en-US');
    countEl.textContent = state.saved + ' saved';
  }
  priceEl.addEventListener('input', render);
  usersEl.addEventListener('input', render);
  document.getElementById('save').addEventListener('click', () => {
    state.saved += 1;
    render();
    fixnote.setState(state);
    fixnote.toast('Scenario saved');
  });
  document.getElementById('copy').addEventListener('click', () => {
    fixnote.copy('MRR: ' + totalEl.textContent + ' (' + state.users + ' users × $' + state.price + ')');
  });
  render();
</script>`
