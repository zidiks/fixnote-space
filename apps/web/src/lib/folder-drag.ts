import type { Folder } from '@fixnote/core'

/** Custom MIME type for dragging sidebar folders (distinct from `NOTE_DRAG_TYPE`). */
export const FOLDER_DRAG_TYPE = 'application/x-fixnote-folder'

export type FolderDropTarget =
  | {
      mode: 'inside'
      /** Folder that will become the new parent. */
      targetId: string
      /** Visible row highlighted as container target (same as `targetId`). */
      visualRowId: string
      /** Resulting child depth when dropped inside `targetId`. */
      depth: number
    }
  | {
      mode: 'before' | 'after'
      /** Sibling folder we are inserting before or after. */
      targetId: string
      /** Resulting parentId (`null` = root). */
      parentId: string | null
      /** Resulting tree depth (`0` = root). */
      depth: number
      /** Visible row anchoring the parted drop-slot pill. */
      visualRowId: string
      visualEdge: 'top' | 'bottom'
      /** Hovered row that originally produced this target (used for sticky hysteresis). */
      sourceRowId: string
    }

export function startFolderDrag(data: DataTransfer, folderId: string, label?: string) {
  data.setData(FOLDER_DRAG_TYPE, folderId)
  data.effectAllowed = 'move'
  if (label && typeof document !== 'undefined') {
    const ghost = document.createElement('div')
    ghost.textContent = label
    Object.assign(ghost.style, {
      position: 'fixed',
      top: '-9999px',
      left: '-9999px',
      maxWidth: '210px',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      padding: '5px 11px',
      borderRadius: '8px',
      fontSize: '12px',
      fontWeight: '500',
      lineHeight: '16px',
      fontFamily: 'var(--ui-font, system-ui, sans-serif)',
      background: 'var(--color-popover, #211f1c)',
      color: 'var(--color-popover-foreground, #ebe9e6)',
      border: '1px solid var(--color-border, #353230)',
      boxShadow: '0 6px 18px rgb(0 0 0 / 0.22)',
      pointerEvents: 'none',
    })
    document.body.appendChild(ghost)
    try {
      data.setDragImage(ghost, 14, 14)
    } catch {
      // Some webviews disallow custom drag images; fall back gracefully.
    }
    requestAnimationFrame(() => ghost.remove())
  }
}

export const isFolderDrag = (data: DataTransfer | null): boolean =>
  data?.types.includes(FOLDER_DRAG_TYPE) ?? false

function sharedRootOf(byId: Map<string, Folder>, folderId: string | null): Folder | null {
  if (!folderId) return null
  const seen = new Set<string>()
  for (let at = byId.get(folderId); at && !seen.has(at.id); at = byId.get(at.parentId ?? '')) {
    seen.add(at.id)
    if (at.shared) return at
  }
  return null
}

function depthOf(byId: Map<string, Folder>, folderId: string): number {
  let depth = 0
  const seen = new Set<string>([folderId])
  for (let at = byId.get(folderId)?.parentId ?? null; at && !seen.has(at); ) {
    seen.add(at)
    depth++
    at = byId.get(at)?.parentId ?? null
  }
  return depth
}

/** True when `folderId` equals `ancestorId` or lives inside `ancestorId`'s subtree. */
export function isDescendantFolder(
  folders: readonly Folder[],
  folderId: string | null,
  ancestorId: string,
): boolean {
  if (!folderId) return false
  const byId = new Map(folders.map((f) => [f.id, f]))
  return isDescendantByMap(byId, folderId, ancestorId)
}

function isDescendantByMap(
  byId: Map<string, Folder>,
  folderId: string | null,
  ancestorId: string,
): boolean {
  if (!folderId) return false
  const seen = new Set<string>()
  for (let at = byId.get(folderId); at && !seen.has(at.id); at = byId.get(at.parentId ?? '')) {
    seen.add(at.id)
    if (at.id === ancestorId) return true
  }
  return false
}

/**
 * True when `draggedId` may change its parent to `newParentId` (`null` = root).
 * Prevents cycles, keeps shared roots at top level, respects view-only access, and preserves
 * shared-folder boundaries (personal stays personal; subfolders stay inside their shared folder).
 */
export function canReparentFolder(
  folders: readonly Folder[],
  draggedId: string,
  newParentId: string | null,
): boolean {
  const byId = new Map(folders.map((f) => [f.id, f]))
  const dragged = byId.get(draggedId)
  if (!dragged) return false
  if (dragged.shared) return false
  if (dragged.access === 'view') return false
  if (newParentId === draggedId) return false
  if (newParentId !== null && isDescendantByMap(byId, newParentId, draggedId)) return false
  if (newParentId !== null) {
    const target = byId.get(newParentId)
    if (!target || target.access === 'view') return false
  }
  const sourceRoot = sharedRootOf(byId, draggedId)
  const targetRoot = sharedRootOf(byId, newParentId)
  return (sourceRoot?.id ?? null) === (targetRoot?.id ?? null)
}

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
 * Computes the ordered sibling list for `targetParentId` when inserting `draggedId` either
 * before/after `anchorId`, or appended at the end (`anchorId = null`, for `inside` drops).
 * Returns `null` if the folder already sits in the exact same parent and position.
 */
export function computeOrderedSiblingIdsForMove(
  children: Map<string | null, Folder[]>,
  dragged: Folder,
  targetParentId: string | null,
  anchorId: string | null,
  side: 'before' | 'after' | 'end',
): string[] | null {
  const current = (children.get(targetParentId) ?? []).map((f) => f.id)
  if (dragged.parentId === targetParentId) {
    if (side === 'end' || !anchorId) return null
    return computeReorderedSiblingIds(current, dragged.id, anchorId, side)
  }
  const without = current.filter((id) => id !== dragged.id)
  if (side === 'end' || !anchorId) {
    return [...without, dragged.id]
  }
  const idx = without.indexOf(anchorId)
  if (idx === -1) return [...without, dragged.id]
  const insertAt = side === 'before' ? idx : idx + 1
  without.splice(insertAt, 0, dragged.id)
  return without
}

/**
 * Returns the last visible row key inside `folderId`'s subtree, so an `after` drop slot renders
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

/**
 * Resolves a hovered folder row + pointer geometry into a stable `FolderDropTarget`.
 * Uses asymmetric target zones + sticky hysteresis deadbands (`±8%` vertical) so dragging never
 * jitters between "insert between folders" and "nest inside folder".
 */
export function resolveFolderDropTarget({
  folders,
  children,
  collapsed,
  draggedId,
  hoveredId,
  ratioY,
  offsetX,
  prev,
}: {
  folders: readonly Folder[]
  children: Map<string | null, Folder[]>
  collapsed: ReadonlySet<string>
  draggedId: string
  hoveredId: string
  /** Normalized vertical pointer position within the stationary row (`0` = top, `1` = bottom). */
  ratioY: number
  /** Optional pointer X relative to the row's left edge, enabling left-pull outdent on last child. */
  offsetX?: number
  prev: FolderDropTarget | null
}): FolderDropTarget | null {
  const byId = new Map(folders.map((f) => [f.id, f]))
  const dragged = byId.get(draggedId)
  const hovered = byId.get(hoveredId)
  if (!dragged || !hovered) return null
  if (hoveredId === draggedId || isDescendantByMap(byId, hoveredId, draggedId)) return null

  const canNest = canReparentFolder(folders, draggedId, hoveredId) && dragged.parentId !== hoveredId
  const canInsertAtHoveredParent =
    dragged.parentId === hovered.parentId || canReparentFolder(folders, draggedId, hovered.parentId)
  const hoveredKids = children.get(hoveredId) ?? []
  const hasVisibleKids = !collapsed.has(hoveredId) && hoveredKids.length > 0

  const makeBetween = (
    target: Folder,
    side: 'before' | 'after',
    sourceRowId: string,
  ): FolderDropTarget | null => {
    const ordered = computeOrderedSiblingIdsForMove(
      children,
      dragged,
      target.parentId,
      target.id,
      side,
    )
    if (!ordered) return null
    const visualRowId =
      side === 'before' ? target.id : lastVisibleDescendantId(children, collapsed, target.id)
    return {
      mode: side,
      targetId: target.id,
      parentId: target.parentId,
      depth: depthOf(byId, target.id),
      visualRowId,
      visualEdge: side === 'before' ? 'top' : 'bottom',
      sourceRowId,
    }
  }

  const makeInside = (target: Folder): FolderDropTarget => ({
    mode: 'inside',
    targetId: target.id,
    visualRowId: target.id,
    depth: depthOf(byId, target.id) + 1,
  })

  const promoteOutdentIfPulledLeft = (
    candidate: FolderDropTarget | null,
  ): FolderDropTarget | null => {
    if (candidate?.mode !== 'after' || candidate.parentId === null) return candidate
    if (offsetX === undefined) return candidate
    let target = byId.get(candidate.targetId)
    let depth = candidate.depth
    while (target && target.parentId !== null) {
      const siblings = children.get(target.parentId) ?? []
      if (siblings[siblings.length - 1]?.id !== target.id) break
      const parent = byId.get(target.parentId)
      if (!parent) break
      const canPromote =
        dragged.parentId === parent.parentId ||
        canReparentFolder(folders, draggedId, parent.parentId)
      if (!canPromote) break
      const wasPromoted =
        prev?.mode === 'after' && prev.sourceRowId === hoveredId && prev.depth < depth
      const thresholdX = 10 + (depth - 1) * 14 + (wasPromoted ? 30 : 18)
      if (offsetX >= thresholdX) break
      target = parent
      depth--
    }
    if (!target || target.id === candidate.targetId) return candidate
    return makeBetween(target, 'after', hoveredId) ?? candidate
  }

  const samePrev =
    prev && (prev.mode === 'inside' ? prev.targetId === hoveredId : prev.sourceRowId === hoveredId)
      ? prev
      : null

  // 1. Both nesting and sibling insertion are valid on this row.
  if (canNest && canInsertAtHoveredParent) {
    if (hasVisibleKids) {
      // Expanded parent: top strip inserts before it; body nests inside it (no jump past children).
      const beforeCutoff =
        samePrev?.mode === 'before' ? 0.35 : samePrev?.mode === 'inside' ? 0.2 : 0.27
      if (ratioY < beforeCutoff) {
        return makeBetween(hovered, 'before', hoveredId) ?? makeInside(hovered)
      }
      return makeInside(hovered)
    }

    // Leaf or collapsed folder: generous 50% middle band for `inside` with ±8% sticky hysteresis.
    let mode: 'before' | 'inside' | 'after'
    if (samePrev?.mode === 'inside') {
      mode = ratioY < 0.17 ? 'before' : ratioY > 0.83 ? 'after' : 'inside'
    } else if (samePrev?.mode === 'before') {
      mode = ratioY < 0.33 ? 'before' : ratioY > 0.83 ? 'after' : 'inside'
    } else if (samePrev?.mode === 'after') {
      mode = ratioY > 0.67 ? 'after' : ratioY < 0.17 ? 'before' : 'inside'
    } else {
      mode = ratioY < 0.25 ? 'before' : ratioY > 0.75 ? 'after' : 'inside'
    }

    if (mode === 'inside') return makeInside(hovered)
    const between = promoteOutdentIfPulledLeft(makeBetween(hovered, mode, hoveredId))
    return between ?? makeInside(hovered)
  }

  // 2. Can nest here, but cannot insert beside hovered at hovered's parent (e.g. subfolder hovered
  //    over its shared root folder — dropping directly onto root moves it back to root level of share).
  if (canNest && !canInsertAtHoveredParent) {
    return makeInside(hovered)
  }

  // 3. Cannot nest here (e.g. already a direct child of hovered, or dragging a shared root folder),
  //    but inserting before/after at hovered's parent level IS allowed.
  if (canInsertAtHoveredParent) {
    const split = samePrev?.mode === 'before' ? 0.58 : samePrev?.mode === 'after' ? 0.42 : 0.5
    if (hasVisibleKids && ratioY >= split) {
      // Dragging a direct child onto the lower half of its expanded parent puts it first among children.
      const firstChild = hoveredKids[0]
      if (dragged.parentId === hoveredId && firstChild && firstChild.id !== draggedId) {
        return makeBetween(firstChild, 'before', hoveredId)
      }
      return promoteOutdentIfPulledLeft(makeBetween(hovered, 'after', hoveredId))
    }
    const side: 'before' | 'after' = ratioY < split ? 'before' : 'after'
    return promoteOutdentIfPulledLeft(makeBetween(hovered, side, hoveredId))
  }

  // 4. Fallback: dragging across a subtree we can't reparent into (e.g. a shared root dragged over
  //    another root folder's subfolders) — project smoothly onto the matching sibling ancestor.
  const ancestor = siblingAncestorOf(folders, hoveredId, dragged.parentId)
  if (!ancestor || ancestor.id === draggedId) return null
  if (ancestor.id === hoveredId) {
    const split = samePrev?.mode === 'before' ? 0.58 : samePrev?.mode === 'after' ? 0.42 : 0.5
    return makeBetween(ancestor, ratioY < split ? 'before' : 'after', hoveredId)
  }
  return makeBetween(ancestor, 'after', hoveredId)
}
