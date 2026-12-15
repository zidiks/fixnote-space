import { isAppFenceLanguage, parseAppFenceInfo } from '@fixnote/core'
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

  it('parses and serializes fixnote-app blocks as Yjs-compatible codeBlock nodes with metadata and state intact', () => {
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
    const nodes: Array<{ type: string; language: string; text: string }> = []
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'codeBlock' && isAppFenceLanguage(node.attrs.language)) {
        nodes.push({
          type: node.type.name,
          language: String(node.attrs.language),
          text: node.textContent,
        })
      }
    })
    expect(nodes).toHaveLength(1)
    expect(parseAppFenceInfo(nodes[0]?.language ?? '')).toEqual({
      title: 'MRR Calculator',
      theme: 'custom',
      height: 320,
      description: 'Scenarios',
    })
    expect(nodes[0]?.text).toBe(
      '<div>Hello</div>\n<script type="application/json" id="fixnote-state">{"mrr":1200}</script>',
    )

    const out = editor.getMarkdown()
    expect(out).toBe(md)
    editor.destroy()
  })

  it('keeps regular fenced code blocks as non-app codeBlock nodes', () => {
    const md = '```ts\nconst x = 1\n```'
    const editor = create(md)
    let appCount = 0
    let codeCount = 0
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'codeBlock') {
        if (isAppFenceLanguage(node.attrs.language)) appCount++
        else codeCount++
      }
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
    let plainCodeCount = 0
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'codeBlock') {
        if (isAppFenceLanguage(node.attrs.language)) {
          titles.push(parseAppFenceInfo(String(node.attrs.language)).title)
        } else {
          plainCodeCount++
        }
      }
    })
    expect(titles).toEqual(['Calc', 'Tracker', 'Timer'])
    expect(plainCodeCount).toBe(0)
    expect(editor.getMarkdown()).toBe(md)
    editor.destroy()
  })

  it('still serializes legacy fixnoteApp Yjs nodes cleanly back to Markdown', () => {
    const editor = new Editor({
      extensions: headlessNoteSchema(),
      content: {
        type: 'doc',
        content: [
          {
            type: 'fixnoteApp',
            attrs: {
              title: 'Legacy',
              theme: 'auto',
              height: null,
              description: '',
              code: '<div>Still works</div>',
            },
          },
        ],
      },
    })
    expect(editor.getMarkdown()).toBe('```fixnote-app title="Legacy"\n<div>Still works</div>\n```')
    editor.destroy()
  })
})
