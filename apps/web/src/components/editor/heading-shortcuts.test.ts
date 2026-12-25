import { describe, expect, it } from 'vitest'
import { NEW_NOTE_DOC } from './heading-shortcuts'
import { schemaEditor } from './headless'

describe('new note H1 and heading levels 1-4', () => {
  it('supports H1 through H4 in Markdown parse and serialize', () => {
    const editor = schemaEditor()
    for (const level of [1, 2, 3, 4] as const) {
      const md = `${'#'.repeat(level)} Heading ${level}`
      const parsed = editor.markdown?.parse(md)
      expect(parsed?.content?.[0]).toMatchObject({
        type: 'heading',
        attrs: { level },
      })
      expect(editor.markdown?.serialize(parsed ?? { type: 'doc' }).trim()).toBe(md)
    }
  })

  it('serializes the initial blank new-note H1 doc as empty Markdown', () => {
    const editor = schemaEditor()
    const md = editor.markdown?.serialize(NEW_NOTE_DOC) ?? ''
    expect(md.trim()).toBe('')
  })
})
