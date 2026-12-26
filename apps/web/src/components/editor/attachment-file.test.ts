import { Editor } from '@tiptap/core'
import { describe, expect, it } from 'vitest'
import { headlessNoteSchema } from './base-schema'

function makeEditor(content = '# Note\n\nHello world') {
  return new Editor({
    extensions: headlessNoteSchema(),
    content,
    contentType: 'markdown',
  })
}

describe('attachment markdown parsing and insertion', () => {
  it('round-trips an offline clip, two providers and an X player without creating bookmark cards', () => {
    const md = [
      '![](attachment:cover) [video.mp4](attachment:clip)',
      '![](attachment:other) [Video](https://video.twimg.com/ext_tw_video/123/vid/avc1/900x600/test.mp4?tag=29 "fixnote-video")',
      '[Video](https://www.youtube.com/watch?v=abcdefghijk&t=60 "fixnote-video")',
      '[Video](https://vimeo.com/1234 "fixnote-video")',
    ].join('\n\n')
    const editor = makeEditor(md)
    const nodes = editor.state.doc.content.content
    expect(nodes.map((n) => n.type.name)).toEqual([
      'attachmentFile',
      'clipVideo',
      'clipVideo',
      'clipVideo',
    ])
    expect(nodes[0]?.attrs).toMatchObject({ poster: 'cover', id: 'clip' })
    expect(nodes[1]?.attrs.poster).toBe('other')
    expect(editor.getMarkdown().trim()).toBe(md)
    editor.destroy()
  })
  it('does not turn a normal link or a local address into a player', () => {
    const editor = makeEditor(
      '[Video](https://vimeo.com/1234)\n\n[Video](https://127.0.0.1/x "fixnote-video")',
    )
    expect(editor.state.doc.content.content.every((n) => n.type.name === 'paragraph')).toBe(true)
    editor.destroy()
  })
  it('round-trips standalone file attachments as draggable attachmentFile blocks', () => {
    const md = '# Note\n\n[report.pdf](attachment:abc-123 "1.2 MB")\n\nAfter'
    const e = makeEditor(md)
    const types = e.state.doc.content.content.map((n) => n.type.name)
    expect(types).toEqual(['heading', 'attachmentFile', 'paragraph'])
    expect(e.getMarkdown().trim()).toBe(md)
    e.destroy()
  })

  it('inserts dropped image markdown via insertContentAt', () => {
    const e = makeEditor('# Note\n\nHello world')
    const pos = e.state.doc.content.size
    e.chain().insertContentAt(pos, '![](attachment:img-123)', { contentType: 'markdown' }).run()
    const types = e.state.doc.content.content.map((n) => n.type.name)
    expect(types).toContain('image')
    expect(e.getMarkdown()).toContain('![](attachment:img-123)')
    e.destroy()
  })

  it('inserts dropped image markdown when dropped between two blocks', () => {
    const e = makeEditor('# Note\n\nFirst\n\nSecond')
    // Insert right after "First" paragraph
    const $pos = e.state.doc.resolve(10)
    const pos = $pos.depth > 0 ? $pos.after(1) : 10
    e.chain().insertContentAt(pos, '![](attachment:img-456)', { contentType: 'markdown' }).run()
    const types = e.state.doc.content.content.map((n) => n.type.name)
    expect(types).toContain('image')
    e.destroy()
  })

  it('round-trips clipboard HTML for attachment images via data-attachment-src', () => {
    const e = makeEditor('# Note\n\n![pic](attachment:img-789)\n\nTail')
    const imageType = e.schema.nodes.image
    expect(imageType).toBeDefined()
    const parseRules = imageType?.spec.parseDOM ?? []
    const attachmentRule = parseRules.find((r) => r.tag === 'img[data-attachment-src]')
    expect(attachmentRule).toBeDefined()

    const mockEl = {
      getAttribute: (name: string) =>
        name === 'data-attachment-src' ? 'attachment:img-789' : name === 'alt' ? 'pic' : null,
    } as unknown as HTMLElement
    const attrs =
      typeof attachmentRule?.getAttrs === 'function' ? attachmentRule.getAttrs(mockEl) : null
    expect(attrs).toMatchObject({ src: 'attachment:img-789', alt: 'pic' })

    const imgNode = e.state.doc.content.content.find((n) => n.type.name === 'image')
    expect(imgNode).toBeDefined()
    const rendered = imgNode && imageType?.spec.toDOM?.(imgNode)
    expect(rendered).toEqual([
      'img',
      expect.objectContaining({ 'data-attachment-src': 'attachment:img-789', alt: 'pic' }),
    ])
    e.destroy()
  })
})
