import type { Editor } from '@tiptap/core'
import { history, undo, undoDepth } from '@tiptap/pm/history'
import { EditorState, type Plugin, type Transaction } from '@tiptap/pm/state'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CollapsibleLists, collapsibleListsKey, flushCollapsibleLists } from './collapsible-lists'
import { clearDocCache, getCachedDoc, setCachedDoc, swapEditorDocument } from './doc-cache'
import { schemaEditor } from './headless'
import { RecurringTasks } from './recurring'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
    removeItem: (k: string) => {
      map.delete(k)
    },
    clear: () => map.clear(),
  }
}

/** Real ProseMirror EditorState + plugin views harness supporting `updateState` and `dispatch`. */
function makeEditorHarness(markdown: string, plugins: Plugin[]) {
  const base = schemaEditor()
  const parsed = base.markdown?.parse(markdown) ?? { type: 'doc', content: [{ type: 'paragraph' }] }
  const doc = base.schema.nodeFromJSON(parsed)
  let state = EditorState.create({ schema: base.schema, doc, plugins })
  const dirtyUpdates: Transaction[] = []

  const view = {
    get state() {
      return state
    },
    updateState(next: EditorState) {
      const prev = state
      state = next
      for (const pv of pluginViews) pv.update?.(view as never, prev)
    },
    dispatch(tr: Transaction) {
      const prev = state
      state = state.apply(tr)
      if (tr.docChanged && !tr.getMeta('preventUpdate')) {
        dirtyUpdates.push(tr)
      }
      for (const pv of pluginViews) pv.update?.(view as never, prev)
    },
  }

  const pluginViews = plugins
    .map((p) => p.spec.view?.(view as never))
    .filter((v): v is NonNullable<typeof v> => Boolean(v))

  const editor = {
    schema: base.schema,
    markdown: base.markdown,
    isDestroyed: false,
    get state() {
      return state
    },
    view,
    getText() {
      return state.doc.textContent
    },
    destroy() {
      for (const pv of pluginViews) pv.destroy?.()
    },
  }

  return { editor: editor as unknown as Editor & { getText(): string }, dirtyUpdates }
}

describe('instant solo note switching (doc-cache + swapEditorDocument)', () => {
  beforeEach(() => {
    clearDocCache()
    vi.stubGlobal('localStorage', memoryStorage())
  })

  afterEach(() => {
    clearDocCache()
    vi.unstubAllGlobals()
  })

  it('swaps documents in-place without leaking undo history or firing dirty updates', () => {
    const { editor, dirtyUpdates } = makeEditorHarness('Note A initial text', [history()])

    // Edit Note A so it has an active ProseMirror undo stack.
    editor.view.dispatch(
      editor.state.tr.insertText(' + edit in A', editor.state.doc.content.size - 1),
    )
    expect(undoDepth(editor.state)).toBe(1)
    expect(editor.getText()).toContain('Note A initial text + edit in A')
    dirtyUpdates.length = 0

    // Parse Note B and swap into the same warmed editor instance.
    const parsedB = editor.markdown?.parse('# Note B\n\nSecond note body')
    expect(parsedB).toBeTruthy()
    const docB = editor.schema.nodeFromJSON(parsedB)
    swapEditorDocument(editor, docB)

    // Content switched cleanly, no dirty update fired, and Undo cannot revert to Note A.
    expect(editor.getText()).toContain('Note B')
    expect(editor.getText()).not.toContain('Note A')
    expect(dirtyUpdates).toHaveLength(0)
    expect(undoDepth(editor.state)).toBe(0)
    expect(undo(editor.state, editor.view.dispatch)).toBe(false)
    expect(editor.getText()).toContain('Note B')

    // Subsequent edits inside Note B build their own isolated undo history.
    editor.view.dispatch(
      editor.state.tr.insertText(' typed in B', editor.state.doc.content.size - 1),
    )
    expect(undoDepth(editor.state)).toBe(1)
    expect(undo(editor.state, editor.view.dispatch)).toBe(true)
    expect(editor.getText()).toContain('Note B')
    expect(editor.getText()).not.toContain('typed in B')
    expect(undoDepth(editor.state)).toBe(0)

    editor.destroy()
  })

  it('flushes and isolates CollapsibleLists folded state per note across swaps', () => {
    let activeNoteId = 'note-a'
    const mdA = '- Parent A\n  - Child A1\n  - Child A2'
    const mdB = '- Parent B\n  - Child B1'

    const ext = CollapsibleLists.configure({
      noteId: activeNoteId,
      getNoteId: () => activeNoteId,
    })
    const plugins = ext.config.addProseMirrorPlugins?.call({
      name: ext.name,
      options: ext.options,
      storage: {},
      editor: null as never,
      type: null as never,
      parent: undefined,
    }) as Plugin[]

    const { editor } = makeEditorHarness(mdA, [history(), ...plugins])

    // Find the foldable parent listItem in Note A and fold it.
    let parentPosA = -1
    editor.state.doc.descendants((node, pos) => {
      if (parentPosA === -1 && node.type.name === 'listItem') {
        parentPosA = pos
        return false
      }
      return true
    })
    expect(parentPosA).toBeGreaterThanOrEqual(0)
    editor.view.dispatch(editor.state.tr.setMeta(collapsibleListsKey, { toggle: parentPosA }))
    expect(collapsibleListsKey.getState(editor.state)?.folded.has(parentPosA)).toBe(true)

    // Flush Note A's folded positions and switch to Note B.
    flushCollapsibleLists(editor)
    activeNoteId = 'note-b'
    const docB = editor.schema.nodeFromJSON(editor.markdown?.parse(mdB))
    swapEditorDocument(editor, docB)

    // Note B starts unfolded (Note A's fold does not leak).
    expect(collapsibleListsKey.getState(editor.state)?.folded.size).toBe(0)

    // Switch back to Note A: its folded position is restored from localStorage.
    flushCollapsibleLists(editor)
    activeNoteId = 'note-a'
    const docA = editor.schema.nodeFromJSON(editor.markdown?.parse(mdA))
    swapEditorDocument(editor, docA)
    expect(collapsibleListsKey.getState(editor.state)?.folded.size).toBe(1)

    editor.destroy()
  })

  it('caches parsed ProseMirror docs by content/schema and evicts LRU entries past 24', () => {
    const base = schemaEditor()
    const doc = base.schema.nodeFromJSON({ type: 'doc', content: [{ type: 'paragraph' }] })

    setCachedDoc('n1', 'Hello', false, base.schema, doc)
    expect(getCachedDoc('n1', 'Hello', false, base.schema)).toBe(doc)
    // Content mismatch or startWithH1 mismatch invalidates cleanly.
    expect(getCachedDoc('n1', 'Hello changed', false, base.schema)).toBeNull()
    expect(getCachedDoc('n1', 'Hello', true, base.schema)).toBeNull()

    // Insert 25 more entries so the oldest (`n1`) gets evicted past MAX_DOC_CACHE (24).
    for (let i = 2; i <= 26; i++) {
      setCachedDoc(`n${i}`, `Body ${i}`, false, base.schema, doc)
    }
    expect(getCachedDoc('n1', 'Hello', false, base.schema)).toBeNull()
    expect(getCachedDoc('n26', 'Body 26', false, base.schema)).toBe(doc)
  })

  it('preserves CollapsibleLists and RecurringTasks decorations across pure inline text edits', () => {
    const collapseExt = CollapsibleLists.configure({ noteId: 'inline-perf' })
    const collapsePlugins = collapseExt.config.addProseMirrorPlugins?.call({
      name: collapseExt.name,
      options: collapseExt.options,
      storage: {},
      editor: null as never,
      type: null as never,
      parent: undefined,
    }) as Plugin[]
    const recurPlugins = RecurringTasks.config.addProseMirrorPlugins?.call({
      name: RecurringTasks.name,
      options: {},
      storage: {},
      editor: null as never,
      type: null as never,
      parent: undefined,
    }) as Plugin[]

    const md = 'Intro line\n\n- Parent\n  - Child\n\n- [ ] Pay rent 🔁 monthly:1'
    const { editor } = makeEditorHarness(md, [...collapsePlugins, ...recurPlugins])

    const beforeCollapse = collapsibleListsKey.getState(editor.state)?.decorations
    expect(beforeCollapse?.find().length).toBeGreaterThan(0)
    const recurPlugin = recurPlugins[0]
    const beforeRecur = recurPlugin?.getState(editor.state) as
      | { hasRecurring: boolean; decorations: { find: () => unknown[] } }
      | undefined
    expect(beforeRecur?.hasRecurring).toBe(true)
    expect(beforeRecur?.decorations.find().length).toBeGreaterThan(0)

    // Pure inline edit inside the intro paragraph maps decorations cleanly without losing them.
    editor.view.dispatch(editor.state.tr.insertText(' updated', 11))
    expect(editor.getText()).toContain('Intro line updated')
    expect(collapsibleListsKey.getState(editor.state)?.decorations.find().length).toBe(
      beforeCollapse?.find().length,
    )
    const afterRecur = recurPlugin?.getState(editor.state) as
      | { hasRecurring: boolean; decorations: { find: () => unknown[] } }
      | undefined
    expect(afterRecur?.hasRecurring).toBe(true)
    expect(afterRecur?.decorations.find().length).toBe(beforeRecur?.decorations.find().length)

    editor.destroy()
  })
})
