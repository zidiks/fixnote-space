import { Editor } from '@tiptap/core'
import { describe, expect, it } from 'vitest'
import { blockAtPos, blockCanTurnInto, blockTypeKey } from './block-ops'
import {
  consumeMermaidOpenSplit,
  isMermaidLanguage,
  markMermaidOpenSplit,
  mountMermaidSvg,
  STARTER_MERMAID_CODE,
} from './mermaid-render'
import { noteSchema } from './schema'

describe('mermaid diagrams', () => {
  it('recognizes mermaid and mmd code block languages', () => {
    expect(isMermaidLanguage('mermaid')).toBe(true)
    expect(isMermaidLanguage('MERMAID')).toBe(true)
    expect(isMermaidLanguage('  mmd  ')).toBe(true)
    expect(isMermaidLanguage('typescript')).toBe(false)
    expect(isMermaidLanguage('fixnote-app')).toBe(false)
    expect(isMermaidLanguage(null)).toBe(false)
  })

  it('tracks one-shot split-open hint for newly inserted diagrams', () => {
    markMermaidOpenSplit(STARTER_MERMAID_CODE)
    expect(consumeMermaidOpenSplit(STARTER_MERMAID_CODE)).toBe(true)
    expect(consumeMermaidOpenSplit(STARTER_MERMAID_CODE)).toBe(false)
  })

  it('round-trips fenced mermaid code blocks in Markdown and identifies block metadata', () => {
    const md = '```mermaid\nflowchart LR\n  A --> B\n```'
    const editor = new Editor({
      element: null,
      extensions: noteSchema(),
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    })
    const json = editor.markdown?.parse(md)
    expect(json?.content?.[0]?.type).toBe('codeBlock')
    expect(json?.content?.[0]?.attrs?.language).toBe('mermaid')
    expect(editor.markdown?.serialize(json ?? { type: 'doc' }).trim()).toBe(md)

    editor.commands.setContent(md, { contentType: 'markdown' })
    const block = blockAtPos(editor.state.doc, 1)
    expect(block).not.toBeNull()
    if (block) {
      expect(blockTypeKey(editor.state.doc, block)).toBe('mermaid')
      expect(blockCanTurnInto(editor.state.doc, block)).toBe(false)
    }
    editor.destroy()
  })

  it('sanitizes mounted SVG markup defensively when DOMParser is available', () => {
    if (typeof DOMParser === 'undefined' || typeof document === 'undefined') return
    const host = document.createElement('div')
    const dirty =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)"><rect width="10" height="10" onclick="alert(4)"/></a></svg>'
    const svg = mountMermaidSvg(host, dirty)
    expect(svg).not.toBeNull()
    expect(host.querySelector('script')).toBeNull()
    expect(svg?.getAttribute('onload')).toBeNull()
    expect(host.querySelector('rect')?.getAttribute('onclick')).toBeNull()
    expect(host.querySelector('a')?.getAttribute('href')).toBeNull()
  })
})
