import type { Editor } from '@tiptap/core'
import type { Node as PmNode, Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { getEditorView } from './editor-view'

interface CachedDocEntry {
  content: string
  startWithH1: boolean
  schema: Schema
  doc: PmNode
}

const MAX_DOC_CACHE = 24
const docCache = new Map<string, CachedDocEntry>()

/**
 * Returns a previously parsed ProseMirror `Node` when `noteId`, `content`, `startWithH1`, and
 * `schema` all match exactly — avoiding Markdown re-parsing (~3–12ms) on back-and-forth switches.
 */
export function getCachedDoc(
  noteId: string,
  content: string,
  startWithH1: boolean,
  schema: Schema,
): PmNode | null {
  const entry = docCache.get(noteId)
  if (
    !entry ||
    entry.content !== content ||
    entry.startWithH1 !== startWithH1 ||
    entry.schema !== schema
  ) {
    return null
  }
  // Refresh LRU recency.
  docCache.delete(noteId)
  docCache.set(noteId, entry)
  return entry.doc
}

export function setCachedDoc(
  noteId: string,
  content: string,
  startWithH1: boolean,
  schema: Schema,
  doc: PmNode,
): void {
  docCache.delete(noteId)
  docCache.set(noteId, { content, startWithH1, schema, doc })
  if (docCache.size > MAX_DOC_CACHE) {
    const oldest = docCache.keys().next().value
    if (oldest !== undefined) docCache.delete(oldest)
  }
}

export function clearDocCache(): void {
  docCache.clear()
}

/**
 * Swaps the ProseMirror document inside an already-mounted solo Tiptap `Editor` without tearing
 * down the editor instance or its extensions. Creating a fresh `EditorState` with the existing
 * plugins resets Undo/Redo history and every plugin's state (`init()`) cleanly for the new note,
 * while the follow-up meta-only transaction notifies `useEditorState` / toolbar subscribers
 * without marking the note dirty or pushing anything onto undo history.
 */
export function swapEditorDocument(editor: Editor, doc: PmNode): void {
  const view = getEditorView(editor)
  if (!view) return
  const nextState = EditorState.create({
    doc,
    schema: editor.schema,
    plugins: editor.state.plugins,
  })
  view.updateState(nextState)
  view.dispatch(editor.state.tr.setMeta('addToHistory', false).setMeta('preventUpdate', true))
}
