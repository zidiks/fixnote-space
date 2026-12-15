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
  Code,
  Copy,
  Maximize2,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import type {
  AppContextMenuTarget,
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
    const onDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const onScroll = () => onClose()
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('blur', onScroll)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('blur', onScroll)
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
