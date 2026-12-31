import type { Editor } from '@tiptap/core'
import type { EditorView } from '@tiptap/pm/view'

/**
 * Safely returns the live ProseMirror `EditorView` when the Tiptap editor is mounted and not
 * destroyed, or `null` otherwise.
 *
 * In Tiptap v3, accessing properties like `editor.view.dom` (even via optional chaining
 * `editor.view?.dom`) throws `[tiptap error]: The editor view is not available` whenever the
 * underlying ProseMirror `EditorView` is unmounted or destroyed (for example when React commit
 * takes > 1 ms and `useEditor`'s scheduled destroy races with child `useEffect` hooks).
 */
export function getEditorView(editor: Editor | null | undefined): EditorView | null {
  if (!editor || editor.isDestroyed) return null
  try {
    const view = editor.view
    if (!view) return null
    // Probe `dom` once: Tiptap v3's unmounted view Proxy throws on reading `dom`, whereas real
    // mounted views and headless test harnesses return an element or `undefined` without throwing.
    void view.dom
    return view
  } catch {
    return null
  }
}

/** Safely returns the ProseMirror editor root DOM element, or `null` if unmounted/destroyed. */
export function getEditorDom(editor: Editor | null | undefined): HTMLElement | null {
  const dom = getEditorView(editor)?.dom
  return dom ?? null
}
