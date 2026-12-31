import {
  type AppThemeMode,
  extractAppParams,
  replaceAppParams,
  replaceAppState,
  stripAppStateTag,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@fixnote/ui'
import {
  ArrowUp,
  CircleHelp,
  Code,
  Code2,
  Copy,
  FileText,
  Layers,
  LayoutGrid,
  Maximize2,
  Presentation,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import {
  type DragEvent,
  type FormEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import type {
  AppContextMenuTarget,
  AppCreatorTarget,
  AppExpandTarget,
  AppInsertRequest,
  AppSettingsTarget,
} from './app-block'
import {
  APP_IFRAME_SANDBOX,
  buildAppSrcdoc,
  newSandboxToken,
  parseAppHostMessage,
  readFixnoteTheme,
  subscribeFixnoteTheme,
} from './app-sandbox'

const MAX_COPY_CHARS = 64 * 1024
const MAX_TOAST_CHARS = 140
const STATE_DEBOUNCE_MS = 500
const TOAST_COOLDOWN_MS = 800

/** Native Fixnote right-click menu for `fixnote-app` widgets (works inside and outside the iframe). */
export function AppContextMenu({
  target,
  onClose,
}: {
  target: AppContextMenuTarget | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    if (!target) {
      setPos(null)
      return
    }
    const el = menuRef.current
    const pad = 8
    const w = el?.offsetWidth ?? 220
    const h = el?.offsetHeight ?? 260
    const left = Math.max(pad, Math.min(target.x, window.innerWidth - w - pad))
    const top = Math.max(pad, Math.min(target.y, window.innerHeight - h - pad))
    setPos({ left, top })
  }, [target])

  useEffect(() => {
    if (!target) return
    const onDown = (e: PointerEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return
      onClose()
    }
    const onContext = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    const onScroll = (e: Event) => {
      const node = e.target instanceof Node ? e.target : null
      if (node && menuRef.current?.contains(node)) return
      onClose()
    }
    const onBlur = () => onClose()
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('contextmenu', onContext, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('contextmenu', onContext, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [target, onClose])

  if (!target) return null

  const run = (fn?: () => void) => {
    onClose()
    if (fn) setTimeout(fn, 0)
  }

  const itemCls =
    'flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none select-none hover:bg-accent hover:text-accent-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground'

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      style={{
        left: pos?.left ?? target.x,
        top: pos?.top ?? target.y,
        visibility: pos ? 'visible' : 'hidden',
      }}
      className="fixed z-50 min-w-52 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="truncate px-2 py-1 text-xs font-medium text-muted-foreground">
        {target.title}
      </div>
      <div className="-mx-1 my-1 h-px bg-border" />
      {!target.readOnly || target.hasParams ? (
        <button
          type="button"
          role="menuitem"
          className={itemCls}
          onClick={() => run(() => target.onOpenSettings('settings'))}
        >
          <SlidersHorizontal />
          <span>{t('appBlock.settings')}</span>
        </button>
      ) : null}
      <button
        type="button"
        role="menuitem"
        className={itemCls}
        onClick={() => run(() => target.onOpenSettings('code'))}
      >
        <Code />
        <span>{target.readOnly ? t('appBlock.viewCode') : t('appBlock.editCode')}</span>
      </button>
      {target.onAskAi ? (
        <button
          type="button"
          role="menuitem"
          className={itemCls}
          onClick={() => run(target.onAskAi)}
        >
          <Sparkles />
          <span>{t('appBlock.improveAi')}</span>
        </button>
      ) : null}
      {target.onExpand ? (
        <button
          type="button"
          role="menuitem"
          className={itemCls}
          onClick={() => run(target.onExpand)}
        >
          <Maximize2 />
          <span>{t('appBlock.expand')}</span>
        </button>
      ) : null}
      <div className="-mx-1 my-1 h-px bg-border" />
      {target.consented ? (
        <button
          type="button"
          role="menuitem"
          className={itemCls}
          onClick={() => run(target.onReload)}
        >
          <RefreshCw />
          <span>{t('appBlock.reload')}</span>
        </button>
      ) : null}
      {target.onResetState ? (
        <button
          type="button"
          role="menuitem"
          className={itemCls}
          onClick={() => run(target.onResetState)}
        >
          <RotateCcw />
          <span>{t('appBlock.resetState')}</span>
        </button>
      ) : null}
      <button type="button" role="menuitem" className={itemCls} onClick={() => run(target.onCopy)}>
        <Copy />
        <span>{t('appBlock.copyCode')}</span>
      </button>
      {target.onDelete ? (
        <>
          <div className="-mx-1 my-1 h-px bg-border" />
          <button
            type="button"
            role="menuitem"
            className={`${itemCls} text-destructive hover:bg-destructive/10 hover:text-destructive [&_svg]:text-destructive`}
            onClick={() => run(target.onDelete)}
          >
            <Trash2 />
            <span>{t('appBlock.delete')}</span>
          </button>
        </>
      ) : null}
    </div>,
    document.body,
  )
}

/** Popup dialog for editing widget title, appearance, declared parameters, and source code. */
export function AppSettingsDialog({
  target,
  onClose,
}: {
  target: AppSettingsTarget | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<'settings' | 'code'>('settings')
  const [title, setTitle] = useState('')
  const [theme, setTheme] = useState<AppThemeMode>('auto')
  const [code, setCode] = useState('')
  const [paramValues, setParamValues] = useState<Record<string, string | number | boolean>>({})

  useEffect(() => {
    if (!target) return
    setTab(target.readOnly ? 'code' : target.initialTab)
    setTitle(target.title)
    setTheme(target.theme)
    setCode(target.code)
    const parsed = extractAppParams(target.code)
    setParamValues(parsed ? { ...parsed.values } : {})
  }, [target])

  const parsedParams = useMemo(() => extractAppParams(code), [code])

  const handleParamChange = (key: string, value: string | number | boolean) => {
    const next = { ...paramValues, [key]: value }
    setParamValues(next)
    const updatedCode = replaceAppParams(code, next)
    if (updatedCode !== null) setCode(updatedCode)
  }

  const save = () => {
    if (!target || target.readOnly) {
      onClose()
      return
    }
    target.onSave({ title: title.trim().slice(0, 120), theme, code })
    onClose()
  }

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="top-[10%] flex max-h-[82dvh] w-[calc(100%-2rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0">
        <div className="flex items-center justify-between gap-2 border-b px-5 py-3">
          <div className="flex items-center gap-3">
            <DialogTitle className="text-sm font-semibold">
              {title.trim() || t('appBlock.untitled')}
            </DialogTitle>
            {!target?.readOnly ? (
              <div className="inline-flex rounded-lg border bg-muted/60 p-0.5">
                <button
                  type="button"
                  onClick={() => setTab('settings')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    tab === 'settings'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t('appBlock.params')}
                </button>
                <button
                  type="button"
                  onClick={() => setTab('code')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    tab === 'code'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t('appBlock.code')}
                </button>
              </div>
            ) : null}
          </div>
          <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label={t('window.close')}>
            <X />
          </Button>
        </div>
        <DialogDescription className="sr-only">{t('appBlock.settings')}</DialogDescription>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {tab === 'settings' && !target?.readOnly ? (
            <div className="space-y-4">
              <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                <span>{t('appBlock.titleLabel')}</span>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t('appBlock.titlePlaceholder')}
                  className="h-9 rounded-lg border bg-background px-3 text-sm text-foreground outline-none focus:border-brand"
                />
              </label>

              <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                <span>{t('appBlock.themeLabel')}</span>
                <select
                  value={theme}
                  onChange={(e) => setTheme(e.target.value === 'custom' ? 'custom' : 'auto')}
                  className="h-9 rounded-lg border bg-background px-3 text-sm text-foreground outline-none focus:border-brand"
                >
                  <option value="auto">{t('appBlock.themeAuto')}</option>
                  <option value="custom">{t('appBlock.themeCustom')}</option>
                </select>
              </label>

              {parsedParams?.fields.length ? (
                <div className="space-y-3 border-t pt-4">
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {t('appBlock.params')}
                  </div>
                  {parsedParams.fields.map((field) => {
                    const val = paramValues[field.key] ?? field.value
                    if (field.type === 'boolean') {
                      return (
                        <label
                          key={field.key}
                          className="flex items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2 text-sm"
                        >
                          <span>{field.label}</span>
                          <input
                            type="checkbox"
                            checked={Boolean(val)}
                            onChange={(e) => handleParamChange(field.key, e.target.checked)}
                            className="size-4 accent-brand"
                          />
                        </label>
                      )
                    }
                    if (field.type === 'select' && field.options?.length) {
                      return (
                        <label
                          key={field.key}
                          className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground"
                        >
                          <span>{field.label}</span>
                          <select
                            value={String(val)}
                            onChange={(e) => handleParamChange(field.key, e.target.value)}
                            className="h-9 rounded-lg border bg-background px-3 text-sm text-foreground outline-none focus:border-brand"
                          >
                            {field.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </label>
                      )
                    }
                    if (field.type === 'number') {
                      const inputId = `fn-param-${field.key}`
                      return (
                        <div
                          key={field.key}
                          className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground"
                        >
                          <div className="flex items-center justify-between">
                            <label htmlFor={inputId}>{field.label}</label>
                            <span className="font-mono text-foreground">{String(val)}</span>
                          </div>
                          {field.min !== undefined && field.max !== undefined ? (
                            <input
                              id={inputId}
                              type="range"
                              min={field.min}
                              max={field.max}
                              step={field.step ?? 1}
                              value={Number(val)}
                              onChange={(e) => handleParamChange(field.key, Number(e.target.value))}
                              className="w-full accent-brand"
                            />
                          ) : (
                            <input
                              id={inputId}
                              type="number"
                              min={field.min}
                              max={field.max}
                              step={field.step}
                              value={Number(val)}
                              onChange={(e) => handleParamChange(field.key, Number(e.target.value))}
                              className="h-9 rounded-lg border bg-background px-3 text-sm text-foreground outline-none focus:border-brand"
                            />
                          )}
                        </div>
                      )
                    }
                    if (field.type === 'color') {
                      return (
                        <label
                          key={field.key}
                          className="flex items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2 text-sm"
                        >
                          <span>{field.label}</span>
                          <input
                            type="color"
                            value={String(val)}
                            onChange={(e) => handleParamChange(field.key, e.target.value)}
                            className="h-7 w-10 cursor-pointer rounded border-0 bg-transparent"
                          />
                        </label>
                      )
                    }
                    return (
                      <label
                        key={field.key}
                        className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground"
                      >
                        <span>{field.label}</span>
                        <input
                          type="text"
                          value={String(val)}
                          onChange={(e) => handleParamChange(field.key, e.target.value)}
                          className="h-9 rounded-lg border bg-background px-3 text-sm text-foreground outline-none focus:border-brand"
                        />
                      </label>
                    )
                  })}
                </div>
              ) : null}
            </div>
          ) : (
            <textarea
              value={code}
              readOnly={Boolean(target?.readOnly)}
              spellCheck={false}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault()
                  save()
                }
              }}
              className="h-[48dvh] w-full resize-none rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed text-foreground outline-none focus:border-brand"
            />
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t px-5 py-3">
          <Button variant="outline" size="sm" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          {!target?.readOnly ? (
            <Button variant="brand" size="sm" onClick={save}>
              {t('appBlock.save')}
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Full-width sandboxed modal for dashboards, tables, and kanbans inside `fixnote-app`. */
export function AppExpandDialog({
  target,
  onClose,
}: {
  target: AppExpandTarget | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [reloadKey, setReloadKey] = useState(0)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const codeRef = useRef(target?.code ?? '')
  codeRef.current = target?.code ?? ''
  const targetRef = useRef(target)
  targetRef.current = target

  const codeKey = target ? stripAppStateTag(target.code) : null
  const theme = target?.theme
  const readOnly = target?.readOnly

  const sandbox = useMemo(() => {
    if (codeKey === null || !theme || readOnly === undefined) return null
    const token = newSandboxToken()
    const built = buildAppSrcdoc({
      code: codeRef.current,
      themeMode: theme,
      theme: readFixnoteTheme(),
      token,
      readOnly,
      expanded: true,
    })
    return built.ok ? { html: built.html, token, key: reloadKey } : null
  }, [codeKey, theme, readOnly, reloadKey])

  useEffect(() => {
    if (!sandbox) return
    return subscribeFixnoteTheme((snap) => {
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'fixnote:theme', token: sandbox.token, mode: snap.mode, vars: snap.vars },
        '*',
      )
    })
  }, [sandbox])

  useEffect(() => {
    if (!sandbox) return
    let stateTimer: ReturnType<typeof setTimeout> | undefined
    let lastToastAt = 0
    const onMessage = (event: MessageEvent) => {
      const msg = parseAppHostMessage(
        event,
        iframeRef.current?.contentWindow ?? null,
        sandbox.token,
      )
      if (!msg) return
      const cur = targetRef.current
      if (!cur) return
      if (msg.type === 'fixnote:state' && cur.onStateChange && !cur.readOnly) {
        clearTimeout(stateTimer)
        stateTimer = setTimeout(() => {
          const next = replaceAppState(codeRef.current, msg.state)
          if (next) {
            codeRef.current = next
            cur.onStateChange?.(next)
          }
        }, STATE_DEBOUNCE_MS)
      } else if (msg.type === 'fixnote:copy' && msg.text.length <= MAX_COPY_CHARS) {
        void navigator.clipboard
          .writeText(msg.text)
          .then(() => toast(t('appBlock.copied')))
          .catch(() => undefined)
      } else if (msg.type === 'fixnote:toast') {
        const now = Date.now()
        if (now - lastToastAt < TOAST_COOLDOWN_MS) return
        lastToastAt = now
        const clean = msg.message.replace(/\s+/g, ' ').trim().slice(0, MAX_TOAST_CHARS)
        if (clean) toast(clean)
      } else if (msg.type === 'fixnote:insert' && cur.onInsertMarkdown && !cur.readOnly) {
        cur.onInsertMarkdown(msg.markdown)
      }
    }
    window.addEventListener('message', onMessage)
    return () => {
      clearTimeout(stateTimer)
      window.removeEventListener('message', onMessage)
    }
  }, [sandbox, t])

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="top-[6%] flex h-[86dvh] max-h-[86dvh] w-[calc(100%-2rem)] max-w-5xl flex-col gap-0 overflow-hidden p-0">
        <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
          <DialogTitle className="flex min-w-0 items-center gap-2 text-sm font-medium">
            <Maximize2 className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{target?.title ?? ''}</span>
          </DialogTitle>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => setReloadKey((k) => k + 1)}
              aria-label={t('appBlock.reload')}
            >
              <RefreshCw />
            </Button>
            <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label={t('window.close')}>
              <X />
            </Button>
          </div>
        </div>
        <DialogDescription className="sr-only">{target?.title ?? ''}</DialogDescription>
        {sandbox ? (
          <iframe
            key={sandbox.key}
            ref={iframeRef}
            title={target?.title ?? t('appBlock.untitled')}
            sandbox={APP_IFRAME_SANDBOX}
            referrerPolicy="no-referrer"
            srcDoc={sandbox.html}
            className="min-h-0 flex-1 w-full border-0 bg-card"
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

/** Confirmation modal when a sandboxed widget requests inserting Markdown below itself. */
export function AppInsertConfirmDialog({
  request,
  onClose,
}: {
  request: AppInsertRequest | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg space-y-4 p-6">
        <DialogTitle className="text-base font-semibold">
          {t('appBlock.insertTitle', { title: request?.title ?? '' })}
        </DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t('appBlock.insertBody')}
        </DialogDescription>
        <pre className="max-h-60 overflow-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs whitespace-pre-wrap">
          {request?.markdown ?? ''}
        </pre>
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="brand"
            size="sm"
            onClick={() => {
              request?.insert()
              onClose()
            }}
          >
            {t('appBlock.insertConfirm')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const CREATOR_PRESETS = [
  {
    id: 'slides',
    labelKey: 'appBlock.presetSlides' as const,
    icon: Presentation,
    iconCls: 'bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300',
    prompt:
      'Create a clean interactive multi-slide presentation deck with Prev/Next navigation, keyboard arrow support, slide progress indicator, and structured key takeaways based on the note context (or a polished starter topic if the note is empty).',
  },
  {
    id: 'dashboard',
    labelKey: 'appBlock.presetDashboard' as const,
    icon: LayoutGrid,
    iconCls: 'bg-pink-500/12 text-pink-600 dark:bg-pink-400/15 dark:text-pink-300',
    prompt:
      'Create a sleek interactive KPI & metrics dashboard with summary stat cards, interactive filters or tabs, and crisp inline SVG bar/sparkline charts based on the note context (or realistic sample metrics if the note is empty).',
  },
  {
    id: 'report',
    labelKey: 'appBlock.presetReport' as const,
    icon: FileText,
    iconCls: 'bg-rose-500/12 text-rose-600 dark:bg-rose-400/15 dark:text-rose-300',
    prompt:
      'Create an executive visual report with a clean summary header, collapsible findings sections, highlighted callouts, and an interactive status/filter table based on the note context.',
  },
  {
    id: 'explainer',
    labelKey: 'appBlock.presetExplainer' as const,
    icon: CircleHelp,
    iconCls: 'bg-yellow-500/14 text-yellow-700 dark:bg-yellow-400/15 dark:text-yellow-300',
    prompt:
      'Create an interactive step-by-step visual explainer with clickable stages, an inline SVG diagram that updates per step, and concise plain-language annotations based on the note context.',
  },
  {
    id: 'prototype',
    labelKey: 'appBlock.presetPrototype' as const,
    icon: Smartphone,
    iconCls: 'bg-sky-500/12 text-sky-600 dark:bg-sky-400/15 dark:text-sky-300',
    prompt:
      'Create an interactive clickable UI prototype / wireframe with working navigation tabs, form controls, and live state transitions based on the note context.',
  },
  {
    id: 'game',
    labelKey: 'appBlock.presetGame' as const,
    icon: Layers,
    iconCls: 'bg-emerald-500/12 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300',
    prompt:
      'Create a calm, polished single-screen mini-game (like a memory pairs matching board with moves counter, timer, and New game button) styled with refined minimal cards and smooth animations.',
  },
] as const

function buildWidgetInstruction(goal: string): string {
  return [
    'Replace this empty block with a complete, self-contained offline interactive HTML widget wrapped in a single fenced ```fixnote-app title="<short filename or title>"``` block.',
    `Goal: ${goal}`,
    'Requirements: pure HTML/CSS/JS inside one snippet with zero external CDN URLs or network calls, crisp minimalist Apple/Notion-inspired typography and spacing, responsive layout, light/dark friendly styling using Fixnote theme variables (var(--fn-bg), var(--fn-fg), var(--fn-muted), var(--fn-border), var(--fn-accent)) where appropriate.',
  ].join('\n')
}

/** Notion-style HTML widget creator modal: upload/drop `.html` or generate with AI presets & prompt. */
export function AppCreatorDialog({
  target,
  onClose,
}: {
  target: AppCreatorTarget | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [idea, setIdea] = useState('')
  const [dragging, setDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (target) {
      setIdea('')
      setDragging(false)
    }
  }, [target])

  const loadHtmlFile = (file: File | undefined) => {
    if (!file || !target) return
    void file.text().then((html) => {
      target.onUploadHtml(file.name, html)
      onClose()
    })
  }

  const handleDrop = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setDragging(false)
    const file = [...(e.dataTransfer?.files ?? [])].find(
      (f) => /\.(html?|svg)$/i.test(f.name) || f.type === 'text/html',
    )
    loadHtmlFile(file)
  }

  const submitIdea = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = idea.trim()
    if (!trimmed || !target?.onGenerateWithAi) return
    const fn = target.onGenerateWithAi
    onClose()
    setTimeout(() => fn(buildWidgetInstruction(trimmed)), 0)
  }

  const runPreset = (prompt: string) => {
    if (!target?.onGenerateWithAi) return
    const fn = target.onGenerateWithAi
    onClose()
    setTimeout(() => fn(buildWidgetInstruction(prompt)), 0)
  }

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="top-[12%] w-[calc(100%-2rem)] max-w-[540px] gap-0 overflow-hidden rounded-xl p-0">
        <div className="flex items-center justify-between border-b px-4 pt-2.5">
          <div className="flex items-center gap-3">
            <span className="border-b-2 border-foreground px-1 pb-2 text-[13px] font-medium text-foreground">
              {t('appBlock.creatorTabAdd')}
            </span>
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            className="mb-1.5"
            onClick={onClose}
            aria-label={t('window.close')}
          >
            <X />
          </Button>
        </div>
        <DialogTitle className="sr-only">{t('appBlock.placeholder')}</DialogTitle>
        <DialogDescription className="sr-only">{t('appBlock.uploadHint')}</DialogDescription>

        <div className="space-y-4 p-4">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`flex w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed px-4 py-9 text-center transition-colors ${
              dragging
                ? 'border-brand bg-brand/6 text-foreground'
                : 'border-border bg-muted/20 text-foreground hover:bg-muted/45'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground/85">
              <Code2 className="size-4 text-muted-foreground" />
              <span>{t('appBlock.uploadTitle')}</span>
            </span>
            <span className="text-xs text-muted-foreground">{t('appBlock.uploadHint')}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".html,.htm,.svg,text/html"
            hidden
            onChange={(e) => {
              const file = e.currentTarget.files?.[0]
              e.currentTarget.value = ''
              loadHtmlFile(file)
            }}
          />

          {target?.onGenerateWithAi ? (
            <div className="space-y-2.5">
              <div className="text-xs font-medium text-muted-foreground">
                {t('appBlock.createWithAi')}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {CREATOR_PRESETS.map((preset) => {
                  const Icon = preset.icon
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => runPreset(preset.prompt)}
                      className="flex cursor-pointer items-center gap-2.5 rounded-xl border bg-card p-2 text-left text-[13px] font-medium text-foreground/90 transition-[background-color,border-color,transform] duration-150 hover:border-foreground/15 hover:bg-accent/55 active:scale-[0.98]"
                    >
                      <span
                        className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${preset.iconCls}`}
                      >
                        <Icon className="size-4" />
                      </span>
                      <span className="truncate">{t(preset.labelKey)}</span>
                    </button>
                  )
                })}
              </div>

              <form
                onSubmit={submitIdea}
                className="flex items-center gap-2 rounded-full border bg-background py-1.5 pr-1.5 pl-3.5 transition-colors focus-within:border-brand"
              >
                <Sparkles className="size-4 shrink-0 text-muted-foreground" />
                <input
                  type="text"
                  value={idea}
                  onChange={(e) => setIdea(e.target.value)}
                  placeholder={t('appBlock.ideaPlaceholder')}
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
                />
                <button
                  type="submit"
                  disabled={!idea.trim()}
                  aria-label={t('appBlock.createWithAi')}
                  className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full bg-foreground text-background transition-opacity disabled:cursor-default disabled:opacity-25"
                >
                  <ArrowUp className="size-3.5" />
                </button>
              </form>
            </div>
          ) : null}

          <div className="flex justify-center pt-0.5">
            <button
              type="button"
              onClick={() => {
                target?.onUseStarter()
                onClose()
              }}
              className="cursor-pointer text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              {t('appBlock.useStarter')}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
