import type { Folder, NotesRepo } from '@fixnote/core'

/**
 * Dragging notes from a list onto a folder in the sidebar. The data is the ids only (in a type of
 * our own, so the editor and `DropLayer` leave it alone); the drop reads each note again.
 */
export const NOTE_DRAG_TYPE = 'application/x-fixnote-notes'

export function startNoteDrag(data: DataTransfer, ids: string[]) {
  data.setData(NOTE_DRAG_TYPE, JSON.stringify(ids))
  data.effectAllowed = 'move'
}

/** While dragging only the types can be read, not the data. */
export const isNoteDrag = (data: DataTransfer | null): boolean =>
  data?.types.includes(NOTE_DRAG_TYPE) ?? false

export function draggedNoteIds(data: DataTransfer): string[] {
  try {
    const value: unknown = JSON.parse(data.getData(NOTE_DRAG_TYPE))
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

export interface Moved {
  id: string
  from: string | null
}

function sharedRootId(folders: readonly Folder[], folderId: string | null): string | null {
  if (!folderId) return null
  const byId = new Map(folders.map((f) => [f.id, f]))
  const seen = new Set<string>()
  for (let at = byId.get(folderId); at && !seen.has(at.id); at = byId.get(at.parentId ?? '')) {
    seen.add(at.id)
    if (at.shared) return at.id
  }
  return null
}

/**
 * Moves the notes into the folder; ones already there, view only, or non-owner notes being dragged
 * out of their shared folder stay. Returns what moved and from where (for Undo). Stops at the first
 * error, after what moved so far.
 */
export async function moveNotes(
  repo: Pick<NotesRepo, 'getNote' | 'moveNote'>,
  ids: string[],
  folderId: string | null,
  folders?: readonly Folder[],
): Promise<{ moved: Moved[]; error?: unknown }> {
  const moved: Moved[] = []
  const targetSharedRoot = folders ? sharedRootId(folders, folderId) : null
  const folderById = folders ? new Map(folders.map((f) => [f.id, f])) : null
  try {
    for (const id of ids) {
      const note = await repo.getNote(id)
      if (!note || note.readOnly || note.folderId === folderId) continue
      // Non-owner editors cannot take a shared folder's note out of that shared folder.
      if (folders && note.sharedId && note.folderId) {
        const srcFolder = folderById?.get(note.folderId)
        if (srcFolder?.access && srcFolder.access !== 'owner') {
          const srcRoot = sharedRootId(folders, note.folderId)
          if (srcRoot && srcRoot !== targetSharedRoot) continue
        }
      }
      await repo.moveNote(id, folderId)
      moved.push({ id, from: note.folderId })
    }
  } catch (error) {
    return { moved, error }
  }
  return { moved }
}
