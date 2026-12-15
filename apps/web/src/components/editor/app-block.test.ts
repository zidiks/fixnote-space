import { Editor } from '@tiptap/core'
import { describe, expect, it } from 'vitest'
import { headlessNoteSchema } from './base-schema'

describe('FixnoteApp Markdown round-trip', () => {
  const create = (content: string) =>
    new Editor({
      extensions: headlessNoteSchema(),
      content,
      contentType: 'markdown',
    })

  it('parses and serializes fixnote-app blocks with metadata and state intact', () => {
    const md = [
      '# Revenue model',
      '',
      '```fixnote-app title="MRR Calculator" theme="custom" height="320" description="Scenarios"',
      '<div>Hello</div>',
      '<script type="application/json" id="fixnote-state">{"mrr":1200}</script>',
      '```',
      '',
      'Notes below.',
    ].join('\n')

    const editor = create(md)
    const nodes: Array<{ type: string; attrs: Record<string, unknown> }> = []
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'fixnoteApp') nodes.push({ type: node.type.name, attrs: node.attrs })
    })
    expect(nodes).toHaveLength(1)
    expect(nodes[0]?.attrs).toEqual({
      title: 'MRR Calculator',
      theme: 'custom',
      height: 320,
      description: 'Scenarios',
      code: '<div>Hello</div>\n<script type="application/json" id="fixnote-state">{"mrr":1200}</script>',
    })

    const out = editor.getMarkdown()
    expect(out).toBe(md)
    editor.destroy()
  })

  it('keeps regular fenced code blocks as codeBlock nodes', () => {
    const md = '```ts\nconst x = 1\n```'
    const editor = create(md)
    let appCount = 0
    let codeCount = 0
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'fixnoteApp') appCount++
      if (node.type.name === 'codeBlock') codeCount++
    })
    expect(appCount).toBe(0)
    expect(codeCount).toBe(1)
    editor.destroy()
  })

  it('parses multiple fixnote-app blocks interleaved with headings, prose, and JS backticks', () => {
    const md = [
      '# Mixed note',
      '',
      'Intro paragraph.',
      '',
      '## 1. First widget',
      '',
      '```fixnote-app title="Calc"',
      '<div>One</div>',
      '<script>',
      '  const msg = `hello ${1 + 1}`;',
      '</script>',
      '```',
      '',
      '## 2. Second widget',
      '',
      'Middle text.',
      '',
      '```fixnote-app title="Tracker"',
      '<div>Two</div>',
      '<script>',
      '  const tpl = `<span>${2 + 2}</span>`;',
      '</script>',
      '<script type="application/json" id="fixnote-state">{"ok":true}</script>',
      '```',
      '',
      '## 3. Third widget',
      '',
      '```fixnote-app title="Timer" theme="custom"',
      '<div>Three</div>',
      '```',
      '',
      'Closing paragraph.',
    ].join('\n')

    const editor = create(md)
    const titles: string[] = []
    let codeCount = 0
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'fixnoteApp') titles.push(String(node.attrs.title))
      if (node.type.name === 'codeBlock') codeCount++
    })
    expect(titles).toEqual(['Calc', 'Tracker', 'Timer'])
    expect(codeCount).toBe(0)
    editor.destroy()
  })
})
