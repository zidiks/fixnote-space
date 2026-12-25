import type { Folder } from '@fixnote/core'

/** Custom MIME type for reordering sidebar folders (distinct from `NOTE_DRAG_TYPE`). */
export const FOLDER_DRAG_TYPE = 'application/x-fixnote-folder'

export function startFolderDrag(data: DataTransfer, folderId: string) {
  data.setData(FOLDER_DRAG_TYPE, folderId)
  data.effectAllowed = 'move'
}

export const isFolderDrag = (data: DataTransfer | null): boolean =>
  data?.types.includes(FOLDER_DRAG_TYPE) ?? false

/**
 * Walks up from `folderId` until reaching the folder whose `parentId === targetParentId`.
 * Lets a user drag a root folder past expanded subfolders of another root folder without dead zones.
 */
export function siblingAncestorOf(
  folders: readonly Folder[],
  folderId: string,
  targetParentId: string | null,
): Folder | null {
  const byId = new Map(folders.map((f) => [f.id, f]))
  const seen = new Set<string>()
  for (let at = byId.get(folderId); at && !seen.has(at.id); at = byId.get(at.parentId ?? '')) {
    seen.add(at.id)
    if (at.parentId === targetParentId) return at
  }
  return null
}

/**
 * Computes the new ordered sibling IDs after moving `draggedId` before or after `targetId`.
 * Returns `null` when the drop would leave the sibling order unchanged.
 */
export function computeReorderedSiblingIds(
  siblingIds: readonly string[],
  draggedId: string,
  targetId: string,
  side: 'before' | 'after',
): string[] | null {
  const fromIdx = siblingIds.indexOf(draggedId)
  const targetIdx = siblingIds.indexOf(targetId)
  if (fromIdx === -1 || targetIdx === -1 || draggedId === targetId) return null

  const next = siblingIds.filter((id) => id !== draggedId)
  const insertTarget = next.indexOf(targetId)
  if (insertTarget === -1) return null
  const insertAt = side === 'before' ? insertTarget : insertTarget + 1
  next.splice(insertAt, 0, draggedId)

  if (next.every((id, i) => id === siblingIds[i])) return null
  return next
}

/**
 * Returns the last visible row key inside `folderId`'s subtree, so an `after` drop line renders
 * cleanly beneath an expanded folder's visible children instead of slicing between parent and child.
 */
export function lastVisibleDescendantId(
  children: Map<string | null, Folder[]>,
  collapsed: ReadonlySet<string>,
  folderId: string,
): string {
  let current = folderId
  const seen = new Set<string>([folderId])
  while (!collapsed.has(current)) {
    const kids = children.get(current)
    const last = kids?.[kids.length - 1]
    if (!last || seen.has(last.id)) break
    seen.add(last.id)
    current = last.id
  }
  return current
}
