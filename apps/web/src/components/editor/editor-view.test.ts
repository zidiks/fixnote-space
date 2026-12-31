import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { describe, expect, it } from 'vitest'
import { getEditorDom, getEditorView } from './editor-view'

describe('getEditorView / getEditorDom', () => {
  it('returns null instead of throwing for unmounted (element: null) Tiptap editors', () => {
    const editor = new Editor({
      element: null,
      extensions: [StarterKit],
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    })
    expect(() => editor.view.dom).toThrow(/editor view is not available/i)
    expect(getEditorView(editor)).toBeNull()
    expect(getEditorDom(editor)).toBeNull()
    editor.destroy()
  })

  it('returns null after an editor is marked destroyed even if view throws', () => {
    const fakeDom = {} as HTMLElement
    const fakeView = { dom: fakeDom }
    const editor = {
      isDestroyed: false,
      get view() {
        return fakeView
      },
    } as unknown as Editor
    expect(getEditorView(editor)).toBe(fakeView)
    expect(getEditorDom(editor)).toBe(fakeDom)

    const destroyed = {
      isDestroyed: true,
      get view() {
        throw new Error(
          "[tiptap error]: The editor view is not available. Cannot access view['dom'].",
        )
      },
    } as unknown as Editor
    expect(getEditorView(destroyed)).toBeNull()
    expect(getEditorDom(destroyed)).toBeNull()
  })

  it('allows headless view harnesses without dom while returning null from getEditorDom', () => {
    const headlessView = { dispatch: () => undefined }
    const editor = {
      isDestroyed: false,
      view: headlessView,
    } as unknown as Editor
    expect(getEditorView(editor)).toBe(headlessView)
    expect(getEditorDom(editor)).toBeNull()
  })

  it('handles null and undefined safely', () => {
    expect(getEditorView(null)).toBeNull()
    expect(getEditorView(undefined)).toBeNull()
    expect(getEditorDom(null)).toBeNull()
    expect(getEditorDom(undefined)).toBeNull()
  })
})
