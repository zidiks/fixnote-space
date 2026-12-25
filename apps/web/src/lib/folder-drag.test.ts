import type { Folder } from '@fixnote/core'
import { describe, expect, it } from 'vitest'
import {
  canReparentFolder,
  computeOrderedSiblingIdsForMove,
  computeReorderedSiblingIds,
  lastVisibleDescendantId,
  resolveFolderDropTarget,
  siblingAncestorOf,
} from './folder-drag'

function folder(
  id: string,
  parentId: string | null = null,
  opts: Partial<Pick<Folder, 'sort' | 'shared' | 'access'>> = {},
): Folder {
  return {
    id,
    parentId,
    name: id,
    sort: opts.sort ?? 0,
    noteCount: 0,
    shared: opts.shared ?? null,
    access: opts.access ?? null,
  }
}

function buildChildren(folders: readonly Folder[]) {
  const map = new Map<string | null, Folder[]>()
  for (const f of folders) {
    const list = map.get(f.parentId) ?? []
    list.push(f)
    map.set(f.parentId, list)
  }
  return map
}

describe('folder-drag helpers', () => {
  it('computes reordered sibling IDs for before and after drops', () => {
    expect(computeReorderedSiblingIds(['a', 'b', 'c'], 'c', 'a', 'before')).toEqual(['c', 'a', 'b'])
    expect(computeReorderedSiblingIds(['a', 'b', 'c'], 'a', 'b', 'after')).toEqual(['b', 'a', 'c'])
    expect(computeReorderedSiblingIds(['a', 'b', 'c'], 'a', 'c', 'after')).toEqual(['b', 'c', 'a'])
    expect(computeReorderedSiblingIds(['a', 'b', 'c'], 'a', 'b', 'before')).toBeNull()
    expect(computeReorderedSiblingIds(['a', 'b', 'c'], 'b', 'a', 'after')).toBeNull()
    expect(computeReorderedSiblingIds(['a', 'b', 'c'], 'b', 'b', 'before')).toBeNull()
  })

  it('walks up from nested descendants to the sibling matching targetParentId', () => {
    const folders = [
      folder('rootA'),
      folder('rootB'),
      folder('childB1', 'rootB'),
      folder('grandB1a', 'childB1'),
    ]
    expect(siblingAncestorOf(folders, 'grandB1a', null)?.id).toBe('rootB')
    expect(siblingAncestorOf(folders, 'childB1', 'rootB')?.id).toBe('childB1')
    expect(siblingAncestorOf(folders, 'rootA', 'rootB')).toBeNull()
  })

  it('finds the last visible descendant row for after-drop placement', () => {
    const children = buildChildren([
      folder('a'),
      folder('b'),
      folder('b1', 'b'),
      folder('b2', 'b'),
      folder('b2x', 'b2'),
    ])
    expect(lastVisibleDescendantId(children, new Set(), 'b')).toBe('b2x')
    expect(lastVisibleDescendantId(children, new Set(['b2']), 'b')).toBe('b2')
    expect(lastVisibleDescendantId(children, new Set(['b']), 'b')).toBe('b')
  })

  it('enforces reparent rules for cycles, shared roots, view-only, and shared boundaries', () => {
    const folders = [
      folder('p1'),
      folder('p2'),
      folder('p1a', 'p1'),
      folder('sharedEdit', null, { shared: 'edit', access: 'edit' }),
      folder('sharedSubA', 'sharedEdit', { access: 'edit' }),
      folder('sharedSubB', 'sharedEdit', { access: 'edit' }),
      folder('sharedView', null, { shared: 'view', access: 'view' }),
      folder('sharedViewSub', 'sharedView', { access: 'view' }),
    ]
    // Personal <-> personal & root allowed; cycle blocked.
    expect(canReparentFolder(folders, 'p2', 'p1')).toBe(true)
    expect(canReparentFolder(folders, 'p1a', null)).toBe(true)
    expect(canReparentFolder(folders, 'p1', 'p1a')).toBe(false)
    expect(canReparentFolder(folders, 'p1', 'p1')).toBe(false)
    // Shared roots stay at top level.
    expect(canReparentFolder(folders, 'sharedEdit', 'p1')).toBe(false)
    // Subfolders inside an editable shared folder can reparent inside that same shared folder.
    expect(canReparentFolder(folders, 'sharedSubA', 'sharedSubB')).toBe(true)
    expect(canReparentFolder(folders, 'sharedSubA', 'sharedEdit')).toBe(true)
    // Cannot cross shared <-> personal boundaries or touch view-only folders.
    expect(canReparentFolder(folders, 'sharedSubA', null)).toBe(false)
    expect(canReparentFolder(folders, 'sharedSubA', 'p1')).toBe(false)
    expect(canReparentFolder(folders, 'p1', 'sharedEdit')).toBe(false)
    expect(canReparentFolder(folders, 'sharedViewSub', 'sharedView')).toBe(false)
  })

  it('resolves inside vs between with sticky hysteresis so tiny mouse moves never jitter', () => {
    const folders = [folder('a'), folder('b'), folder('c')]
    const children = buildChildren(folders)
    const collapsed = new Set<string>()

    // Fresh hover in middle of `c` -> inside `c`.
    const inside = resolveFolderDropTarget({
      folders,
      children,
      collapsed,
      draggedId: 'a',
      hoveredId: 'c',
      ratioY: 0.5,
      prev: null,
    })
    expect(inside).toMatchObject({ mode: 'inside', targetId: 'c', depth: 1 })

    // Moving slightly toward top edge (0.21) stays `inside` thanks to sticky deadband (0.17).
    const stickyInside = resolveFolderDropTarget({
      folders,
      children,
      collapsed,
      draggedId: 'a',
      hoveredId: 'c',
      ratioY: 0.21,
      prev: inside,
    })
    expect(stickyInside).toMatchObject({ mode: 'inside', targetId: 'c' })

    // Crossing clearly past 0.17 switches cleanly to `before c`.
    const switchedBefore = resolveFolderDropTarget({
      folders,
      children,
      collapsed,
      draggedId: 'a',
      hoveredId: 'c',
      ratioY: 0.12,
      prev: inside,
    })
    expect(switchedBefore).toMatchObject({
      mode: 'before',
      targetId: 'c',
      parentId: null,
      depth: 0,
    })

    // Moving slightly back down (0.29) stays `before c` thanks to sticky deadband (0.33).
    const stickyBefore = resolveFolderDropTarget({
      folders,
      children,
      collapsed,
      draggedId: 'a',
      hoveredId: 'c',
      ratioY: 0.29,
      prev: switchedBefore,
    })
    expect(stickyBefore).toMatchObject({ mode: 'before', targetId: 'c' })
  })

  it('supports pulling a subfolder out to root and moving between folders', () => {
    const folders = [
      folder('social'),
      folder('x', 'social'),
      folder('yt', 'social'),
      folder('reels'),
    ]
    const children = buildChildren(folders)
    const collapsed = new Set<string>()

    // Drag `x` onto middle of `yt` -> nest inside `yt`.
    const nestInSibling = resolveFolderDropTarget({
      folders,
      children,
      collapsed,
      draggedId: 'x',
      hoveredId: 'yt',
      ratioY: 0.5,
      prev: null,
    })
    expect(nestInSibling).toMatchObject({ mode: 'inside', targetId: 'yt', depth: 2 })

    // Drag `x` onto top edge of `reels` -> pull out to root before `reels`.
    const toRoot = resolveFolderDropTarget({
      folders,
      children,
      collapsed,
      draggedId: 'x',
      hoveredId: 'reels',
      ratioY: 0.15,
      prev: null,
    })
    expect(toRoot).toMatchObject({
      mode: 'before',
      targetId: 'reels',
      parentId: null,
      depth: 0,
    })
    expect(
      computeOrderedSiblingIdsForMove(children, folders[1] as Folder, null, 'reels', 'before'),
    ).toEqual(['social', 'x', 'reels'])

    // Drag `x` to bottom edge of last child `yt` while pulling left -> outdent after `social`.
    const outdented = resolveFolderDropTarget({
      folders,
      children,
      collapsed,
      draggedId: 'x',
      hoveredId: 'yt',
      ratioY: 0.9,
      offsetX: 16,
      prev: null,
    })
    expect(outdented).toMatchObject({
      mode: 'after',
      targetId: 'social',
      parentId: null,
      depth: 0,
      visualRowId: 'yt',
      visualEdge: 'bottom',
    })
  })
})
