import { useTranslation } from '@fixnote/i18n'
import { cn } from '@fixnote/ui'
import type { Editor } from '@tiptap/react'
import {
  ChevronRight,
  ChevronRightSquare,
  Code2,
  Copy,
  Files,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  List,
  ListChecks,
  ListOrdered,
  MessageSquarePlus,
  MessageSquareQuote,
  RefreshCw,
  Sparkles,
  StickyNote,
  Trash2,
  Type,
} from 'lucide-react'
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import {
  type BlockTarget,
  blockAtPos,
  blockCanTurnInto,
  blockMarkdown,
  blockStats,
  blockTextRange,
  blockTypeKey,
  canMoveBlock,
  deleteBlock,
  duplicateBlock,
  listAddressableBlocks,
  moveBlock,
  resolveBlock,
  setBlockHighlight,
  type TurnIntoTarget,
  turnBlockInto,
} from './block-ops'
import { getEditorDom, getEditorView } from './editor-view'

const DRAG_THRESHOLD_PX = 4
const HANDLE_WIDTH = 20
const HANDLE_HEIGHT = 24
const MENU_WIDTH = 252
const SUBMENU_WIDTH = 208
const VIEWPORT_PAD = 12
const EDGE_SCROLL_PX = 56

interface HandlePosition {
  block: BlockTarget
  top: number
  left: number
}

interface DropIndicator {
  target: BlockTarget
  side: 'before' | 'after'
  top: number
  left: number
  width: number
}

interface OpenMenuState {
  block: BlockTarget
  handlePos: HandlePosition
  anchorRect: { left: number; right: number; top: number; bottom: number }
}

interface MenuPlacement {
  left: number
  top: number
  origin: 'top left' | 'top right'
}

function computeMenuPlacement(
  anchorRect: OpenMenuState['anchorRect'],
  height: number,
): MenuPlacement {
  const preferLeft = anchorRect.left - MENU_WIDTH - 8
  const fitsLeft = preferLeft >= VIEWPORT_PAD
  const left = fitsLeft
    ? preferLeft
    : Math.min(window.innerWidth - MENU_WIDTH - VIEWPORT_PAD, anchorRect.right + 8)
  const maxTop = Math.max(VIEWPORT_PAD, window.innerHeight - height - VIEWPORT_PAD)
  const top = Math.min(Math.max(VIEWPORT_PAD, anchorRect.top - 40), maxTop)
  return {
    left: Math.max(VIEWPORT_PAD, left),
    top,
    origin: fitsLeft ? 'top right' : 'top left',
  }
}

interface TurnIntoOption {
  id: TurnIntoTarget
  icon: typeof Type
  keywords: string
}

const TURN_INTO_OPTIONS: readonly TurnIntoOption[] = [
  {
    id: 'text',
    icon: Type,
    keywords: 'text paragraph plain default текст абзац обычный texto',
  },
  {
    id: 'h1',
    icon: Heading1,
    keywords: 'h1 heading 1 title заголовок 1 titulo',
  },
  {
    id: 'h2',
    icon: Heading2,
    keywords: 'h2 heading 2 subtitle заголовок 2 subtitulo',
  },
  {
    id: 'h3',
    icon: Heading3,
    keywords: 'h3 heading 3 заголовок 3',
  },
  {
    id: 'h4',
    icon: Heading4,
    keywords: 'h4 heading 4 заголовок 4',
  },
  {
    id: 'bulletList',
    icon: List,
    keywords: 'bullet list ul список маркированный lista',
  },
  {
    id: 'orderedList',
    icon: ListOrdered,
    keywords: 'numbered ordered list ol нумерованный список numerada',
  },
  {
    id: 'taskList',
    icon: ListChecks,
    keywords: 'checklist todo task checkbox чеклист задача чекбокс tarea',
  },
  {
    id: 'details',
    icon: ChevronRightSquare,
    keywords: 'toggle details collapse spoiler спойлер раскрывающийся desplegable',
  },
  {
    id: 'quote',
    icon: MessageSquareQuote,
    keywords: 'quote blockquote цитата cita',
  },
  {
    id: 'callout',
    icon: StickyNote,
    keywords: 'callout note info warning выноска заметка nota',
  },
  {
    id: 'codeBlock',
    icon: Code2,
    keywords: 'code block snippet код блок codigo',
  },
]

function domElementForBlock(editor: Editor, block: BlockTarget): HTMLElement | null {
  const view = getEditorView(editor)
  if (!view) return null
  try {
    const dom = view.nodeDOM(block.pos)
    if (dom instanceof HTMLElement) return dom
    if (dom?.parentElement) return dom.parentElement
    const at = view.domAtPos(Math.min(block.pos + 1, editor.state.doc.content.size))
    const el = at.node instanceof HTMLElement ? at.node : at.node.parentElement
    return (
      el?.closest(
        'li, [data-type="details"], p, h1, h2, h3, h4, blockquote, pre, table, hr, [data-callout], [data-attachment-file]',
      ) ?? el
    )
  } catch {
    return null
  }
}

function firstLineHeightPx(el: HTMLElement): number {
  const target =
    el.matches('li') || el.matches('[data-type="details"]')
      ? ((el.querySelector('p, summary') as HTMLElement | null) ?? el)
      : el
  const style = getComputedStyle(target)
  const lh = Number.parseFloat(style.lineHeight)
  if (Number.isFinite(lh) && lh > 0) return lh
  const fs = Number.parseFloat(style.fontSize)
  return Number.isFinite(fs) && fs > 0 ? fs * 1.5 : 24
}

function computeHandlePosition(
  editor: Editor,
  host: HTMLElement,
  block: BlockTarget,
): HandlePosition | null {
  const el = domElementForBlock(editor, block)
  if (!el) return null
  const hostRect = host.getBoundingClientRect()
  const rect = el.getBoundingClientRect()
  if (rect.height <= 0 && rect.width <= 0) return null

  const lineH = Math.min(rect.height || 24, firstLineHeightPx(el))
  const top = rect.top - hostRect.top + Math.max(0, (lineH - HANDLE_HEIGHT) / 2)

  // Place cleanly in the left margin without colliding with bullets, fold chevrons, or toggle arrows.
  let offset = HANDLE_WIDTH + 6
  if (block.kind === 'listItem') {
    const foldable = el.classList.contains('fixnote-foldable')
    if (block.listType === 'taskList') {
      offset = foldable ? HANDLE_WIDTH + 24 : HANDLE_WIDTH + 6
    } else {
      offset = foldable ? HANDLE_WIDTH + 38 : HANDLE_WIDTH + 20
    }
  }
  const left = rect.left - hostRect.left - offset
  return { block, top, left }
}

/** Finds the closest addressable block at viewport coordinate `(clientX, clientY)`. */
function hitTestBlock(
  editor: Editor,
  host: HTMLElement,
  clientX: number,
  clientY: number,
): BlockTarget | null {
  const hostRect = host.getBoundingClientRect()
  // Allow hovering in the left gutter up to 52px left of the editor content without losing the block.
  if (
    clientX < hostRect.left - 52 ||
    clientX > hostRect.right + 12 ||
    clientY < hostRect.top - 8 ||
    clientY > hostRect.bottom + 8
  ) {
    return null
  }
  const view = getEditorView(editor)
  if (!view) return null
  const probeX = Math.min(Math.max(clientX, hostRect.left + 8), hostRect.right - 8)
  const hit = view.posAtCoords({ left: probeX, top: clientY })
  if (hit) {
    const found = blockAtPos(editor.state.doc, hit.inside >= 0 ? hit.inside : hit.pos)
    if (found) return found
  }
  // Fallback: scan visible block rects vertically (handles empty margins, HRs, or cards).
  const blocks = listAddressableBlocks(editor.state.doc)
  let best: BlockTarget | null = null
  let bestDist = 20
  for (const b of blocks) {
    const el = domElementForBlock(editor, b)
    if (!el) continue
    const r = el.getBoundingClientRect()
    if (r.height === 0 && r.width === 0) continue
    // Top-level blocks are in vertical document order: once past the cursor + bestDist, stop scanning.
    if (b.depth === 1 && r.top > clientY + bestDist) break
    if (clientY >= r.top - 4 && clientY <= r.bottom + 4) {
      // Prefer the deepest/innermost block containing Y.
      if (!best || b.depth >= best.depth) {
        best = b
        bestDist = 0
      }
    } else if (bestDist > 0) {
      const dist = Math.min(Math.abs(clientY - r.top), Math.abs(clientY - r.bottom))
      if (dist < bestDist) {
        bestDist = dist
        best = b
      }
    }
  }
  return best
}

/** Computes the drop indicator target and line coordinates during a block drag. */
function computeDropIndicator(
  editor: Editor,
  host: HTMLElement,
  source: BlockTarget,
  clientY: number,
  blocks: readonly BlockTarget[],
): DropIndicator | null {
  const hostRect = host.getBoundingClientRect()
  let best: { target: BlockTarget; side: 'before' | 'after'; rect: DOMRect; dist: number } | null =
    null

  for (const b of blocks) {
    // Skip self and descendants.
    if (b.pos >= source.pos && b.pos < source.pos + source.nodeSize) continue
    const el = domElementForBlock(editor, b)
    if (!el) continue
    const rect = el.getBoundingClientRect()
    if (rect.height === 0 && rect.width === 0) continue

    const mid = rect.top + rect.height / 2
    const side: 'before' | 'after' = clientY < mid ? 'before' : 'after'
    const edgeY = side === 'before' ? rect.top : rect.bottom
    const inside = clientY >= rect.top && clientY <= rect.bottom
    const dist = inside ? Math.abs(clientY - edgeY) * 0.5 : Math.abs(clientY - edgeY) + 12

    if (!canMoveBlock(source, b, side)) continue

    if (
      !best ||
      dist < best.dist ||
      (Math.abs(dist - best.dist) < 2 && b.depth > best.target.depth)
    ) {
      best = { target: b, side, rect, dist }
    }
  }

  if (!best) return null
  const top =
    best.side === 'before' ? best.rect.top - hostRect.top - 2 : best.rect.bottom - hostRect.top + 2
  const left = Math.max(0, best.rect.left - hostRect.left)
  const width = Math.max(40, hostRect.width - left)
  return { target: best.target, side: best.side, top, left, width }
}

interface MenuAction {
  id: string
  icon: typeof Copy
  label: string
  keywords: string
  destructive?: boolean
  group: 'primary' | 'ai' | 'turnInto'
  hasSubmenu?: boolean
  run: () => void
}

function BlockActionPopover({
  editor,
  menu,
  onClose,
  onAskAi,
  onComment,
}: {
  editor: Editor
  menu: OpenMenuState
  onClose: () => void
  onAskAi: (
    range: { from: number; to: number },
    anchorRect?: { left: number; top: number; bottom: number },
  ) => void
  onComment: () => void
}) {
  const { t } = useTranslation()
  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const turnIntoRowRef = useRef<HTMLButtonElement>(null)
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const [subOpen, setSubOpen] = useState(false)
  const subOpenRef = useRef(subOpen)
  subOpenRef.current = subOpen
  const [subIdx, setSubIdx] = useState(0)
  const [pos, setPos] = useState<MenuPlacement>(() => computeMenuPlacement(menu.anchorRect, 320))
  const [subPos, setSubPos] = useState<{
    left: number
    top: number
    origin: 'top left' | 'top right'
  } | null>(null)
  const closeSubTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const liveBlock = useMemo(
    () => resolveBlock(editor.state.doc, menu.block.pos, menu.block.typeName) ?? menu.block,
    [editor.state.doc, menu.block],
  )
  const currentType = useMemo(
    () => blockTypeKey(editor.state.doc, liveBlock),
    [editor.state.doc, liveBlock],
  )
  const canTurn = useMemo(
    () => blockCanTurnInto(editor.state.doc, liveBlock),
    [editor.state.doc, liveBlock],
  )
  const stats = useMemo(
    () => blockStats(editor.state.doc, liveBlock),
    [editor.state.doc, liveBlock],
  )
  const textRange = useMemo(
    () => blockTextRange(editor.state.doc, liveBlock),
    [editor.state.doc, liveBlock],
  )

  const runAskAi = useCallback(() => {
    if (!textRange) return
    const blockEl = domElementForBlock(editor, liveBlock)
    const rect = blockEl?.getBoundingClientRect()
    const anchorRect =
      rect && (rect.width > 0 || rect.height > 0)
        ? { left: rect.left, top: rect.top, bottom: rect.bottom }
        : undefined
    onClose()
    editor.commands.setTextSelection(textRange)
    onAskAi(textRange, anchorRect)
  }, [editor, liveBlock, onAskAi, onClose, textRange])

  const runComment = useCallback(() => {
    if (!textRange) return
    onClose()
    editor.commands.setTextSelection(textRange)
    onComment()
  }, [editor, onClose, onComment, textRange])

  const mainActions = useMemo<MenuAction[]>(() => {
    const list: MenuAction[] = []
    if (canTurn) {
      list.push({
        id: 'turn-into',
        icon: RefreshCw,
        label: t('blockMenu.turnInto'),
        keywords: 'turn into convert transform преобразовать изменить convertir',
        group: 'primary',
        hasSubmenu: true,
        run: () => {
          clearTimeout(closeSubTimer.current)
          setSubOpen(true)
        },
      })
    }
    list.push(
      {
        id: 'copy',
        icon: Copy,
        label: t('blockMenu.copy'),
        keywords: 'copy markdown clipboard скопировать копировать copiar',
        group: 'primary',
        run: () => {
          let md = ''
          try {
            md = blockMarkdown(editor, liveBlock)
          } finally {
            onClose()
          }
          if (!md) return
          void navigator.clipboard
            .writeText(md)
            .then(() => toast(t('blockMenu.copied')))
            .catch(() => undefined)
        },
      },
      {
        id: 'duplicate',
        icon: Files,
        label: t('blockMenu.duplicate'),
        keywords: 'duplicate clone copy below дублировать клонировать duplicar',
        group: 'primary',
        run: () => {
          onClose()
          duplicateBlock(editor, liveBlock)
        },
      },
      {
        id: 'delete',
        icon: Trash2,
        label: t('blockMenu.delete'),
        keywords: 'delete remove trash удалить стереть eliminar',
        destructive: true,
        group: 'primary',
        run: () => {
          onClose()
          deleteBlock(editor, liveBlock)
        },
      },
    )
    if (textRange) {
      list.push(
        {
          id: 'comment',
          icon: MessageSquarePlus,
          label: t('blockMenu.comment'),
          keywords: 'comment note feedback комментарий обсудить comentar',
          group: 'ai',
          run: runComment,
        },
        {
          id: 'ask-ai',
          icon: Sparkles,
          label: t('blockMenu.askAi'),
          keywords: 'ask ai assistant rewrite edit спросить ассистент ии ia',
          group: 'ai',
          run: runAskAi,
        },
      )
    }
    return list
  }, [canTurn, editor, liveBlock, onClose, runAskAi, runComment, t, textRange])

  const turnIntoActions = useMemo<MenuAction[]>(
    () =>
      canTurn
        ? TURN_INTO_OPTIONS.map((opt) => ({
            id: `turn:${opt.id}`,
            icon: opt.icon,
            label: t(`blockMenu.types.${opt.id}`),
            keywords: opt.keywords,
            group: 'turnInto' as const,
            run: () => {
              onClose()
              turnBlockInto(editor, liveBlock, opt.id)
            },
          }))
        : [],
    [canTurn, editor, liveBlock, onClose, t],
  )

  const trimmed = query.trim().toLowerCase()
  const visibleActions = useMemo(() => {
    if (!trimmed) return mainActions
    const matchedMain = mainActions.filter(
      (a) =>
        !a.hasSubmenu &&
        (a.label.toLowerCase().includes(trimmed) || a.keywords.toLowerCase().includes(trimmed)),
    )
    const matchedTurn = turnIntoActions.filter(
      (a) => a.label.toLowerCase().includes(trimmed) || a.keywords.toLowerCase().includes(trimmed),
    )
    return [...matchedMain, ...matchedTurn]
  }, [mainActions, trimmed, turnIntoActions])

  useEffect(() => {
    setActiveIdx(0)
    if (trimmed) setSubOpen(false)
  }, [trimmed])

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true })
  }, [])

  // Refine vertical clamping synchronously before first paint using actual measured height.
  const actionCount = visibleActions.length
  useLayoutEffect(() => {
    void actionCount
    const panel = panelRef.current
    if (!panel) return
    const next = computeMenuPlacement(menu.anchorRect, panel.offsetHeight)
    setPos((prev) =>
      prev.left === next.left && prev.top === next.top && prev.origin === next.origin ? prev : next,
    )
  }, [actionCount, menu.anchorRect])

  // Position the Turn-into submenu beside the Turn-into row.
  useLayoutEffect(() => {
    if (!subOpen || !turnIntoRowRef.current || !panelRef.current) {
      setSubPos(null)
      return
    }
    const rowRect = turnIntoRowRef.current.getBoundingClientRect()
    const panelRect = panelRef.current.getBoundingClientRect()
    const rightSpace = window.innerWidth - panelRect.right - VIEWPORT_PAD
    const fitsRight = rightSpace >= SUBMENU_WIDTH + 6
    const left = fitsRight
      ? panelRect.right + 6
      : Math.max(VIEWPORT_PAD, panelRect.left - SUBMENU_WIDTH - 6)
    const approxH = Math.min(360, turnIntoActions.length * 32 + 12)
    const top = Math.min(
      Math.max(VIEWPORT_PAD, rowRect.top - 6),
      Math.max(VIEWPORT_PAD, window.innerHeight - approxH - VIEWPORT_PAD),
    )
    setSubPos({ left, top, origin: fitsRight ? 'top left' : 'top right' })
  }, [subOpen, turnIntoActions.length])

  // Close reliably on any outside interaction, scroll/wheel, focus escape, resize, visibility
  // loss, window blur, or editor document/selection/focus change so the popover can never hang.
  useEffect(() => {
    const isInside = (target: Node | null) => {
      if (!target) return false
      if (panelRef.current?.contains(target)) return true
      return target instanceof Element && Boolean(target.closest('[data-block-submenu]'))
    }
    const isPrimaryHandleClick = (e: { button: number; target: EventTarget | null }) =>
      e.button === 0 &&
      e.target instanceof Element &&
      Boolean(e.target.closest('.fixnote-block-handle'))

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (!target || isInside(target)) return
      // Left-clicking the 6-dot handle closes synchronously inside `onHandlePointerDown` so
      // clicking the handle toggles cleanly without reopening on pointerup.
      if (isPrimaryHandleClick(e)) return
      onClose()
    }
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target || isInside(target)) return
      if (isPrimaryHandleClick(e)) return
      onClose()
    }
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (isInside(target)) return
      onClose()
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      if (subOpenRef.current) {
        setSubOpen(false)
        inputRef.current?.focus({ preventScroll: true })
      } else {
        onClose()
      }
    }
    const onScroll = (e: Event) => {
      const target = e.target instanceof Node ? e.target : null
      if (isInside(target)) return
      onClose()
    }
    const onWheel = (e: WheelEvent) => {
      const target = e.target instanceof Node ? e.target : null
      if (isInside(target)) return
      onClose()
    }
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as Node | null
      if (!target || isInside(target)) return
      onClose()
    }
    const onVisibility = () => {
      if (document.hidden) onClose()
    }
    const onDismiss = () => onClose()
    const onEditorTransaction = ({
      transaction,
    }: {
      transaction: { docChanged: boolean; selectionSet: boolean }
    }) => {
      if (transaction.docChanged || transaction.selectionSet) onClose()
    }

    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('mousedown', onMouseDown, true)
    window.addEventListener('contextmenu', onContextMenu, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('wheel', onWheel, { capture: true, passive: true })
    window.addEventListener('resize', onDismiss, { passive: true })
    window.addEventListener('blur', onDismiss)
    window.addEventListener('pagehide', onDismiss)
    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('visibilitychange', onVisibility)
    editor.on('transaction', onEditorTransaction)
    editor.on('focus', onDismiss)
    editor.on('destroy', onDismiss)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('mousedown', onMouseDown, true)
      window.removeEventListener('contextmenu', onContextMenu, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('wheel', onWheel, true)
      window.removeEventListener('resize', onDismiss)
      window.removeEventListener('blur', onDismiss)
      window.removeEventListener('pagehide', onDismiss)
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('visibilitychange', onVisibility)
      editor.off('transaction', onEditorTransaction)
      editor.off('focus', onDismiss)
      editor.off('destroy', onDismiss)
      clearTimeout(closeSubTimer.current)
    }
  }, [editor, onClose])

  const openSubmenu = () => {
    clearTimeout(closeSubTimer.current)
    setSubOpen(true)
  }
  const scheduleCloseSubmenu = () => {
    clearTimeout(closeSubTimer.current)
    closeSubTimer.current = setTimeout(() => setSubOpen(false), 140)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      if (subOpen) {
        setSubOpen(false)
        inputRef.current?.focus()
      } else {
        onClose()
      }
      return
    }
    if (subOpen && turnIntoActions.length) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSubIdx((i) => (i + 1) % turnIntoActions.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSubIdx((i) => (i - 1 + turnIntoActions.length) % turnIntoActions.length)
        return
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setSubOpen(false)
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        turnIntoActions[subIdx]?.run()
        return
      }
    }
    if (!visibleActions.length) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) => (i + 1) % visibleActions.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) => (i - 1 + visibleActions.length) % visibleActions.length)
    } else if (e.key === 'ArrowRight' && visibleActions[activeIdx]?.hasSubmenu) {
      e.preventDefault()
      setSubOpen(true)
      setSubIdx(0)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const act = visibleActions[activeIdx]
      if (act?.hasSubmenu) {
        setSubOpen(true)
        setSubIdx(0)
      } else {
        act?.run()
      }
    }
  }

  const primaryGroup = visibleActions.filter((a) => a.group === 'primary')
  const aiGroup = visibleActions.filter((a) => a.group === 'ai')
  const turnGroup = visibleActions.filter((a) => a.group === 'turnInto')

  const renderRow = (action: MenuAction, idx: number) => {
    const active = idx === activeIdx
    const Icon = action.icon
    return (
      <button
        key={action.id}
        ref={action.hasSubmenu ? turnIntoRowRef : undefined}
        type="button"
        role="menuitem"
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => {
          setActiveIdx(idx)
          if (action.hasSubmenu) openSubmenu()
          else scheduleCloseSubmenu()
        }}
        onMouseLeave={() => {
          if (action.hasSubmenu) scheduleCloseSubmenu()
        }}
        onClick={() => action.run()}
        className={cn(
          'flex w-full items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left text-[13px] transition-colors outline-none',
          active
            ? action.destructive
              ? 'bg-destructive/10 text-destructive'
              : 'bg-accent text-accent-foreground'
            : action.destructive
              ? 'text-foreground hover:bg-destructive/10 hover:text-destructive'
              : 'text-foreground hover:bg-accent',
        )}
      >
        <Icon
          className={cn(
            'size-4 shrink-0',
            action.destructive && active ? 'text-destructive' : 'text-muted-foreground',
          )}
        />
        <span className="min-w-0 flex-1 truncate">{action.label}</span>
        {action.hasSubmenu ? (
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        ) : null}
      </button>
    )
  }

  let runningIndex = 0
  return createPortal(
    <>
      <div
        ref={panelRef}
        role="menu"
        aria-label={t('blockMenu.handleLabel')}
        onKeyDown={onKeyDown}
        style={{
          left: pos.left,
          top: pos.top,
          width: MENU_WIDTH,
          transformOrigin: pos.origin,
        }}
        className="fixed z-50 overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-float animate-in fade-in-0 zoom-in-[0.98] duration-100 ease-out"
      >
        <div className="p-0.5 pb-1">
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('blockMenu.searchPlaceholder')}
            aria-label={t('blockMenu.searchPlaceholder')}
            className="h-8 w-full rounded-[6px] border border-input bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30"
          />
        </div>

        <div className="px-2 pt-1.5 pb-1 text-[11px] font-medium text-muted-foreground">
          {t(`blockMenu.types.${currentType}`)}
        </div>

        {visibleActions.length === 0 ? (
          <p className="px-2 py-3 text-center text-xs text-muted-foreground">
            {t('blockMenu.noActions')}
          </p>
        ) : (
          <div className="max-h-[300px] overflow-y-auto">
            {primaryGroup.map((a) => renderRow(a, runningIndex++))}
            {primaryGroup.length > 0 && aiGroup.length > 0 ? (
              <div className="my-1 h-px bg-border" />
            ) : null}
            {aiGroup.map((a) => renderRow(a, runningIndex++))}
            {turnGroup.length > 0 ? (
              <>
                {primaryGroup.length > 0 || aiGroup.length > 0 ? (
                  <div className="my-1 h-px bg-border" />
                ) : null}
                <div className="px-2 pt-1 pb-0.5 text-[11px] font-medium text-muted-foreground">
                  {t('blockMenu.turnInto')}
                </div>
                {turnGroup.map((a) => renderRow(a, runningIndex++))}
              </>
            ) : null}
          </div>
        )}

        <div className="mt-1 border-t border-border/80 px-2 pt-2 pb-1 text-[11px] text-muted-foreground tabular-nums">
          {t('blockMenu.stats', { words: stats.words, chars: stats.chars })}
        </div>
      </div>

      {subOpen && subPos && turnIntoActions.length > 0 ? (
        <div
          data-block-submenu
          role="menu"
          aria-label={t('blockMenu.turnInto')}
          onMouseEnter={openSubmenu}
          onMouseLeave={scheduleCloseSubmenu}
          style={{
            left: subPos.left,
            top: subPos.top,
            width: SUBMENU_WIDTH,
            transformOrigin: subPos.origin,
          }}
          className="fixed z-50 max-h-[360px] overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-float animate-in fade-in-0 zoom-in-[0.98] duration-100 ease-out"
        >
          {turnIntoActions.map((opt, i) => {
            const Icon = opt.icon
            const targetId = opt.id.slice('turn:'.length)
            const isCurrent = targetId === currentType
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitem"
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setSubIdx(i)}
                onClick={() => opt.run()}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left text-[13px] transition-colors outline-none',
                  i === subIdx && 'bg-accent text-accent-foreground',
                  isCurrent && 'font-medium text-brand',
                )}
              >
                <Icon
                  className={cn(
                    'size-4 shrink-0',
                    isCurrent ? 'text-brand' : 'text-muted-foreground',
                  )}
                />
                <span className="truncate">{opt.label}</span>
              </button>
            )
          })}
        </div>
      ) : null}
    </>,
    document.body,
  )
}

/**
 * Notion-style left-margin block handle:
 * - Appears on hover next to paragraphs, headings, list items, toggles, callouts, code blocks, etc.
 * - Click opens the block action popover (Turn into, Copy, Duplicate, Delete, Comment, Ask AI, stats).
 * - Pointer drag reorders any block or list item in one atomic ProseMirror transaction, keeping 100%
 *   pure Markdown storage, Undo/Redo, and Yjs live collaboration intact.
 */
export function BlockHandle({
  editor,
  hostRef,
  scrollContainer,
  readOnly,
  onAskAi,
  onComment,
  onMenuOpenChange,
}: {
  editor: Editor
  hostRef: RefObject<HTMLDivElement | null>
  scrollContainer?: HTMLElement | null
  readOnly: boolean
  onAskAi: (
    range: { from: number; to: number },
    anchorRect?: { left: number; top: number; bottom: number },
  ) => void
  onComment: () => void
  onMenuOpenChange?: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const [hovered, setHovered] = useState<HandlePosition | null>(null)
  const [openMenu, setOpenMenu] = useState<OpenMenuState | null>(null)
  const [dragging, setDragging] = useState<{
    source: BlockTarget
    preview: string
    x: number
    y: number
  } | null>(null)
  const [dropLine, setDropLine] = useState<DropIndicator | null>(null)

  const handleBtnRef = useRef<HTMLButtonElement>(null)
  const openMenuRef = useRef(openMenu)
  openMenuRef.current = openMenu
  const draggingRef = useRef(dragging)
  draggingRef.current = dragging
  const dropLineRef = useRef(dropLine)
  dropLineRef.current = dropLine
  const rafRef = useRef<number | null>(null)
  const autoScrollRef = useRef<number | null>(null)
  const pointerYRef = useRef(0)
  const pointerCleanupRef = useRef<(() => void) | null>(null)

  const onMenuOpenChangeRef = useRef(onMenuOpenChange)
  onMenuOpenChangeRef.current = onMenuOpenChange

  const closeMenu = useCallback(() => {
    setOpenMenu(null)
    setBlockHighlight(editor, null)
  }, [editor])

  useEffect(() => {
    onMenuOpenChangeRef.current?.(Boolean(openMenu))
  }, [openMenu])

  // Sync ProseMirror block highlight with open menu or active drag.
  useEffect(() => {
    if (dragging) {
      setBlockHighlight(editor, {
        from: dragging.source.pos,
        to: dragging.source.pos + dragging.source.nodeSize,
        mode: 'dragging',
      })
    } else if (openMenu) {
      setBlockHighlight(editor, {
        from: openMenu.block.pos,
        to: openMenu.block.pos + openMenu.block.nodeSize,
        mode: 'active',
      })
    } else {
      setBlockHighlight(editor, null)
    }
  }, [dragging, editor, openMenu])

  // Clear highlight and any active drag/click window listeners on unmount.
  useEffect(
    () => () => {
      pointerCleanupRef.current?.()
      pointerCleanupRef.current = null
      setBlockHighlight(editor, null)
    },
    [editor],
  )

  // Track mouse movement over the editor (and its left gutter) to position the handle smoothly.
  useEffect(() => {
    if (readOnly) return
    const host = hostRef.current
    const dom = getEditorDom(editor)
    if (!host || !dom) return
    const trackRoot = scrollContainer ?? host

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      if (openMenuRef.current || draggingRef.current) return
      if (e.target instanceof Element && e.target.closest('.fixnote-block-handle')) return
      const clientX = e.clientX
      const clientY = e.clientY
      if (rafRef.current !== null) return
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null
        if (editor.isDestroyed || openMenuRef.current || draggingRef.current) return
        const h = hostRef.current
        if (!h) return
        const block = hitTestBlock(editor, h, clientX, clientY)
        if (!block) {
          setHovered(null)
          return
        }
        const next = computeHandlePosition(editor, h, block)
        setHovered((prev) => {
          if (
            prev &&
            next &&
            prev.block.pos === next.block.pos &&
            prev.block.typeName === next.block.typeName &&
            Math.abs(prev.top - next.top) < 1 &&
            Math.abs(prev.left - next.left) < 1
          ) {
            return prev
          }
          return next
        })
      })
    }

    const onPointerLeave = () => {
      if (openMenuRef.current || draggingRef.current) return
      setHovered(null)
    }

    const onKeyDown = () => {
      if (!openMenuRef.current && !draggingRef.current) setHovered(null)
    }

    const onScroll = () => {
      if (openMenuRef.current) {
        closeMenu()
        return
      }
      if (!draggingRef.current) setHovered(null)
    }

    trackRoot.addEventListener('pointermove', onPointerMove, { passive: true })
    trackRoot.addEventListener('pointerleave', onPointerLeave)
    dom.addEventListener('keydown', onKeyDown)
    scrollContainer?.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
      trackRoot.removeEventListener('pointermove', onPointerMove)
      trackRoot.removeEventListener('pointerleave', onPointerLeave)
      dom.removeEventListener('keydown', onKeyDown)
      scrollContainer?.removeEventListener('scroll', onScroll)
    }
  }, [closeMenu, editor, hostRef, readOnly, scrollContainer])

  // Auto-scroll container gently while dragging near its top or bottom edge.
  useEffect(() => {
    if (!dragging || !scrollContainer) return
    const tick = () => {
      const rect = scrollContainer.getBoundingClientRect()
      const y = pointerYRef.current
      if (y < rect.top + EDGE_SCROLL_PX) {
        const strength = (rect.top + EDGE_SCROLL_PX - y) / EDGE_SCROLL_PX
        scrollContainer.scrollTop -= Math.ceil(strength * 14)
      } else if (y > rect.bottom - EDGE_SCROLL_PX) {
        const strength = (y - (rect.bottom - EDGE_SCROLL_PX)) / EDGE_SCROLL_PX
        scrollContainer.scrollTop += Math.ceil(strength * 14)
      }
      autoScrollRef.current = requestAnimationFrame(tick)
    }
    autoScrollRef.current = requestAnimationFrame(tick)
    return () => {
      if (autoScrollRef.current !== null) cancelAnimationFrame(autoScrollRef.current)
      autoScrollRef.current = null
    }
  }, [dragging, scrollContainer])

  // Close transient menu/drag state if the editor turns read-only or its host resizes (e.g. sidebar/chat toggle).
  useEffect(() => {
    if (!readOnly) return
    pointerCleanupRef.current?.()
    pointerCleanupRef.current = null
    setOpenMenu(null)
    setHovered(null)
    setDragging(null)
    setDropLine(null)
    setBlockHighlight(editor, null)
  }, [editor, readOnly])

  useEffect(() => {
    if (!openMenu) return
    const host = hostRef.current
    if (!host || typeof ResizeObserver === 'undefined') return
    let initial = true
    const ro = new ResizeObserver(() => {
      if (initial) {
        initial = false
        return
      }
      closeMenu()
    })
    ro.observe(host)
    return () => ro.disconnect()
  }, [closeMenu, hostRef, openMenu])

  // Pointer-driven click-or-drag interaction on the 6-dot handle.
  const onHandlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || readOnly) return
    e.preventDefault()
    e.stopPropagation()

    // Ensure no stale window listeners remain from a cancelled or interrupted interaction.
    pointerCleanupRef.current?.()
    pointerCleanupRef.current = null

    const currentMenu = openMenuRef.current
    const activeHandlePos = currentMenu?.handlePos ?? hovered
    // Dismiss an already-open popover immediately on pointerdown so cancelled presses or
    // lost pointerup events can never leave it stuck on screen.
    if (currentMenu) closeMenu()
    if (!activeHandlePos) return

    const pointerId = e.pointerId
    const startX = e.clientX
    const startY = e.clientY
    const source = resolveBlock(
      editor.state.doc,
      activeHandlePos.block.pos,
      activeHandlePos.block.typeName,
    )
    if (!source) return

    const wasMenuOpen = Boolean(currentMenu)
    const sourceNode = editor.state.doc.nodeAt(source.pos)
    const preview =
      sourceNode?.textContent.trim().slice(0, 60) ||
      t(`blockMenu.types.${blockTypeKey(editor.state.doc, source)}`)

    let didDrag = false
    let dragBlocks: BlockTarget[] | null = null
    let dragRaf = 0
    let pendingX = startX
    let pendingY = startY
    pointerYRef.current = startY

    const cleanup = () => {
      if (pointerCleanupRef.current === cleanup) pointerCleanupRef.current = null
      if (dragRaf) {
        cancelAnimationFrame(dragRaf)
        dragRaf = 0
      }
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onCancel, true)
      window.removeEventListener('keydown', onEsc, true)
      window.removeEventListener('blur', onCancel)
      document.body.style.userSelect = ''
    }

    const flushDragFrame = () => {
      dragRaf = 0
      setDragging({ source, preview, x: pendingX, y: pendingY })
      const host = hostRef.current
      if (host && dragBlocks) {
        const nextDrop = computeDropIndicator(editor, host, source, pendingY, dragBlocks)
        dropLineRef.current = nextDrop
        setDropLine(nextDrop)
      }
    }

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      pendingX = ev.clientX
      pendingY = ev.clientY
      pointerYRef.current = ev.clientY
      if (!didDrag) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) return
        didDrag = true
        dragBlocks = listAddressableBlocks(editor.state.doc)
        setOpenMenu(null)
        document.body.style.userSelect = 'none'
      }
      if (!dragRaf) dragRaf = requestAnimationFrame(flushDragFrame)
    }

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      if (didDrag && dragRaf) flushDragFrame()
      cleanup()
      if (didDrag) {
        const drop = dropLineRef.current
        setDragging(null)
        setDropLine(null)
        setHovered(null)
        if (drop) {
          moveBlock(editor, source, drop.target, drop.side)
        }
        return
      }
      // Click (moved < threshold): toggle the Notion-style action popover.
      if (wasMenuOpen || (openMenuRef.current && openMenuRef.current.block.pos === source.pos)) {
        closeMenu()
        return
      }
      const btn = handleBtnRef.current
      const rect = btn
        ? btn.getBoundingClientRect()
        : {
            left: startX,
            right: startX + HANDLE_WIDTH,
            top: startY,
            bottom: startY + HANDLE_HEIGHT,
          }
      setOpenMenu({
        block: source,
        handlePos: activeHandlePos,
        anchorRect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
      })
    }

    const onCancel = (ev?: Event) => {
      if (ev instanceof PointerEvent && ev.pointerId !== pointerId) return
      cleanup()
      setDragging(null)
      setDropLine(null)
    }

    const onEsc = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      onCancel()
    }

    pointerCleanupRef.current = cleanup
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onCancel, true)
    window.addEventListener('keydown', onEsc, true)
    window.addEventListener('blur', onCancel)
  }

  if (readOnly) return null

  const activeHandle = openMenu ? openMenu.handlePos : hovered

  return (
    <>
      {activeHandle && !dragging ? (
        <button
          ref={handleBtnRef}
          type="button"
          contentEditable={false}
          aria-label={t('blockMenu.handleLabel')}
          aria-haspopup="menu"
          aria-expanded={Boolean(openMenu)}
          title={t('blockMenu.handleLabel')}
          onPointerDown={onHandlePointerDown}
          style={{
            top: activeHandle.top,
            left: activeHandle.left,
            width: HANDLE_WIDTH,
            height: HANDLE_HEIGHT,
          }}
          className={cn(
            'fixnote-block-handle pointer-coarse:hidden absolute z-20 flex items-center justify-center rounded text-muted-foreground/55 transition-colors duration-100 hover:bg-accent hover:text-foreground cursor-grab active:cursor-grabbing',
            openMenu && 'bg-accent text-foreground',
          )}
        >
          <GripVertical className="size-3.5" />
        </button>
      ) : null}

      {dropLine ? (
        <div
          aria-hidden="true"
          style={{ top: dropLine.top, left: dropLine.left, width: dropLine.width }}
          className="fixnote-block-drop-line pointer-events-none absolute z-30"
        />
      ) : null}

      {dragging
        ? createPortal(
            <div
              aria-hidden="true"
              style={{
                position: 'fixed',
                left: dragging.x + 14,
                top: dragging.y - 14,
              }}
              className="pointer-events-none z-50 flex max-w-[240px] items-center gap-1.5 rounded-lg border bg-popover/95 px-2.5 py-1.5 text-xs font-medium text-popover-foreground shadow-float backdrop-blur-sm"
            >
              <GripVertical className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{dragging.preview}</span>
            </div>,
            document.body,
          )
        : null}

      {openMenu ? (
        <BlockActionPopover
          editor={editor}
          menu={openMenu}
          onClose={closeMenu}
          onAskAi={onAskAi}
          onComment={onComment}
        />
      ) : null}
    </>
  )
}
