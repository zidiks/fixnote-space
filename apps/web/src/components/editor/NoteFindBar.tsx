import { useTranslation } from '@fixnote/i18n'
import { Button, cn, isApple, Tooltip, TooltipContent, TooltipTrigger } from '@fixnote/ui'
import type { Editor } from '@tiptap/react'
import { ChevronDown, ChevronRight, ChevronUp, Replace, ReplaceAll, Search, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { combo } from './combo'
import { getEditorView } from './editor-view'
import {
  type FindHighlightState,
  getFindHighlightState,
  scrollToFindMatch,
  setFindHighlight,
} from './find-highlight'

/**
 * Floating Find & Replace bar for the open note (Ctrl+F / ⌘F, Replace via Ctrl+H / ⌘⌥F or toggle).
 * Uses ProseMirror decorations (`FindHighlight`) so collaborative notes, read-only notes, and undo
 * history stay intact.
 */
export function NoteFindBar({
  editor,
  open,
  showReplace,
  readOnly,
  initialQuery,
  focusTick,
  portal,
  onToggleReplace,
  onSearchAll,
  onClose,
}: {
  editor: Editor
  open: boolean
  showReplace: boolean
  readOnly: boolean
  initialQuery: string
  /** Incremented whenever the user presses Ctrl+F again while open, to re-focus & select input. */
  focusTick: number
  /** Optional non-scrolling container inside NoteView so the bar never overlaps ChatPanel or scroll mask. */
  portal?: HTMLElement | null
  onToggleReplace: () => void
  /** Transfers the current query to global Spotlight search (Ctrl+Shift+F / ⌘⇧F). */
  onSearchAll?: (query: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [state, setState] = useState<FindHighlightState>(() => getFindHighlightState(editor))
  const inputRef = useRef<HTMLInputElement>(null)
  const replaceInputRef = useRef<HTMLInputElement>(null)
  const latestRef = useRef({ query, caseSensitive, initialQuery })
  latestRef.current = { query, caseSensitive, initialQuery }

  const sync = useCallback(
    (nextQuery: string, nextCase: boolean, preferredIndex?: number, scroll = true) => {
      if (editor.isDestroyed) return
      const next = setFindHighlight(editor, {
        query: nextQuery,
        caseSensitive: nextCase,
        ...(preferredIndex !== undefined ? { activeIndex: preferredIndex } : {}),
      })
      setState(next)
      if (scroll && next.matches.length > 0) {
        scrollToFindMatch(editor, next.matches[next.activeIndex])
      }
    },
    [editor],
  )

  // Seed from selection when opened (or re-triggered via Ctrl+F with a new selection).
  useEffect(() => {
    void focusTick
    if (!open) {
      if (!editor.isDestroyed) setFindHighlight(editor, { clear: true })
      return
    }
    const { query: curQuery, caseSensitive: curCase, initialQuery: seed } = latestRef.current
    const nextQuery = seed || curQuery
    if (seed) setQuery(seed)
    // Pick the first match at or after the current caret position when opening.
    const caret = editor.state.selection.from
    const result = setFindHighlight(editor, {
      query: nextQuery,
      caseSensitive: curCase,
      activeIndex: 0,
    })
    let startIdx = 0
    if (result.matches.length > 0) {
      const idx = result.matches.findIndex((m) => m.from >= caret)
      startIdx = idx >= 0 ? idx : 0
    }
    const finalState =
      startIdx !== result.activeIndex ? setFindHighlight(editor, { activeIndex: startIdx }) : result
    setState(finalState)
    if (finalState.matches.length > 0) {
      scrollToFindMatch(editor, finalState.matches[finalState.activeIndex])
    }
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
  }, [open, focusTick, editor])

  // Keep match count synced if the note is edited while the find bar is open.
  useEffect(() => {
    if (!open || editor.isDestroyed) return
    const onTransaction = () => {
      setState(getFindHighlightState(editor))
    }
    editor.on('transaction', onTransaction)
    return () => {
      editor.off('transaction', onTransaction)
    }
  }, [open, editor])

  const step = useCallback(
    (delta: 1 | -1) => {
      const cur = getFindHighlightState(editor)
      if (!cur.matches.length) return
      const next = setFindHighlight(editor, { activeIndex: cur.activeIndex + delta })
      setState(next)
      scrollToFindMatch(editor, next.matches[next.activeIndex])
    },
    [editor],
  )

  const closeAndFocus = useCallback(() => {
    const cur = getFindHighlightState(editor)
    const active = cur.matches[cur.activeIndex]
    setFindHighlight(editor, { clear: true })
    onClose()
    const view = getEditorView(editor)
    if (view) {
      if (active) {
        editor.commands.setTextSelection({ from: active.from, to: active.to })
      }
      view.focus()
    }
  }, [editor, onClose])

  const replaceOne = useCallback(() => {
    const view = getEditorView(editor)
    if (readOnly || !view) return
    const cur = getFindHighlightState(editor)
    const active = cur.matches[cur.activeIndex]
    if (!active) return
    const tr = editor.state.tr.insertText(replacement, active.from, active.to)
    view.dispatch(tr)
    const updated = getFindHighlightState(editor)
    setState(updated)
    if (updated.matches.length > 0) {
      scrollToFindMatch(editor, updated.matches[updated.activeIndex])
    }
  }, [editor, readOnly, replacement])

  const replaceAll = useCallback(() => {
    const view = getEditorView(editor)
    if (readOnly || !view) return
    const cur = getFindHighlightState(editor)
    if (!cur.matches.length) return
    // Replace from bottom to top in a single transaction so Undo reverts all replacements at once.
    const tr = editor.state.tr
    for (let i = cur.matches.length - 1; i >= 0; i--) {
      const m = cur.matches[i]
      if (!m) continue
      tr.insertText(replacement, m.from, m.to)
    }
    view.dispatch(tr)
    setState(getFindHighlightState(editor))
  }, [editor, readOnly, replacement])

  // F3 / Shift+F3 navigation and Mod+Shift+F (switch to global search) while the find bar is open.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F3') {
        e.preventDefault()
        step(e.shiftKey ? -1 : 1)
        return
      }
      if (!onSearchAll) return
      const mod = isApple ? e.metaKey : e.ctrlKey
      const isF = e.code === 'KeyF' || e.key.toLowerCase() === 'f'
      if (mod && e.shiftKey && !e.altKey && (!isApple || !e.ctrlKey) && isF) {
        e.preventDefault()
        setFindHighlight(editor, { clear: true })
        onSearchAll(latestRef.current.query)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, step, editor, onSearchAll])

  if (!open) return null

  const total = state.matches.length
  const hasQuery = query.length > 0
  const noMatches = hasQuery && total === 0

  const bar = (
    <search
      aria-label={t('find.label')}
      className={cn(
        portal ? 'absolute top-13 right-6 z-40' : 'fixed top-14 right-6 z-40',
        'w-[min(360px,calc(100%-2rem))] rounded-lg border bg-popover p-1.5 text-popover-foreground shadow-float animate-in fade-in-0 slide-in-from-top-1 duration-150',
      )}
    >
      <div className="flex items-center gap-1">
        {!readOnly ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={onToggleReplace}
                aria-label={t('find.toggleReplace')}
                aria-expanded={showReplace}
                className="shrink-0 text-muted-foreground"
              >
                {showReplace ? (
                  <ChevronDown className="size-3.5" />
                ) : (
                  <ChevronRight className="size-3.5" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('find.toggleReplace')}</TooltipContent>
          </Tooltip>
        ) : null}

        <div
          className={cn(
            'flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-sm border bg-card px-2 transition-colors focus-within:border-ring',
            noMatches && 'border-destructive/60',
          )}
        >
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              const v = e.target.value
              setQuery(v)
              sync(v, caseSensitive, 0, true)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                step(e.shiftKey ? -1 : 1)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                closeAndFocus()
              }
            }}
            placeholder={t('find.placeholder')}
            aria-label={t('find.placeholder')}
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
          />
          {hasQuery ? (
            <span
              className={cn(
                'shrink-0 text-[11px] tabular-nums',
                noMatches ? 'text-destructive' : 'text-muted-foreground',
              )}
              aria-live="polite"
            >
              {total > 0 ? `${state.activeIndex + 1}/${total}` : t('find.noResults')}
            </span>
          ) : null}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => {
                  const next = !caseSensitive
                  setCaseSensitive(next)
                  sync(query, next, 0, true)
                }}
                aria-label={t('find.matchCase')}
                aria-pressed={caseSensitive}
                className={cn(
                  'flex h-5 shrink-0 items-center justify-center rounded px-1 text-[11px] font-medium transition-colors',
                  caseSensitive
                    ? 'bg-brand/15 text-brand'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                Aa
              </button>
            </TooltipTrigger>
            <TooltipContent>{t('find.matchCase')}</TooltipContent>
          </Tooltip>
        </div>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={total === 0}
              onClick={() => step(-1)}
              aria-label={t('find.previous')}
            >
              <ChevronUp className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('find.previous')}</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={total === 0}
              onClick={() => step(1)}
              aria-label={t('find.next')}
            >
              <ChevronDown className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('find.next')}</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={closeAndFocus}
              aria-label={t('find.close')}
            >
              <X className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('find.close')}</TooltipContent>
        </Tooltip>
      </div>

      {showReplace && !readOnly ? (
        <div className="mt-1.5 flex items-center gap-1 pl-7">
          <div className="flex h-7 min-w-0 flex-1 items-center rounded-sm border bg-card px-2 transition-colors focus-within:border-ring">
            <input
              ref={replaceInputRef}
              type="text"
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  replaceOne()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  closeAndFocus()
                }
              }}
              placeholder={t('find.replacePlaceholder')}
              aria-label={t('find.replacePlaceholder')}
              className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={total === 0}
                onClick={replaceOne}
                aria-label={t('find.replace')}
              >
                <Replace className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('find.replace')}</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={total === 0}
                onClick={replaceAll}
                aria-label={t('find.replaceAll')}
              >
                <ReplaceAll className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('find.replaceAll')}</TooltipContent>
          </Tooltip>
        </div>
      ) : null}
      {noMatches && onSearchAll ? (
        <button
          type="button"
          onClick={() => {
            setFindHighlight(editor, { clear: true })
            onSearchAll(query)
          }}
          className="mt-1.5 flex w-full items-center gap-1.5 rounded-sm px-2 py-1 text-left text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Search className="size-3 shrink-0 opacity-75" />
          <span className="truncate">{t('find.searchAll')}</span>
          <span className="ml-auto shrink-0 font-mono text-[10px] opacity-65">
            {combo('F', { shift: true })}
          </span>
        </button>
      ) : null}
    </search>
  )
  return portal ? createPortal(bar, portal) : bar
}
