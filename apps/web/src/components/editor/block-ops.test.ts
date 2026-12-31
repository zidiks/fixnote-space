import type { Node as PmNode } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/react'
import { describe, expect, it } from 'vitest'
import {
  type BlockTarget,
  blockMarkdown,
  blockStats,
  blockTypeKey,
  deleteBlock,
  duplicateBlock,
  listAddressableBlocks,
  moveBlock,
  turnBlockInto,
} from './block-ops'
import { schemaEditor } from './headless'

/** Lightweight headless Editor harness supporting real ProseMirror transactions + Markdown serialization. */
function makeEditor(markdown: string) {
  const base = schemaEditor()
  const parsed = base.markdown?.parse(markdown) ?? { type: 'doc', content: [{ type: 'paragraph' }] }
  const doc = base.schema.nodeFromJSON(parsed)
  let state = EditorState.create({ schema: base.schema, doc })
  let txCount = 0

  const editor = {
    schema: base.schema,
    markdown: base.markdown,
    isDestroyed: false,
    get state() {
      return state
    },
    view: {
      dispatch(tr: Transaction) {
        txCount++
        state = state.apply(tr)
      },
      focus() {},
    },
    getMarkdown() {
      return base.markdown?.serialize(state.doc.toJSON()).trim() ?? ''
    },
    get txCount() {
      return txCount
    },
  }
  return editor as unknown as Editor & { getMarkdown(): string; txCount: number }
}

function at(blocks: BlockTarget[], index: number): BlockTarget {
  const b = blocks[index]
  if (!b) throw new Error(`Expected block at index ${index}`)
  return b
}

describe('block-ops (pure Markdown block handle operations)', () => {
  it('moves top-level blocks up and down in one atomic transaction and preserves Markdown', () => {
    const editor = makeEditor('# Title\n\nFirst paragraph\n\nSecond paragraph')
    const blocks = listAddressableBlocks(editor.state.doc)
    expect(blocks).toHaveLength(3)
    expect(blockTypeKey(editor.state.doc, at(blocks, 0))).toBe('h1')
    expect(blockTypeKey(editor.state.doc, at(blocks, 1))).toBe('text')

    // Move "Second paragraph" before "First paragraph".
    expect(moveBlock(editor, at(blocks, 2), at(blocks, 1), 'before')).toBe(true)
    expect(editor.txCount).toBe(1)
    expect(editor.getMarkdown()).toBe('# Title\n\nSecond paragraph\n\nFirst paragraph')

    // Move "# Title" after "First paragraph".
    const next = listAddressableBlocks(editor.state.doc)
    expect(moveBlock(editor, at(next, 0), at(next, 2), 'after')).toBe(true)
    expect(editor.txCount).toBe(2)
    expect(editor.getMarkdown()).toBe('Second paragraph\n\nFirst paragraph\n\n# Title')
  })

  it('reorders list items within a list and lifts a single item out to top-level cleanly', () => {
    const editor = makeEditor('Intro\n\n- Alpha\n- Beta\n- Gamma\n\nOutro')
    const blocks = listAddressableBlocks(editor.state.doc)
    // Intro, Alpha, Beta, Gamma, Outro
    expect(blocks).toHaveLength(5)
    expect(at(blocks, 1).kind).toBe('listItem')

    // Move Gamma before Alpha inside the same bullet list.
    expect(moveBlock(editor, at(blocks, 3), at(blocks, 1), 'before')).toBe(true)
    expect(editor.getMarkdown()).toBe('Intro\n\n- Gamma\n- Alpha\n- Beta\n\nOutro')

    // Move Beta out before Intro (becomes its own bullet list at top).
    const after = listAddressableBlocks(editor.state.doc)
    expect(moveBlock(editor, at(after, 3), at(after, 0), 'before')).toBe(true)
    expect(editor.getMarkdown()).toBe('- Beta\n\nIntro\n\n- Gamma\n- Alpha\n\nOutro')
  })

  it('splits a list when dragging a top-level heading into the middle of it', () => {
    const editor = makeEditor('## Section\n\n- One\n- Two\n- Three')
    const blocks = listAddressableBlocks(editor.state.doc)
    // blocks: [## Section, One, Two, Three]
    expect(moveBlock(editor, at(blocks, 0), at(blocks, 2), 'before')).toBe(true)
    expect(editor.getMarkdown()).toBe('- One\n\n## Section\n\n- Two\n- Three')
  })

  it('adapts listItem <-> taskItem when dragging across list types', () => {
    const editor = makeEditor('- Bullet item\n\n- [ ] Task one\n- [x] Task two')
    const blocks = listAddressableBlocks(editor.state.doc)
    expect(blocks).toHaveLength(3)
    expect(moveBlock(editor, at(blocks, 0), at(blocks, 1), 'after')).toBe(true)
    expect(editor.getMarkdown()).toBe('- [ ] Task one\n- [ ] Bullet item\n- [x] Task two')
  })

  it('duplicates and deletes blocks safely, including the last remaining block', () => {
    const editor = makeEditor('Hello world')
    const only = at(listAddressableBlocks(editor.state.doc), 0)
    expect(duplicateBlock(editor, only)).toBe(true)
    expect(editor.getMarkdown()).toBe('Hello world\n\nHello world')

    const two = listAddressableBlocks(editor.state.doc)
    expect(deleteBlock(editor, at(two, 0))).toBe(true)
    expect(editor.getMarkdown()).toBe('Hello world')

    // Deleting the sole remaining block leaves a valid empty paragraph instead of crashing.
    const last = at(listAddressableBlocks(editor.state.doc), 0)
    expect(deleteBlock(editor, last)).toBe(true)
    expect(editor.state.doc.childCount).toBe(1)
    expect(editor.getMarkdown()).toBe('')
  })

  it('turns blocks into Text, H1-H4, lists, Toggle, Quote, Callout, and Code block cleanly', () => {
    const editor = makeEditor('Important note')
    const first = () => at(listAddressableBlocks(editor.state.doc), 0)

    expect(turnBlockInto(editor, first(), 'h2')).toBe(true)
    expect(editor.getMarkdown()).toBe('## Important note')

    expect(turnBlockInto(editor, first(), 'details')).toBe(true)
    expect(editor.getMarkdown()).toContain('<details>')
    expect(editor.getMarkdown()).toContain('<summary>Important note</summary>')

    expect(turnBlockInto(editor, first(), 'text')).toBe(true)
    expect(editor.getMarkdown()).toBe('Important note')

    expect(turnBlockInto(editor, first(), 'callout')).toBe(true)
    expect(editor.getMarkdown()).toBe('> [!note]\n> Important note')

    expect(turnBlockInto(editor, first(), 'quote')).toBe(true)
    expect(editor.getMarkdown()).toBe('> Important note')

    expect(turnBlockInto(editor, first(), 'codeBlock')).toBe(true)
    expect(editor.getMarkdown()).toBe('```\nImportant note\n```')

    expect(turnBlockInto(editor, first(), 'taskList')).toBe(true)
    expect(editor.getMarkdown()).toBe('- [ ] Important note')

    // Turn back to plain text from checklist.
    expect(turnBlockInto(editor, first(), 'text')).toBe(true)
    expect(editor.getMarkdown()).toBe('Important note')
  })

  it('computes block stats and serializes single block Markdown accurately', () => {
    const editor = makeEditor('- **Bold** item with words\n- Second item')
    const blocks = listAddressableBlocks(editor.state.doc)
    const stats = blockStats(editor.state.doc as PmNode, at(blocks, 0))
    expect(stats.words).toBe(4)
    expect(stats.chars).toBe('Bold item with words'.length)
    expect(blockMarkdown(editor, at(blocks, 0))).toBe('- **Bold** item with words')
  })

  it('returns false safely instead of throwing when Tiptap view is unmounted', () => {
    const base = makeEditor('First\n\nSecond')
    const blocks = listAddressableBlocks(base.state.doc)
    const unmounted = {
      schema: base.schema,
      markdown: base.markdown,
      isDestroyed: false,
      get state() {
        return base.state
      },
      get view() {
        throw new Error(
          "[tiptap error]: The editor view is not available. Cannot access view['dom'].",
        )
      },
    } as unknown as Editor

    expect(duplicateBlock(unmounted, at(blocks, 0))).toBe(false)
    expect(deleteBlock(unmounted, at(blocks, 0))).toBe(false)
    expect(turnBlockInto(unmounted, at(blocks, 0), 'h2')).toBe(false)
    expect(moveBlock(unmounted, at(blocks, 1), at(blocks, 0), 'before')).toBe(false)
  })
})
