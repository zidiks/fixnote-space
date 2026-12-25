import type { Folder } from '@fixnote/core'
import { describe, expect, it } from 'vitest'
import {
  computeReorderedSiblingIds,
  lastVisibleDescendantId,
  siblingAncestorOf,
} from './folder-drag'

function folder(id: string, parentId: string | null = null, sort = 0): Folder {
  return { id, parentId, name: id, sort, noteCount: 0, shared: null, access: null }
}

describe('folder-drag helpers', () => {
  it('computes reordered sibling IDs for before and after drops', () => {
    expect(computeReorderedSiblingIds(['a', 'b', 'c'], 'c', 'a', 'before')).toEqual(['c', 'a', 'b'])
    expect(computeReorderedSiblingIds(['a', 'b', 'c'], 'a', 'b', 'after')).toEqual(['b', 'a', 'c'])
    expect(computeReorderedSiblingIds(['a', 'b', 'c'], 'a', 'c', 'after')).toEqual(['b', 'c', 'a'])
    // No-op drops return null.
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

  it('finds the last visible descendant row for after-drop line placement', () => {
    const children = new Map<string | null, Folder[]>([
      [null, [folder('a'), folder('b')]],
      ['b', [folder('b1', 'b'), folder('b2', 'b')]],
      ['b2', [folder('b2x', 'b2')]],
    ])
    expect(lastVisibleDescendantId(children, new Set(), 'b')).toBe('b2x')
    expect(lastVisibleDescendantId(children, new Set(['b2']), 'b')).toBe('b2')
    expect(lastVisibleDescendantId(children, new Set(['b']), 'b')).toBe('b')
  })
})
