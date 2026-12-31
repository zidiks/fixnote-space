import { isAppFenceLanguage, redactProtectedReferences } from '@fixnote/core'
import { Extension } from '@tiptap/core'
import { Fragment, type Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Editor } from '@tiptap/react'
import { getEditorView } from './editor-view'
import { isMermaidLanguage } from './mermaid-render'

export type ListTypeName = 'bulletList' | 'orderedList' | 'taskList'
export type BlockKind = 'top' | 'listItem' | 'detailsChild'

export interface BlockTarget {
  /** Position immediately before this block node in the ProseMirror document. */
  pos: number
  /** Total ProseMirror nodeSize (`end = pos + nodeSize`). */
  nodeSize: number
  /** Nesting depth (`1` for direct children of `doc`). */
  depth: number
  /** ProseMirror node type name (`paragraph`, `heading`, `listItem`, `taskItem`, `details`, …). */
  typeName: string
  /** Structural category governing drag/drop, delete, and turn-into invariants. */
  kind: BlockKind
  /** Enclosing list type when `kind === 'listItem'`. */
  listType?: ListTypeName
  /** Position immediately before the parent container when `depth > 1`. */
  parentPos?: number
  /** Parent container nodeSize when `depth > 1`. */
  parentSize?: number
  /** Child index of this block within its parent container. */
  indexInParent: number
}

export type BlockTypeKey =
  | 'text'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'bulletList'
  | 'orderedList'
  | 'taskList'
  | 'details'
  | 'quote'
  | 'callout'
  | 'codeBlock'
  | 'mermaid'
  | 'table'
  | 'divider'
  | 'image'
  | 'file'
  | 'appBlock'

export type TurnIntoTarget =
  | 'text'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'bulletList'
  | 'orderedList'
  | 'taskList'
  | 'details'
  | 'quote'
  | 'callout'
  | 'codeBlock'

const LIST_TYPES = new Set<string>(['bulletList', 'orderedList', 'taskList'])
const ITEM_TYPES = new Set<string>(['listItem', 'taskItem'])
const CONVERTIBLE_TYPES = new Set<string>([
  'paragraph',
  'heading',
  'listItem',
  'taskItem',
  'blockquote',
  'callout',
  'details',
  'codeBlock',
])

// ── Block highlight plugin (menu selection & drag dimming) ──────────────────

export interface BlockHighlightRange {
  from: number
  to: number
  mode: 'active' | 'dragging'
}

type BlockHighlightMeta = { set: BlockHighlightRange } | { clear: true }

interface BlockHighlightState {
  range: BlockHighlightRange | null
  decorations: DecorationSet
}

const blockHighlightKey = new PluginKey<BlockHighlightState>('fixnoteBlockHighlight')

function buildBlockDecoration(doc: PmNode, range: BlockHighlightRange | null): DecorationSet {
  if (!range || range.from < 0 || range.to > doc.content.size || range.from >= range.to) {
    return DecorationSet.empty
  }
  const node = doc.nodeAt(range.from)
  if (!node || range.from + node.nodeSize !== range.to) return DecorationSet.empty
  const cls = range.mode === 'dragging' ? 'fixnote-block-dragging' : 'fixnote-block-active'
  return DecorationSet.create(doc, [Decoration.node(range.from, range.to, { class: cls })])
}

/**
 * Purely visual node decoration for the currently inspected or dragged block.
 * Never alters the document, Undo history, or Yjs state.
 */
export const BlockHighlight = Extension.create({
  name: 'blockHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin<BlockHighlightState>({
        key: blockHighlightKey,
        state: {
          init: (): BlockHighlightState => ({ range: null, decorations: DecorationSet.empty }),
          apply(tr, prev): BlockHighlightState {
            const meta = tr.getMeta(blockHighlightKey) as BlockHighlightMeta | undefined
            if (meta && 'clear' in meta) return { range: null, decorations: DecorationSet.empty }
            if (meta && 'set' in meta) {
              return { range: meta.set, decorations: buildBlockDecoration(tr.doc, meta.set) }
            }
            if (!prev.range || !tr.docChanged) return prev
            const from = tr.mapping.map(prev.range.from, 1)
            const to = tr.mapping.map(prev.range.to, -1)
            const nextRange: BlockHighlightRange = { from, to, mode: prev.range.mode }
            const decorations = buildBlockDecoration(tr.doc, nextRange)
            return decorations === DecorationSet.empty
              ? { range: null, decorations }
              : { range: nextRange, decorations }
          },
        },
        props: {
          decorations: (state) => blockHighlightKey.getState(state)?.decorations,
        },
      }),
    ]
  },
})

export function setBlockHighlight(editor: Editor, range: BlockHighlightRange | null) {
  const view = getEditorView(editor)
  if (!view) return
  view.dispatch(
    editor.state.tr
      .setMeta(blockHighlightKey, range ? { set: range } : { clear: true })
      .setMeta('addToHistory', false),
  )
}

// ── Block discovery & metadata ──────────────────────────────────────────────

function emitListItems(
  listNode: PmNode,
  listPos: number,
  listDepth: number,
  out: BlockTarget[],
): void {
  const listType = listNode.type.name as ListTypeName
  let childPos = listPos + 1
  for (let i = 0; i < listNode.childCount; i++) {
    const item = listNode.child(i)
    if (ITEM_TYPES.has(item.type.name)) {
      out.push({
        pos: childPos,
        nodeSize: item.nodeSize,
        depth: listDepth + 1,
        typeName: item.type.name,
        kind: 'listItem',
        listType,
        parentPos: listPos,
        parentSize: listNode.nodeSize,
        indexInParent: i,
      })
      // Also address nested sub-lists inside this list item.
      let innerPos = childPos + 1
      for (let j = 0; j < item.childCount; j++) {
        const inner = item.child(j)
        if (LIST_TYPES.has(inner.type.name)) {
          emitListItems(inner, innerPos, listDepth + 2, out)
        }
        innerPos += inner.nodeSize
      }
    }
    childPos += item.nodeSize
  }
}

/** Lists all addressable blocks in document order (top-level blocks, list items, and toggle children). */
export function listAddressableBlocks(doc: PmNode): BlockTarget[] {
  const out: BlockTarget[] = []
  let pos = 0
  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i)
    if (LIST_TYPES.has(child.type.name)) {
      emitListItems(child, pos, 1, out)
    } else if (child.type.name === 'details') {
      out.push({
        pos,
        nodeSize: child.nodeSize,
        depth: 1,
        typeName: 'details',
        kind: 'top',
        indexInParent: i,
      })
      // Address blocks inside detailsContent so content inside a toggle can also be managed.
      let innerPos = pos + 1
      for (let j = 0; j < child.childCount; j++) {
        const part = child.child(j)
        if (part.type.name === 'detailsContent') {
          let bodyPos = innerPos + 1
          for (let k = 0; k < part.childCount; k++) {
            const bodyChild = part.child(k)
            if (LIST_TYPES.has(bodyChild.type.name)) {
              emitListItems(bodyChild, bodyPos, 3, out)
            } else {
              out.push({
                pos: bodyPos,
                nodeSize: bodyChild.nodeSize,
                depth: 3,
                typeName: bodyChild.type.name,
                kind: 'detailsChild',
                parentPos: innerPos,
                parentSize: part.nodeSize,
                indexInParent: k,
              })
            }
            bodyPos += bodyChild.nodeSize
          }
        }
        innerPos += part.nodeSize
      }
    } else {
      out.push({
        pos,
        nodeSize: child.nodeSize,
        depth: 1,
        typeName: child.type.name,
        kind: 'top',
        indexInParent: i,
      })
    }
    pos += child.nodeSize
  }
  return out
}

/** Resolves a document position to the innermost addressable block containing it. */
export function blockAtPos(doc: PmNode, pos: number): BlockTarget | null {
  const clamped = Math.max(0, Math.min(pos, doc.content.size))
  const $pos = doc.resolve(clamped)

  // Prefer the innermost listItem/taskItem or detailsChild; hovering detailsSummary selects the details node.
  for (let d = $pos.depth; d >= 1; d--) {
    const node = $pos.node(d)
    const parent = $pos.node(d - 1)
    if (node.type.name === 'detailsSummary' && d >= 2 && parent.type.name === 'details') {
      return {
        pos: $pos.before(d - 1),
        nodeSize: parent.nodeSize,
        depth: d - 1,
        typeName: 'details',
        kind: 'top',
        indexInParent: $pos.index(d - 2),
      }
    }
    if (ITEM_TYPES.has(node.type.name) && LIST_TYPES.has(parent.type.name)) {
      return {
        pos: $pos.before(d),
        nodeSize: node.nodeSize,
        depth: d,
        typeName: node.type.name,
        kind: 'listItem',
        listType: parent.type.name as ListTypeName,
        parentPos: $pos.before(d - 1),
        parentSize: parent.nodeSize,
        indexInParent: $pos.index(d - 1),
      }
    }
    if (parent.type.name === 'detailsContent' && !LIST_TYPES.has(node.type.name)) {
      return {
        pos: $pos.before(d),
        nodeSize: node.nodeSize,
        depth: d,
        typeName: node.type.name,
        kind: 'detailsChild',
        parentPos: $pos.before(d - 1),
        parentSize: parent.nodeSize,
        indexInParent: $pos.index(d - 1),
      }
    }
    if (d === 1 && !LIST_TYPES.has(node.type.name)) {
      return {
        pos: $pos.before(1),
        nodeSize: node.nodeSize,
        depth: 1,
        typeName: node.type.name,
        kind: 'top',
        indexInParent: $pos.index(0),
      }
    }
  }

  // Fallback for atom nodes directly at depth 0 (e.g. horizontalRule, attachmentFile, image).
  const direct = doc.nodeAt(clamped) ?? (clamped > 0 ? doc.nodeAt(clamped - 1) : null)
  if (direct && !LIST_TYPES.has(direct.type.name)) {
    const start = doc.nodeAt(clamped) === direct ? clamped : clamped - 1
    const $start = doc.resolve(start)
    if ($start.depth === 0) {
      return {
        pos: start,
        nodeSize: direct.nodeSize,
        depth: 1,
        typeName: direct.type.name,
        kind: 'top',
        indexInParent: $start.index(0),
      }
    }
  }
  return null
}

/** Re-resolves a block at `pos` against the latest document, returning null if it no longer exists. */
export function resolveBlock(doc: PmNode, pos: number, expectedType?: string): BlockTarget | null {
  if (pos < 0 || pos >= doc.content.size) return null
  const node = doc.nodeAt(pos)
  if (!node) return null
  if (expectedType && node.type.name !== expectedType) return null
  const $pos = doc.resolve(pos)
  const parent = $pos.parent
  const indexInParent = $pos.index($pos.depth)
  if ($pos.depth === 0) {
    if (LIST_TYPES.has(node.type.name)) return null
    return {
      pos,
      nodeSize: node.nodeSize,
      depth: 1,
      typeName: node.type.name,
      kind: 'top',
      indexInParent,
    }
  }
  if (ITEM_TYPES.has(node.type.name) && LIST_TYPES.has(parent.type.name)) {
    return {
      pos,
      nodeSize: node.nodeSize,
      depth: $pos.depth + 1,
      typeName: node.type.name,
      kind: 'listItem',
      listType: parent.type.name as ListTypeName,
      parentPos: $pos.before($pos.depth),
      parentSize: parent.nodeSize,
      indexInParent,
    }
  }
  if (parent.type.name === 'detailsContent' && !LIST_TYPES.has(node.type.name)) {
    return {
      pos,
      nodeSize: node.nodeSize,
      depth: $pos.depth + 1,
      typeName: node.type.name,
      kind: 'detailsChild',
      parentPos: $pos.before($pos.depth),
      parentSize: parent.nodeSize,
      indexInParent,
    }
  }
  return null
}

export function blockTypeKey(doc: PmNode, block: BlockTarget): BlockTypeKey {
  const node = doc.nodeAt(block.pos)
  if (!node) return 'text'
  switch (node.type.name) {
    case 'heading': {
      const level = Number(node.attrs.level ?? 1)
      if (level === 1) return 'h1'
      if (level === 2) return 'h2'
      if (level === 3) return 'h3'
      return 'h4'
    }
    case 'listItem':
      return block.listType === 'orderedList' ? 'orderedList' : 'bulletList'
    case 'taskItem':
      return 'taskList'
    case 'details':
      return 'details'
    case 'blockquote':
      return 'quote'
    case 'callout':
      return 'callout'
    case 'codeBlock':
      if (isAppFenceLanguage(node.attrs.language)) return 'appBlock'
      if (isMermaidLanguage(node.attrs.language)) return 'mermaid'
      return 'codeBlock'
    case 'fixnoteApp':
      return 'appBlock'
    case 'table':
      return 'table'
    case 'horizontalRule':
      return 'divider'
    case 'attachmentFile':
      return 'file'
    case 'image':
      return 'image'
    case 'paragraph': {
      if (node.childCount === 1 && node.firstChild?.type.name === 'image') return 'image'
      return 'text'
    }
    default:
      return 'text'
  }
}

export function blockCanTurnInto(doc: PmNode, block: BlockTarget): boolean {
  const node = doc.nodeAt(block.pos)
  if (!node) return false
  if (
    node.type.name === 'paragraph' &&
    node.childCount === 1 &&
    node.firstChild?.type.name === 'image'
  ) {
    return false
  }
  if (
    node.type.name === 'codeBlock' &&
    (isAppFenceLanguage(node.attrs.language) || isMermaidLanguage(node.attrs.language))
  ) {
    return false
  }
  return CONVERTIBLE_TYPES.has(node.type.name)
}

export function blockStats(doc: PmNode, block: BlockTarget): { words: number; chars: number } {
  const node = doc.nodeAt(block.pos)
  if (!node) return { words: 0, chars: 0 }
  const clean = redactProtectedReferences(node.textBetween(0, node.content.size, ' ', ' '))
  const trimmed = clean.trim()
  const words = trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0
  return { words, chars: trimmed.length }
}

/** Returns the inner text range of a block for Comment / Ask AI, or null if it has no text. */
export function blockTextRange(
  doc: PmNode,
  block: BlockTarget,
): { from: number; to: number } | null {
  const node = doc.nodeAt(block.pos)
  if (!node) return null
  if (!node.textContent.trim()) return null
  let firstText: number | null = null
  let lastText: number | null = null
  node.descendants((child, offset) => {
    if (child.isText && child.text) {
      const start = block.pos + 1 + offset
      const end = start + child.nodeSize
      if (firstText === null) firstText = start
      lastText = end
    }
    return true
  })
  if (firstText === null || lastText === null || firstText >= lastText) return null
  return { from: firstText, to: lastText }
}

/** Serializes a single block to clean Markdown (redacting protected references) for copying. */
export function blockMarkdown(editor: Editor, block: BlockTarget): string {
  const doc = editor.state.doc
  const node = doc.nodeAt(block.pos)
  if (!node) return ''
  let serializable: PmNode = node
  if (block.kind === 'listItem' && block.listType) {
    const listType = editor.schema.nodes[block.listType]
    if (listType) serializable = listType.create(null, node)
  }
  const manager = editor.markdown
  const raw = manager
    ? manager.serialize({ type: 'doc', content: [serializable.toJSON()] }).trim()
    : serializable.textContent
  return redactProtectedReferences(raw)
}

// ── Atomic block mutations (pure Markdown / 1 undo step) ────────────────────

/** Duplicates a block directly underneath itself in one atomic transaction. */
export function duplicateBlock(editor: Editor, block: BlockTarget): boolean {
  const view = getEditorView(editor)
  if (!view) return false
  const { state } = editor
  const live = resolveBlock(state.doc, block.pos, block.typeName)
  if (!live) return false
  const node = state.doc.nodeAt(live.pos)
  if (!node) return false
  const copy = node.type.schema.nodeFromJSON(node.toJSON())
  const insertPos = live.pos + live.nodeSize
  const tr = state.tr.insert(insertPos, copy)
  try {
    tr.setSelection(
      TextSelection.near(tr.doc.resolve(Math.min(insertPos + 1, tr.doc.content.size))),
    )
  } catch {
    // Atom nodes without text positions keep default selection.
  }
  view.dispatch(tr.scrollIntoView())
  view.focus()
  return true
}

/** Deletes a block while preserving ProseMirror schema invariants (no empty doc/list/detailsContent). */
export function deleteBlock(editor: Editor, block: BlockTarget): boolean {
  const view = getEditorView(editor)
  if (!view) return false
  const { state } = editor
  const live = resolveBlock(state.doc, block.pos, block.typeName)
  if (!live) return false
  const { doc, schema } = state
  const paragraph = schema.nodes.paragraph
  const tr = state.tr

  if (live.kind === 'listItem' && live.parentPos !== undefined && live.parentSize !== undefined) {
    const parentList = doc.nodeAt(live.parentPos)
    if (parentList && parentList.childCount === 1) {
      const $list = doc.resolve(live.parentPos)
      const listGrandParent = $list.parent
      if (
        (listGrandParent.type.name === 'doc' || listGrandParent.type.name === 'detailsContent') &&
        listGrandParent.childCount === 1 &&
        paragraph
      ) {
        tr.replaceWith(live.parentPos, live.parentPos + live.parentSize, paragraph.create())
      } else {
        tr.delete(live.parentPos, live.parentPos + live.parentSize)
      }
    } else {
      tr.delete(live.pos, live.pos + live.nodeSize)
    }
  } else if (live.kind === 'detailsChild' && live.parentPos !== undefined) {
    const parent = doc.nodeAt(live.parentPos)
    if (parent && parent.childCount === 1 && paragraph) {
      tr.replaceWith(live.pos, live.pos + live.nodeSize, paragraph.create())
    } else {
      tr.delete(live.pos, live.pos + live.nodeSize)
    }
  } else if (doc.childCount === 1 && paragraph) {
    tr.replaceWith(live.pos, live.pos + live.nodeSize, paragraph.create())
  } else {
    tr.delete(live.pos, live.pos + live.nodeSize)
  }

  const nextPos = Math.min(live.pos, tr.doc.content.size)
  try {
    tr.setSelection(TextSelection.near(tr.doc.resolve(nextPos)))
  } catch {
    // Keep default selection.
  }
  view.dispatch(tr.scrollIntoView())
  view.focus()
  return true
}

/** Collects inline content from the first textblock, plus any remaining blocks, for Turn Into. */
function extractBlockContent(
  node: PmNode,
  schema: PmNode['type']['schema'],
): {
  inline: Fragment
  blocks: PmNode[]
  plainText: string
} {
  const paragraph = schema.nodes.paragraph
  if (!paragraph) return { inline: Fragment.empty, blocks: [], plainText: node.textContent }

  if (node.type.name === 'paragraph' || node.type.name === 'heading') {
    return {
      inline: node.content,
      blocks: [paragraph.create(null, node.content)],
      plainText: node.textContent,
    }
  }
  if (node.type.name === 'codeBlock') {
    const text = node.textContent
    const lines = text.split('\n')
    const blocks = lines.map((line) => paragraph.create(null, line ? schema.text(line) : undefined))
    const inline = text ? Fragment.from(schema.text(text.replace(/\n/g, ' '))) : Fragment.empty
    return { inline, blocks, plainText: text }
  }
  if (node.type.name === 'details') {
    const summary = node.firstChild
    const body = node.childCount > 1 ? node.child(1) : null
    const blocks: PmNode[] = []
    const summaryInline = summary ? summary.content : Fragment.empty
    if (summary?.textContent.trim()) {
      blocks.push(paragraph.create(null, summaryInline))
    }
    if (body) {
      body.forEach((child) => {
        if (child.textContent.trim() || child.type.name !== 'paragraph' || !blocks.length) {
          blocks.push(child)
        }
      })
    }
    if (!blocks.length) blocks.push(paragraph.create())
    const inline = summary?.content.size
      ? summary.content
      : blocks[0]?.isTextblock
        ? blocks[0].content
        : Fragment.empty
    return { inline, blocks, plainText: node.textBetween(0, node.content.size, '\n') }
  }
  // blockquote, callout, listItem, taskItem
  const blocks: PmNode[] = []
  node.forEach((child) => {
    blocks.push(child)
  })
  if (!blocks.length) blocks.push(paragraph.create())
  const first = blocks[0]
  const inline = first?.isTextblock ? first.content : Fragment.empty
  return { inline, blocks, plainText: node.textBetween(0, node.content.size, '\n') }
}

/**
 * Converts a single addressable block into another Markdown block type in one atomic transaction.
 * When converting a single item inside a multi-item list into a non-list block, the surrounding list
 * splits cleanly around the converted block (just like Notion / standard Markdown).
 */
export function turnBlockInto(editor: Editor, block: BlockTarget, target: TurnIntoTarget): boolean {
  const view = getEditorView(editor)
  if (!view) return false
  const { state } = editor
  const live = resolveBlock(state.doc, block.pos, block.typeName)
  if (!live || !blockCanTurnInto(state.doc, live)) return false
  const node = state.doc.nodeAt(live.pos)
  if (!node) return false

  const { schema } = state
  const currentType = blockTypeKey(state.doc, live)
  if (currentType === target) return true

  // Fast path: listItem <-> different list type when converting an item inside a list.
  if (
    live.kind === 'listItem' &&
    live.parentPos !== undefined &&
    live.parentSize !== undefined &&
    (target === 'bulletList' || target === 'orderedList' || target === 'taskList')
  ) {
    const targetListType = schema.nodes[target]
    const targetItemType = schema.nodes[target === 'taskList' ? 'taskItem' : 'listItem']
    const parentList = state.doc.nodeAt(live.parentPos)
    if (!targetListType || !targetItemType || !parentList) return false
    const convertedItem = targetItemType.create(
      target === 'taskList' ? { checked: Boolean(node.attrs.checked) } : null,
      node.content,
    )
    const wrapped = targetListType.create(null, convertedItem)
    const beforeItems: PmNode[] = []
    const afterItems: PmNode[] = []
    for (let i = 0; i < parentList.childCount; i++) {
      if (i < live.indexInParent) beforeItems.push(parentList.child(i))
      else if (i > live.indexInParent) afterItems.push(parentList.child(i))
    }
    const replacement: PmNode[] = []
    if (beforeItems.length) replacement.push(parentList.type.create(parentList.attrs, beforeItems))
    replacement.push(wrapped)
    if (afterItems.length) replacement.push(parentList.type.create(parentList.attrs, afterItems))
    const tr = state.tr.replaceWith(live.parentPos, live.parentPos + live.parentSize, replacement)
    const beforeSize = beforeItems.length ? (replacement[0]?.nodeSize ?? 0) : 0
    const focusAt = live.parentPos + beforeSize + 2
    try {
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(focusAt, tr.doc.content.size))))
    } catch {
      // Keep default selection.
    }
    view.dispatch(tr.scrollIntoView())
    view.focus()
    return true
  }

  const { inline, blocks, plainText } = extractBlockContent(node, schema)
  const paragraph = schema.nodes.paragraph
  if (!paragraph) return false

  let replacement: PmNode[] | null = null
  switch (target) {
    case 'text':
      replacement = blocks.map((b) =>
        b.type.name === 'heading' ? paragraph.create(null, b.content) : b,
      )
      break
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4': {
      const heading = schema.nodes.heading
      if (!heading) return false
      const level = Number(target.slice(1))
      const first = heading.create({ level }, inline)
      replacement = blocks.length > 1 ? [first, ...blocks.slice(1)] : [first]
      break
    }
    case 'bulletList':
    case 'orderedList':
    case 'taskList': {
      const listType = schema.nodes[target]
      const itemType = schema.nodes[target === 'taskList' ? 'taskItem' : 'listItem']
      if (!listType || !itemType) return false
      const itemContent = blocks.map((b) =>
        b.type.name === 'heading' ? paragraph.create(null, b.content) : b,
      )
      const firstBlock = itemContent[0]
      const validContent =
        firstBlock && firstBlock.type.name === 'paragraph'
          ? itemContent
          : [paragraph.create(null, inline), ...itemContent]
      const item = itemType.create(target === 'taskList' ? { checked: false } : null, validContent)
      replacement = [listType.create(null, item)]
      break
    }
    case 'details': {
      const details = schema.nodes.details
      const summary = schema.nodes.detailsSummary
      const detailsContent = schema.nodes.detailsContent
      if (!details || !summary || !detailsContent) return false
      const summaryText = blocks[0]?.textContent ?? ''
      const summaryNode = summary.create(null, summaryText ? schema.text(summaryText) : undefined)
      const bodyBlocks = blocks.length > 1 ? blocks.slice(1) : [paragraph.create()]
      const contentNode = detailsContent.create(null, bodyBlocks)
      replacement = [details.create(null, [summaryNode, contentNode])]
      break
    }
    case 'quote': {
      const blockquote = schema.nodes.blockquote
      if (!blockquote) return false
      replacement = [blockquote.create(null, blocks)]
      break
    }
    case 'callout': {
      const callout = schema.nodes.callout
      if (!callout) return false
      replacement = [callout.create({ type: 'note', title: '', fold: '' }, blocks)]
      break
    }
    case 'codeBlock': {
      const codeBlock = schema.nodes.codeBlock
      if (!codeBlock) return false
      replacement = [codeBlock.create(null, plainText ? schema.text(plainText) : undefined)]
      break
    }
  }

  if (!replacement?.length) return false

  // If converting a single listItem into a non-list block, split its parent list cleanly.
  if (live.kind === 'listItem' && live.parentPos !== undefined && live.parentSize !== undefined) {
    const parentList = state.doc.nodeAt(live.parentPos)
    if (!parentList) return false
    const $list = state.doc.resolve(live.parentPos)
    // Nested list inside a listItem can't directly contain headings/etc. outside parent; split at list level.
    const beforeItems: PmNode[] = []
    const afterItems: PmNode[] = []
    for (let i = 0; i < parentList.childCount; i++) {
      if (i < live.indexInParent) beforeItems.push(parentList.child(i))
      else if (i > live.indexInParent) afterItems.push(parentList.child(i))
    }
    const out: PmNode[] = []
    if (beforeItems.length) out.push(parentList.type.create(parentList.attrs, beforeItems))
    out.push(...replacement)
    if (afterItems.length) out.push(parentList.type.create(parentList.attrs, afterItems))
    // Verify parent of parentList accepts these nodes (e.g. doc or detailsContent or listItem).
    const firstReplacement = replacement[0]
    if (
      firstReplacement &&
      $list.parent.canReplaceWith($list.index(), $list.index() + 1, firstReplacement.type)
    ) {
      const tr = state.tr.replaceWith(live.parentPos, live.parentPos + live.parentSize, out)
      const beforeSize = beforeItems.length ? (out[0]?.nodeSize ?? 0) : 0
      const focusAt = live.parentPos + beforeSize + 1
      try {
        tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(focusAt, tr.doc.content.size))))
      } catch {
        // Keep default selection.
      }
      view.dispatch(tr.scrollIntoView())
      view.focus()
      return true
    }
    return false
  }

  const tr = state.tr.replaceWith(live.pos, live.pos + live.nodeSize, replacement)
  try {
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(live.pos + 1, tr.doc.content.size))))
  } catch {
    // Keep default selection.
  }
  view.dispatch(tr.scrollIntoView())
  view.focus()
  return true
}

// ── Atomic block drag-and-drop reordering ───────────────────────────────────

/** Finds the outermost enclosing list of a listItem (either directly inside `doc` or `detailsContent`). */
function enclosingListContainer(
  doc: PmNode,
  block: BlockTarget,
): {
  listPos: number
  listNode: PmNode
  childIndex: number
  parentKind: 'doc' | 'detailsContent'
} | null {
  if (block.kind !== 'listItem') return null
  const $pos = doc.resolve(block.pos + 1)
  for (let d = 1; d <= $pos.depth; d++) {
    const node = $pos.node(d)
    const parent = $pos.node(d - 1)
    if (
      LIST_TYPES.has(node.type.name) &&
      (parent.type.name === 'doc' || parent.type.name === 'detailsContent')
    ) {
      return {
        listPos: $pos.before(d),
        listNode: node,
        childIndex: $pos.index(d),
        parentKind: parent.type.name as 'doc' | 'detailsContent',
      }
    }
  }
  return null
}

/** True if dropping `source` at `(target, side)` is valid and would actually change document order. */
export function canMoveBlock(
  source: BlockTarget,
  target: BlockTarget,
  side: 'before' | 'after',
): boolean {
  // Cannot drop onto self or inside own subtree.
  if (target.pos >= source.pos && target.pos < source.pos + source.nodeSize) return false

  // No-op check when source and target share the same parent container.
  const sameParent = source.depth === target.depth && source.parentPos === target.parentPos
  if (sameParent) {
    if (side === 'before' && target.pos === source.pos + source.nodeSize) return false
    if (side === 'after' && target.pos + target.nodeSize === source.pos) return false
  }
  return true
}

/**
 * Moves `source` before or after `target` in a single atomic ProseMirror transaction.
 * Supports:
 * - top-level block <-> top-level block
 * - list item <-> list item (same list, nested/outer list, or across bullet/ordered/task lists)
 * - list item -> top-level / detailsContent (wrapped in its list type)
 * - top-level / detailsContent -> before/after/splitting a list
 * - blocks inside `detailsContent` <-> top-level or within `detailsContent`
 */
export function moveBlock(
  editor: Editor,
  sourceRef: BlockTarget,
  targetRef: BlockTarget,
  side: 'before' | 'after',
): boolean {
  const view = getEditorView(editor)
  if (!view) return false
  const { state } = editor
  const { doc, schema } = state
  const source = resolveBlock(doc, sourceRef.pos, sourceRef.typeName)
  const target = resolveBlock(doc, targetRef.pos, targetRef.typeName)
  if (!source || !target || !canMoveBlock(source, target, side)) return false

  const sourceNode = doc.nodeAt(source.pos)
  if (!sourceNode) return false
  const paragraph = schema.nodes.paragraph

  // Helper: delete source from `tr` while preserving schema invariants (no empty list/detailsContent).
  const deleteSource = (tr: typeof state.tr): boolean => {
    if (
      source.kind === 'listItem' &&
      source.parentPos !== undefined &&
      source.parentSize !== undefined
    ) {
      const parentList = doc.nodeAt(source.parentPos)
      if (!parentList) return false
      if (parentList.childCount === 1) {
        const $list = doc.resolve(source.parentPos)
        if (
          $list.parent.type.name === 'detailsContent' &&
          $list.parent.childCount === 1 &&
          paragraph
        ) {
          tr.replaceWith(source.parentPos, source.parentPos + source.parentSize, paragraph.create())
        } else {
          tr.delete(source.parentPos, source.parentPos + source.parentSize)
        }
      } else {
        tr.delete(source.pos, source.pos + source.nodeSize)
      }
      return true
    }
    if (source.kind === 'detailsChild' && source.parentPos !== undefined) {
      const parent = doc.nodeAt(source.parentPos)
      if (parent && parent.childCount === 1 && paragraph) {
        tr.replaceWith(source.pos, source.pos + source.nodeSize, paragraph.create())
        return true
      }
    }
    tr.delete(source.pos, source.pos + source.nodeSize)
    return true
  }

  // Case 1: listItem -> listItem (reorder within list, lift/nest, or move between list types).
  if (source.kind === 'listItem' && target.kind === 'listItem' && target.listType) {
    const neededItemType = schema.nodes[target.listType === 'taskList' ? 'taskItem' : 'listItem']
    if (!neededItemType) return false
    const nodeToInsert =
      sourceNode.type === neededItemType
        ? sourceNode
        : neededItemType.create(
            target.listType === 'taskList' ? { checked: false } : null,
            sourceNode.content,
          )
    const rawInsertPos = side === 'before' ? target.pos : target.pos + target.nodeSize
    const tr = state.tr
    if (!deleteSource(tr)) return false
    const insertPos = tr.mapping.map(rawInsertPos, side === 'before' ? -1 : 1)
    tr.insert(insertPos, nodeToInsert)
    try {
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(Math.min(insertPos + 1, tr.doc.content.size))),
      )
    } catch {
      // Keep default selection.
    }
    view.dispatch(tr.scrollIntoView())
    return true
  }

  // Case 2: listItem -> top-level or detailsContent (wrap in its original list type).
  if (source.kind === 'listItem' && source.listType && target.kind !== 'listItem') {
    const listType = schema.nodes[source.listType]
    if (!listType) return false
    const wrapped = listType.create(null, sourceNode)
    const rawInsertPos = side === 'before' ? target.pos : target.pos + target.nodeSize
    const tr = state.tr
    if (!deleteSource(tr)) return false
    const insertPos = tr.mapping.map(rawInsertPos, side === 'before' ? -1 : 1)
    tr.insert(insertPos, wrapped)
    try {
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(Math.min(insertPos + 2, tr.doc.content.size))),
      )
    } catch {
      // Keep default selection.
    }
    view.dispatch(tr.scrollIntoView())
    return true
  }

  // Case 3: top-level or detailsChild -> top-level or detailsChild.
  if (source.kind !== 'listItem' && target.kind !== 'listItem') {
    const rawInsertPos = side === 'before' ? target.pos : target.pos + target.nodeSize
    const tr = state.tr
    if (!deleteSource(tr)) return false
    const insertPos = tr.mapping.map(rawInsertPos, side === 'before' ? -1 : 1)
    tr.insert(insertPos, sourceNode)
    try {
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(Math.min(insertPos + 1, tr.doc.content.size))),
      )
    } catch {
      // Keep default selection.
    }
    view.dispatch(tr.scrollIntoView())
    return true
  }

  // Case 4: top-level or detailsChild -> listItem (drop before/after the list, or split the list).
  if (source.kind !== 'listItem' && target.kind === 'listItem') {
    const container = enclosingListContainer(doc, target)
    if (!container) return false
    const { listPos, listNode, childIndex } = container
    // Dropping before the first item -> place directly before the list.
    if (side === 'before' && childIndex === 0) {
      if (source.pos + source.nodeSize === listPos) return false
      const tr = state.tr
      if (!deleteSource(tr)) return false
      const insertPos = tr.mapping.map(listPos, -1)
      tr.insert(insertPos, sourceNode)
      view.dispatch(tr.scrollIntoView())
      return true
    }
    // Dropping after the last item -> place directly after the list.
    if (side === 'after' && childIndex === listNode.childCount - 1) {
      const listEnd = listPos + listNode.nodeSize
      if (source.pos === listEnd) return false
      const tr = state.tr
      if (!deleteSource(tr)) return false
      const insertPos = tr.mapping.map(listEnd, 1)
      tr.insert(insertPos, sourceNode)
      view.dispatch(tr.scrollIntoView())
      return true
    }
    // Dropping in the middle of the list -> split the list around the moved block.
    const splitAt = side === 'before' ? childIndex : childIndex + 1
    const beforeItems: PmNode[] = []
    const afterItems: PmNode[] = []
    for (let i = 0; i < listNode.childCount; i++) {
      if (i < splitAt) beforeItems.push(listNode.child(i))
      else afterItems.push(listNode.child(i))
    }
    const replacement: PmNode[] = []
    if (beforeItems.length) replacement.push(listNode.type.create(listNode.attrs, beforeItems))
    replacement.push(sourceNode)
    if (afterItems.length) replacement.push(listNode.type.create(listNode.attrs, afterItems))

    const tr = state.tr
    if (!deleteSource(tr)) return false
    const mappedStart = tr.mapping.map(listPos, -1)
    const mappedEnd = tr.mapping.map(listPos + listNode.nodeSize, 1)
    tr.replaceWith(mappedStart, mappedEnd, replacement)
    view.dispatch(tr.scrollIntoView())
    return true
  }

  return false
}
