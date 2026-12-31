import { redactProtectedReferences } from '@fixnote/core'
import { i18n } from '@fixnote/i18n'
import type { Editor } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import type { NodeView } from '@tiptap/pm/view'
import { toast } from 'sonner'
import { readFixnoteTheme, subscribeFixnoteTheme } from './app-sandbox'
import { getEditorDom } from './editor-view'
import {
  consumeMermaidOpenSplit,
  downloadMermaidSvg,
  isMermaidLanguage,
  mountMermaidSvg,
  renderMermaidSvg,
} from './mermaid-render'

type MermaidViewMode = 'preview' | 'split' | 'code'

const RENDER_DEBOUNCE_MS = 220
const MIN_BLOCK_WIDTH_PX = 320

function iconSvg(paths: readonly string[], size = 14): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.85')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  for (const d of paths) {
    const p = document.createElementNS(ns, 'path')
    p.setAttribute('d', d)
    svg.append(p)
  }
  return svg
}

const ICONS = {
  diagram: [
    'M3 3h6v6H3z',
    'M15 15h6v6h-6z',
    'M15 3h6v6h-6z',
    'M9 6h6',
    'M18 9v6',
    'M6 9v6a3 3 0 0 0 3 3h6',
  ],
  chevronDown: ['M6 9l6 6 6-6'],
  splitView: ['M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z', 'M4 12h16'],
  zoomIn: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M21 21l-4.35-4.35', 'M11 8v6', 'M8 11h6'],
  copy: [
    'M8 8m0 2a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2z',
    'M16 8v-2a2 2 0 0 0 -2 -2h-8a2 2 0 0 0 -2 2v8a2 2 0 0 0 2 2h2',
  ],
  check: ['M20 6 9 17l-5-5'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3'],
  dots: ['M12 12h.01', 'M19 12h.01', 'M5 12h.01'],
  plus: ['M12 5v14', 'M5 12h14'],
  minus: ['M5 12h14'],
  reset: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'],
  close: ['M18 6 6 18', 'M6 6l12 12'],
  alert: [
    'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z',
    'M12 9v4',
    'M12 17h.01',
  ],
} as const

/**
 * Interactive fullscreen Zoom & Pan lightbox for Mermaid diagrams (Notion fullscreen + Obsidian
 * Mermaid Zoom). Shared by editor blocks and AI chat diagrams.
 */
export function openMermaidLightbox(svgMarkup: string, sourceCode: string): () => void {
  const overlay = document.createElement('div')
  overlay.className = 'fx-mermaid-lightbox'
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-label', i18n.t('mermaid.label'))

  let scale = 1
  let tx = 0
  let ty = 0
  let dragging = false
  let startX = 0
  let startY = 0
  let startTx = 0
  let startTy = 0

  const toolbar = document.createElement('div')
  toolbar.className = 'fx-mermaid-lightbox-bar'

  const title = document.createElement('div')
  title.className = 'fx-mermaid-lightbox-title'
  title.append(iconSvg(ICONS.diagram, 14), document.createTextNode(i18n.t('mermaid.label')))

  const zoomGroup = document.createElement('div')
  zoomGroup.className = 'fx-mermaid-lightbox-group'

  const zoomOutBtn = document.createElement('button')
  zoomOutBtn.type = 'button'
  zoomOutBtn.className = 'fx-mermaid-lightbox-btn'
  zoomOutBtn.title = i18n.t('mermaid.zoomOut')
  zoomOutBtn.setAttribute('aria-label', i18n.t('mermaid.zoomOut'))
  zoomOutBtn.append(iconSvg(ICONS.minus, 14))

  const zoomPct = document.createElement('button')
  zoomPct.type = 'button'
  zoomPct.className = 'fx-mermaid-lightbox-pct'
  zoomPct.title = i18n.t('mermaid.resetZoom')
  zoomPct.textContent = '100%'

  const zoomInBtn = document.createElement('button')
  zoomInBtn.type = 'button'
  zoomInBtn.className = 'fx-mermaid-lightbox-btn'
  zoomInBtn.title = i18n.t('mermaid.zoomIn')
  zoomInBtn.setAttribute('aria-label', i18n.t('mermaid.zoomIn'))
  zoomInBtn.append(iconSvg(ICONS.plus, 14))

  const resetBtn = document.createElement('button')
  resetBtn.type = 'button'
  resetBtn.className = 'fx-mermaid-lightbox-btn'
  resetBtn.title = i18n.t('mermaid.resetZoom')
  resetBtn.setAttribute('aria-label', i18n.t('mermaid.resetZoom'))
  resetBtn.append(iconSvg(ICONS.reset, 14))

  zoomGroup.append(zoomOutBtn, zoomPct, zoomInBtn, resetBtn)

  const actionGroup = document.createElement('div')
  actionGroup.className = 'fx-mermaid-lightbox-group'

  const copySvgBtn = document.createElement('button')
  copySvgBtn.type = 'button'
  copySvgBtn.className = 'fx-mermaid-lightbox-pill'
  copySvgBtn.textContent = i18n.t('mermaid.copySvg')
  copySvgBtn.addEventListener('click', () => {
    void navigator.clipboard
      .writeText(svgMarkup)
      .then(() => toast(i18n.t('mermaid.svgCopied')))
      .catch(() => undefined)
  })

  const copyCodeBtn = document.createElement('button')
  copyCodeBtn.type = 'button'
  copyCodeBtn.className = 'fx-mermaid-lightbox-pill'
  copyCodeBtn.textContent = i18n.t('mermaid.copyCode')
  copyCodeBtn.addEventListener('click', () => {
    void navigator.clipboard
      .writeText(redactProtectedReferences(sourceCode))
      .then(() => toast(i18n.t('mermaid.codeCopied')))
      .catch(() => undefined)
  })

  const downloadBtn = document.createElement('button')
  downloadBtn.type = 'button'
  downloadBtn.className = 'fx-mermaid-lightbox-btn'
  downloadBtn.title = i18n.t('mermaid.downloadSvg')
  downloadBtn.setAttribute('aria-label', i18n.t('mermaid.downloadSvg'))
  downloadBtn.append(iconSvg(ICONS.download, 14))
  downloadBtn.addEventListener('click', () => downloadMermaidSvg(svgMarkup))

  const closeBtn = document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'fx-mermaid-lightbox-btn'
  closeBtn.title = i18n.t('window.close')
  closeBtn.setAttribute('aria-label', i18n.t('window.close'))
  closeBtn.append(iconSvg(ICONS.close, 15))

  actionGroup.append(copySvgBtn, copyCodeBtn, downloadBtn, closeBtn)
  toolbar.append(title, zoomGroup, actionGroup)

  const stage = document.createElement('div')
  stage.className = 'fx-mermaid-lightbox-stage'

  const canvas = document.createElement('div')
  canvas.className = 'fx-mermaid-lightbox-canvas'
  const svgEl = mountMermaidSvg(canvas, svgMarkup, { fitWidth: false })
  if (svgEl) {
    svgEl.style.maxWidth = '82vw'
    svgEl.style.maxHeight = '76vh'
    svgEl.style.width = 'auto'
    svgEl.style.height = 'auto'
  }
  stage.append(canvas)
  overlay.append(toolbar, stage)

  const applyTransform = () => {
    canvas.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`
    zoomPct.textContent = `${Math.round(scale * 100)}%`
  }

  const clampScale = (next: number) => Math.max(0.25, Math.min(5, next))
  const setZoom = (next: number) => {
    scale = clampScale(next)
    applyTransform()
  }
  const reset = () => {
    scale = 1
    tx = 0
    ty = 0
    applyTransform()
  }

  zoomInBtn.addEventListener('click', () => setZoom(scale * 1.25))
  zoomOutBtn.addEventListener('click', () => setZoom(scale / 1.25))
  zoomPct.addEventListener('click', reset)
  resetBtn.addEventListener('click', reset)

  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12
      const next = clampScale(scale * factor)
      const ratio = next / scale
      const rect = stage.getBoundingClientRect()
      const cx = e.clientX - (rect.left + rect.width / 2)
      const cy = e.clientY - (rect.top + rect.height / 2)
      tx = cx - (cx - tx) * ratio
      ty = cy - (cy - ty) * ratio
      scale = next
      applyTransform()
    },
    { passive: false },
  )

  stage.addEventListener('dblclick', (e) => {
    e.preventDefault()
    reset()
  })

  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    dragging = true
    startX = e.clientX
    startY = e.clientY
    startTx = tx
    startTy = ty
    stage.classList.add('is-dragging')
    stage.setPointerCapture(e.pointerId)
  })
  stage.addEventListener('pointermove', (e) => {
    if (!dragging) return
    tx = startTx + (e.clientX - startX)
    ty = startTy + (e.clientY - startY)
    applyTransform()
  })
  const stopDrag = () => {
    if (!dragging) return
    dragging = false
    stage.classList.remove('is-dragging')
  }
  stage.addEventListener('pointerup', stopDrag)
  stage.addEventListener('pointercancel', stopDrag)

  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    window.removeEventListener('keydown', onKey, true)
    overlay.remove()
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault()
      setZoom(scale * 1.25)
    } else if (e.key === '-') {
      e.preventDefault()
      setZoom(scale / 1.25)
    } else if (e.key === '0') {
      e.preventDefault()
      reset()
    }
  }

  closeBtn.addEventListener('click', close)
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close()
  })
  window.addEventListener('keydown', onKey, true)
  document.body.append(overlay)
  closeBtn.focus({ preventScroll: true })
  return close
}

/**
 * Notion-inspired Mermaid `NodeView` stored as a standard `codeBlock` (`language = 'mermaid'`).
 * - Clean seamless muted surface with zero chrome at rest.
 * - Floating white pill toolbar on hover (`Mermaid ▾ | Split | Zoom | Download | Copy | ⋯`).
 * - Seamless vertical Split mode (syntax-highlighted code above, live diagram centered below).
 * - Side edge resize handles on hover for effortless width adjustment.
 * - Keeps ProseMirror's `contentDOM` (`<code>`) mounted at all times for Yjs, Undo, and Markdown.
 */
export function createMermaidBlockNodeView(
  node: PmNode,
  editor: Editor,
  getPos: (() => number | undefined) | boolean,
): NodeView {
  let current = node
  let destroyed = false
  let visible = typeof IntersectionObserver === 'undefined'
  let renderGen = 0
  let renderTimer: ReturnType<typeof setTimeout> | undefined
  let copyTimer: ReturnType<typeof setTimeout> | undefined
  let lastValidSvg = ''
  let wasSelectionInside = false
  let closeLightbox: (() => void) | null = null
  let openMenu: HTMLElement | null = null
  let openMenuAnchor: HTMLElement | null = null

  const editable = editor.isEditable
  const initialText = current.textContent
  const shouldOpenSplit = editable && (!initialText.trim() || consumeMermaidOpenSplit(initialText))
  let mode: MermaidViewMode = shouldOpenSplit ? 'split' : 'preview'
  const availableModes: MermaidViewMode[] = editable
    ? ['preview', 'split', 'code']
    : ['preview', 'code']

  const wrapper = document.createElement('div')
  wrapper.className = 'fixnote-mermaid-block'
  wrapper.dataset.mode = mode
  if (!editable) wrapper.dataset.readonly = 'true'

  const closePopupMenu = () => {
    if (!openMenu) return
    openMenu.remove()
    openMenu = null
    openMenuAnchor = null
    wrapper.classList.remove('has-menu')
    window.removeEventListener('pointerdown', onOutsideMenuClick, true)
    window.removeEventListener('contextmenu', onOutsideMenuContext, true)
    window.removeEventListener('keydown', onMenuEsc, true)
    window.removeEventListener('scroll', onOutsideMenuScroll, true)
    window.removeEventListener('blur', closePopupMenu)
  }

  const onOutsideMenuClick = (e: PointerEvent) => {
    const target = e.target as Node | null
    if (!target) return
    if (openMenu?.contains(target) || openMenuAnchor?.contains(target)) return
    closePopupMenu()
  }
  const onOutsideMenuContext = (e: MouseEvent) => {
    const target = e.target as Node | null
    if (target && openMenu?.contains(target)) return
    closePopupMenu()
  }
  const onOutsideMenuScroll = (e: Event) => {
    const target = e.target instanceof Node ? e.target : null
    if (target && openMenu?.contains(target)) return
    closePopupMenu()
  }
  const onMenuEsc = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closePopupMenu()
    }
  }

  const focusCodeEnd = () => {
    if (!editable || typeof getPos !== 'function' || editor.isDestroyed) return
    const pos = getPos()
    if (typeof pos !== 'number') return
    const target = pos + 1 + current.content.size
    requestAnimationFrame(() => {
      if (destroyed || editor.isDestroyed) return
      editor.chain().focus().setTextSelection(target).run()
    })
  }

  const moveSelectionOutside = () => {
    if (!editable || typeof getPos !== 'function' || editor.isDestroyed) return
    const pos = getPos()
    if (typeof pos !== 'number') return
    const { from, to } = editor.state.selection
    const end = pos + current.nodeSize
    if (from >= pos && to <= end) {
      getEditorDom(editor)?.blur()
    }
  }

  const setMode = (next: MermaidViewMode, opts?: { focusEditor?: boolean }) => {
    if (!availableModes.includes(next)) return
    mode = next
    wrapper.dataset.mode = mode
    splitBtn.classList.toggle('is-active', mode === 'split' || (!editable && mode === 'code'))
    if (mode !== 'code') scheduleRender(true)
    if (mode === 'preview') moveSelectionOutside()
    else if (opts?.focusEditor) focusCodeEnd()
  }

  // ── Floating Notion pill toolbar (hover / focus-within) ─────────────────
  const pill = document.createElement('div')
  pill.className = 'fixnote-mermaid-pill'
  pill.contentEditable = 'false'

  const openModeDropdown = (anchor: HTMLElement, includeActions: boolean) => {
    closePopupMenu()
    const menu = document.createElement('div')
    menu.className = 'fixnote-mermaid-popover'
    menu.setAttribute('role', 'menu')

    const addItem = (
      label: string,
      onClick: () => void,
      opts?: { active?: boolean; danger?: boolean },
    ) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.role = 'menuitem'
      btn.className = `fixnote-mermaid-popover-item${opts?.active ? ' is-active' : ''}${opts?.danger ? ' is-danger' : ''}`
      const text = document.createElement('span')
      text.textContent = label
      btn.append(text)
      if (opts?.active) btn.append(iconSvg(ICONS.check, 13))
      btn.addEventListener('mousedown', (e) => e.preventDefault())
      btn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        closePopupMenu()
        onClick()
      })
      menu.append(btn)
    }

    const addSep = () => {
      const sep = document.createElement('div')
      sep.className = 'fixnote-mermaid-popover-sep'
      menu.append(sep)
    }

    for (const m of availableModes) {
      addItem(i18n.t(`mermaid.${m}`), () => setMode(m, { focusEditor: m !== 'preview' }), {
        active: m === mode,
      })
    }

    if (includeActions) {
      addSep()
      if (lastValidSvg) {
        addItem(i18n.t('mermaid.copySvg'), () => {
          void navigator.clipboard
            .writeText(lastValidSvg)
            .then(() => toast(i18n.t('mermaid.svgCopied')))
            .catch(() => undefined)
        })
        addItem(i18n.t('mermaid.downloadSvg'), () => downloadMermaidSvg(lastValidSvg))
      }
      addItem(i18n.t('mermaid.copyCode'), () => {
        void navigator.clipboard
          .writeText(redactProtectedReferences(current.textContent))
          .then(() => toast(i18n.t('mermaid.codeCopied')))
          .catch(() => undefined)
      })
      if (editable && typeof getPos === 'function') {
        addSep()
        addItem(
          i18n.t('blockMenu.delete'),
          () => {
            const pos = getPos()
            if (typeof pos !== 'number' || editor.isDestroyed) return
            editor
              .chain()
              .focus()
              .deleteRange({ from: pos, to: pos + current.nodeSize })
              .run()
          },
          { danger: true },
        )
      }
    }

    const rect = anchor.getBoundingClientRect()
    menu.style.top = `${Math.min(window.innerHeight - 220, rect.bottom + 6)}px`
    menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 188))}px`
    document.body.append(menu)
    openMenu = menu
    openMenuAnchor = anchor
    wrapper.classList.add('has-menu')
    window.addEventListener('pointerdown', onOutsideMenuClick, true)
    window.addEventListener('contextmenu', onOutsideMenuContext, true)
    window.addEventListener('keydown', onMenuEsc, true)
    window.addEventListener('scroll', onOutsideMenuScroll, true)
    window.addEventListener('blur', closePopupMenu)
  }

  const langBtn = document.createElement('button')
  langBtn.type = 'button'
  langBtn.className = 'fixnote-mermaid-lang-btn'
  langBtn.append(document.createTextNode(i18n.t('mermaid.label')), iconSvg(ICONS.chevronDown, 12))
  langBtn.addEventListener('mousedown', (e) => e.preventDefault())
  langBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (openMenu && openMenuAnchor === langBtn) closePopupMenu()
    else openModeDropdown(langBtn, false)
  })

  const divider = document.createElement('span')
  divider.className = 'fixnote-mermaid-pill-sep'

  const splitBtn = document.createElement('button')
  splitBtn.type = 'button'
  splitBtn.className = `fixnote-mermaid-icon-btn${mode === 'split' ? ' is-active' : ''}`
  splitBtn.title = editable ? i18n.t('mermaid.split') : i18n.t('mermaid.code')
  splitBtn.setAttribute('aria-label', splitBtn.title)
  splitBtn.append(iconSvg(ICONS.splitView, 14))
  splitBtn.addEventListener('mousedown', (e) => e.preventDefault())
  splitBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (editable) {
      setMode(mode === 'preview' ? 'split' : 'preview', { focusEditor: mode === 'preview' })
    } else {
      setMode(mode === 'preview' ? 'code' : 'preview')
    }
  })

  const zoomBtn = document.createElement('button')
  zoomBtn.type = 'button'
  zoomBtn.className = 'fixnote-mermaid-icon-btn'
  zoomBtn.title = i18n.t('mermaid.expand')
  zoomBtn.setAttribute('aria-label', i18n.t('mermaid.expand'))
  zoomBtn.append(iconSvg(ICONS.zoomIn, 14))
  zoomBtn.disabled = true
  zoomBtn.addEventListener('mousedown', (e) => e.preventDefault())
  zoomBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (!lastValidSvg) return
    closeLightbox?.()
    closeLightbox = openMermaidLightbox(lastValidSvg, current.textContent)
  })

  const downloadBtn = document.createElement('button')
  downloadBtn.type = 'button'
  downloadBtn.className = 'fixnote-mermaid-icon-btn'
  downloadBtn.title = i18n.t('mermaid.downloadSvg')
  downloadBtn.setAttribute('aria-label', i18n.t('mermaid.downloadSvg'))
  downloadBtn.append(iconSvg(ICONS.download, 14))
  downloadBtn.disabled = true
  downloadBtn.addEventListener('mousedown', (e) => e.preventDefault())
  downloadBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (lastValidSvg) downloadMermaidSvg(lastValidSvg)
  })

  const copyBtn = document.createElement('button')
  copyBtn.type = 'button'
  copyBtn.className = 'fixnote-mermaid-icon-btn'
  const setCopied = (copied: boolean) => {
    const label = i18n.t(copied ? 'privacy.copied' : 'mermaid.copyCode')
    copyBtn.title = label
    copyBtn.setAttribute('aria-label', label)
    copyBtn.classList.toggle('is-copied', copied)
    copyBtn.replaceChildren(iconSvg(copied ? ICONS.check : ICONS.copy, 14))
  }
  setCopied(false)
  copyBtn.addEventListener('mousedown', (e) => e.preventDefault())
  copyBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    const safeText = redactProtectedReferences(current.textContent)
    void navigator.clipboard
      .writeText(safeText)
      .then(() => {
        setCopied(true)
        clearTimeout(copyTimer)
        copyTimer = setTimeout(() => setCopied(false), 1600)
      })
      .catch(() => undefined)
  })

  const moreBtn = document.createElement('button')
  moreBtn.type = 'button'
  moreBtn.className = 'fixnote-mermaid-icon-btn'
  moreBtn.title = i18n.t('mermaid.label')
  moreBtn.setAttribute('aria-label', i18n.t('mermaid.label'))
  moreBtn.append(iconSvg(ICONS.dots, 14))
  moreBtn.addEventListener('mousedown', (e) => e.preventDefault())
  moreBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (openMenu && openMenuAnchor === moreBtn) closePopupMenu()
    else openModeDropdown(moreBtn, true)
  })

  pill.append(langBtn, divider, splitBtn, zoomBtn, downloadBtn, copyBtn, moreBtn)

  // ── Seamless surface body (code above, live centered diagram below) ─────
  const body = document.createElement('div')
  body.className = 'fixnote-mermaid-body'

  const codePane = document.createElement('div')
  codePane.className = 'fixnote-mermaid-code-pane'
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  pre.append(code)
  codePane.append(pre)

  const previewPane = document.createElement('div')
  previewPane.className = 'fixnote-mermaid-preview-pane'
  previewPane.contentEditable = 'false'

  const canvas = document.createElement('div')
  canvas.className = 'fixnote-mermaid-canvas'
  if (editable) {
    canvas.title = i18n.t('mermaid.doubleClickEdit')
    canvas.addEventListener('dblclick', (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (mode === 'preview') setMode('split', { focusEditor: true })
    })
  }

  const errorBar = document.createElement('div')
  errorBar.className = 'fixnote-mermaid-error'
  errorBar.hidden = true
  const errorIcon = iconSvg(ICONS.alert, 13)
  const errorText = document.createElement('span')
  errorText.className = 'fixnote-mermaid-error-text'
  errorBar.append(errorIcon, errorText)

  previewPane.append(canvas, errorBar)
  body.append(codePane, previewPane)

  // ── Notion side edge resize handles (left & right vertical bars on hover) ──
  const makeEdgeHandle = (side: 'left' | 'right') => {
    const handle = document.createElement('div')
    handle.className = `fixnote-mermaid-edge fixnote-mermaid-edge-${side}`
    handle.contentEditable = 'false'
    const bar = document.createElement('span')
    bar.className = 'fixnote-mermaid-edge-bar'
    handle.append(bar)
    handle.addEventListener('dblclick', (e) => {
      e.preventDefault()
      e.stopPropagation()
      wrapper.style.maxWidth = ''
    })
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      handle.setPointerCapture(e.pointerId)
      const parentW = wrapper.parentElement?.clientWidth ?? wrapper.offsetWidth
      const startW = wrapper.offsetWidth
      const startX = e.clientX
      const dir = side === 'right' ? 1 : -1
      let raf = 0
      let nextW = startW
      wrapper.classList.add('is-resizing')
      const onMove = (ev: PointerEvent) => {
        const delta = (ev.clientX - startX) * dir * 2
        nextW = Math.max(MIN_BLOCK_WIDTH_PX, Math.min(parentW, Math.round(startW + delta)))
        if (!raf) {
          raf = requestAnimationFrame(() => {
            raf = 0
            wrapper.style.maxWidth = nextW >= parentW - 6 ? '' : `${nextW}px`
          })
        }
      }
      const onUp = () => {
        if (raf) cancelAnimationFrame(raf)
        wrapper.classList.remove('is-resizing')
        handle.removeEventListener('pointermove', onMove)
        handle.removeEventListener('pointerup', onUp)
        handle.removeEventListener('pointercancel', onUp)
      }
      handle.addEventListener('pointermove', onMove)
      handle.addEventListener('pointerup', onUp)
      handle.addEventListener('pointercancel', onUp)
    })
    return handle
  }

  const leftHandle = makeEdgeHandle('left')
  const rightHandle = makeEdgeHandle('right')

  wrapper.append(pill, leftHandle, rightHandle, body)

  // Mod+Enter inside the Mermaid code editor collapses cleanly back to Preview.
  const onCodeKeyDown = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && mode !== 'preview') {
      e.preventDefault()
      e.stopPropagation()
      setMode('preview')
    }
  }
  codePane.addEventListener('keydown', onCodeKeyDown)

  // ── Render pipeline (debounced, serialized, theme-aware, preserves last valid SVG) ──
  const runRender = () => {
    if (destroyed || !visible || mode === 'code') return
    const source = current.textContent
    const theme = readFixnoteTheme().mode
    const seq = ++renderGen

    if (!source.trim()) {
      lastValidSvg = ''
      zoomBtn.disabled = true
      downloadBtn.disabled = true
      errorBar.hidden = true
      canvas.classList.remove('is-stale')
      const emptyEl = document.createElement('div')
      emptyEl.className = 'fixnote-mermaid-empty'
      emptyEl.textContent = i18n.t('mermaid.empty')
      canvas.replaceChildren(emptyEl)
      return
    }

    if (!lastValidSvg) {
      const loadingEl = document.createElement('div')
      loadingEl.className = 'fixnote-mermaid-empty'
      loadingEl.textContent = i18n.t('mermaid.loading')
      canvas.replaceChildren(loadingEl)
    }

    void renderMermaidSvg(source, theme).then((result) => {
      if (destroyed || seq !== renderGen) return
      if (result.ok) {
        lastValidSvg = result.svg
        zoomBtn.disabled = false
        downloadBtn.disabled = false
        errorBar.hidden = true
        canvas.classList.remove('is-stale')
        mountMermaidSvg(canvas, result.svg, { fitWidth: true })
        return
      }
      if (result.empty) return
      errorText.textContent = `${i18n.t('mermaid.syntaxError')}: ${result.error}`
      errorBar.hidden = false
      if (lastValidSvg) {
        canvas.classList.add('is-stale')
      } else {
        canvas.replaceChildren()
      }
    })
  }

  const scheduleRender = (immediate = false) => {
    clearTimeout(renderTimer)
    if (immediate) runRender()
    else renderTimer = setTimeout(runRender, RENDER_DEBOUNCE_MS)
  }

  const unsubTheme = subscribeFixnoteTheme(() => {
    if (mode !== 'code') scheduleRender(true)
  })

  const onSelectionUpdate = () => {
    if (destroyed || !editable || typeof getPos !== 'function' || editor.isDestroyed) return
    const pos = getPos()
    if (typeof pos !== 'number') return
    const { from, to } = editor.state.selection
    const inside = from > pos && to < pos + current.nodeSize
    if (inside && !wasSelectionInside && mode === 'preview') {
      setMode('split')
    }
    wasSelectionInside = inside
  }
  editor.on('selectionUpdate', onSelectionUpdate)

  let io: IntersectionObserver | null = null
  if (typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          visible = true
          io?.disconnect()
          io = null
          scheduleRender(true)
        }
      },
      { rootMargin: '250px 0px' },
    )
    io.observe(wrapper)
  } else {
    scheduleRender(true)
  }

  return {
    dom: wrapper,
    contentDOM: code,
    stopEvent: (event) => {
      const target = event.target instanceof Node ? event.target : null
      if (!target) return false
      if (code.contains(target) || target === pre) return false
      return (
        pill.contains(target) ||
        previewPane.contains(target) ||
        leftHandle.contains(target) ||
        rightHandle.contains(target)
      )
    },
    ignoreMutation: (mutation) => {
      if (mutation.type === 'selection') return false
      return !code.contains(mutation.target)
    },
    update: (updated) => {
      if (updated.type !== current.type) return false
      if (!isMermaidLanguage(updated.attrs.language)) return false
      const textChanged = updated.textContent !== current.textContent
      current = updated
      if (textChanged && mode !== 'code') {
        scheduleRender(false)
      }
      return true
    },
    destroy: () => {
      destroyed = true
      clearTimeout(renderTimer)
      clearTimeout(copyTimer)
      closePopupMenu()
      codePane.removeEventListener('keydown', onCodeKeyDown)
      editor.off('selectionUpdate', onSelectionUpdate)
      unsubTheme()
      io?.disconnect()
      closeLightbox?.()
    },
  }
}
