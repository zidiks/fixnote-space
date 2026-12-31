import type { Editor } from '@tiptap/core'
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { getEditorView } from './editor-view'

export interface MenuSelectionRange {
  from: number
  to: number
}

type Meta = { set: MenuSelectionRange } | { clear: true }

interface MenuSelectionState {
  range: MenuSelectionRange | null
  decorations: DecorationSet
}

const key = new PluginKey<MenuSelectionState>('fixnoteMenuSelection')

/** Returns true when a pointer down is a context-menu gesture (right-click, or Ctrl+click on Apple). */
export function isContextClick(
  event: { button: number; ctrlKey: boolean },
  apple: boolean,
): boolean {
  return event.button === 2 || (apple && event.button === 0 && event.ctrlKey)
}

/** Clamps a document selection range into `[0, docSize]`, returning null if it collapses. */
export function clampMenuRange(
  range: MenuSelectionRange,
  docSize: number,
): MenuSelectionRange | null {
  const from = Math.max(0, Math.min(range.from, docSize))
  const to = Math.max(from, Math.min(range.to, docSize))
  return from < to ? { from, to } : null
}

/**
 * Keeps the active editor selection visually highlighted while the right-click context menu has
 * focus (on macOS WKWebView / Safari, blurring a contenteditable hides native `::selection`).
 */
export const MenuSelectionExtension = Extension.create({
  name: 'menuSelection',
  addProseMirrorPlugins() {
    return [
      new Plugin<MenuSelectionState>({
        key,
        state: {
          init: (): MenuSelectionState => ({ range: null, decorations: DecorationSet.empty }),
          apply(tr, prev): MenuSelectionState {
            const meta = tr.getMeta(key) as Meta | undefined
            if (meta && 'clear' in meta) return { range: null, decorations: DecorationSet.empty }
            if (meta && 'set' in meta) {
              const clamped = clampMenuRange(meta.set, tr.doc.content.size)
              if (!clamped) return { range: null, decorations: DecorationSet.empty }
              return {
                range: clamped,
                decorations: DecorationSet.create(tr.doc, [
                  Decoration.inline(clamped.from, clamped.to, { class: 'fixnote-menu-selection' }),
                ]),
              }
            }
            if (!prev.range || !tr.docChanged) return prev
            const from = tr.mapping.map(prev.range.from, 1)
            const to = tr.mapping.map(prev.range.to, -1)
            if (from >= to) return { range: null, decorations: DecorationSet.empty }
            return {
              range: { from, to },
              decorations: prev.decorations.map(tr.mapping, tr.doc),
            }
          },
        },
        props: {
          decorations: (state) => key.getState(state)?.decorations,
        },
      }),
    ]
  },
})

export function setMenuSelection(editor: Editor, range: MenuSelectionRange | null) {
  const view = getEditorView(editor)
  if (!view) return
  view.dispatch(
    editor.state.tr
      .setMeta(key, range ? { set: range } : { clear: true })
      .setMeta('addToHistory', false),
  )
}
