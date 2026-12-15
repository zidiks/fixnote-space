import { replaceAppState, stripAppStateTag } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@fixnote/ui'
import { Maximize2, RefreshCw, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { AppExpandTarget, AppInsertRequest } from './app-block'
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
