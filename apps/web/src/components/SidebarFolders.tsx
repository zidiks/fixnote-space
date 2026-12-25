import { type Folder, subtreeCounts } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  ConfirmDialog,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@fixnote/ui'
import { FolderPlus, LogOut, MoreHorizontal, Pencil, Plug, Trash2, Users } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useUi } from '../app/store'
import { requestSync, sharedContext, useAccount } from '../lib/account/account'
import { useFolderCommentCounts } from '../lib/comments/store'
import { useRepo } from '../lib/db'
import { useDeleteKeyHandler } from '../lib/delete-key'
import { errorMessage } from '../lib/errors'
import {
  computeReorderedSiblingIds,
  isFolderDrag,
  lastVisibleDescendantId,
  siblingAncestorOf,
  startFolderDrag,
} from '../lib/folder-drag'
import { useListRoute } from '../lib/layout'
import { draggedNoteIds, isNoteDrag, moveNotes } from '../lib/note-drag'
import { useFolderMutations, useFolders, useInvalidateNotes } from '../lib/queries'
import { endSelection } from '../lib/selection'
import { FolderShareDialog } from './FolderShareDialog'
import { ChevronRight, FolderIcon, NewFolder, SharedFolder } from './SidebarIcons'
import { FolderProjectDialog } from './SkillDialogs'
import { VirtualList } from './VirtualList'

/** Holding dragged notes over a folded folder this long unfolds it. */
const UNFOLD_MS = 700
const FOLDER_ROW_PX = 38

/** Whether the folder can be deleted (or left) from here. */
const deletable = (f: Folder) => !(f.access === 'view' && !f.shared)
/** Only the owner can rename the root shared folder; editors/admins can rename subfolders inside it. */
const renameable = (f: Folder) => f.access !== 'view' && !(f.shared && f.shared !== 'owner')

type FolderRow =
  | { key: string; kind: 'folder'; folder: Folder; depth: number }
  | { key: string; kind: 'input'; parentId: string | null; depth: number }

const EMPTY_FOLDERS: Folder[] = []
const folderKey = (id: string) => `folder:${id}`
const inputKey = (parentId: string | null) => `input:${parentId ?? 'root'}`

function NameInput({
  initial = '',
  depth,
  onDone,
}: {
  initial?: string
  depth: number
  onDone: (name: string | null) => void
}) {
  const { t } = useTranslation()
  const [value, setValue] = useState(initial)
  const settled = useRef(false)
  const finish = (name: string | null) => {
    if (settled.current) return
    settled.current = true
    onDone(name?.trim() ? name.trim() : null)
  }
  return (
    <div
      className="flex items-center gap-2.5 pr-2"
      style={{ height: FOLDER_ROW_PX, paddingLeft: 10 + depth * 14 }}
    >
      <FolderIcon className="size-4 shrink-0 opacity-70" />
      <input
        // biome-ignore lint/a11y/noAutofocus: the input appears in response to an explicit action
        autoFocus
        value={value}
        placeholder={t('sidebar.folderName')}
        aria-label={t('sidebar.folderName')}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish(value)
          if (e.key === 'Escape') finish(null)
        }}
        onBlur={() => finish(value)}
        className="h-7 min-w-0 flex-1 rounded-md border border-ring/50 bg-background px-2 text-[13px] outline-none"
      />
    </div>
  )
}

export function SidebarFolders() {
  const { t } = useTranslation()
  const folders = useFolders().data ?? EMPTY_FOLDERS
  const { create, rename, reorder, remove } = useFolderMutations()
  // The folder listed: on screen, or (notes layout) beside the open note.
  const list = useListRoute()
  const navigate = useUi((s) => s.navigate)
  const [creatingIn, setCreatingIn] = useState<string | null | undefined>(undefined)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ id: string; kind: 'context' | 'dropdown' } | null>(null)
  // A menu item that opens a name field: the field appears only once the menu has closed and
  // let go of focus, or the menu pulls focus back to its trigger and the field closes at once.
  const pendingEdit = useRef<(() => void) | null>(null)
  const startEdit = (fn: () => void) => () => {
    pendingEdit.current = fn
  }
  const keepFocus = (e: Event) => {
    const edit = pendingEdit.current
    if (!edit) return
    pendingEdit.current = null
    e.preventDefault()
    edit()
  }
  // Folded folders stay folded after a restart (kept with the other UI settings of this device).
  const collapsedList = useUi((s) => s.collapsedFolders)
  const toggle = useUi((s) => s.toggleFolder)
  const collapsed = useMemo(() => new Set(collapsedList), [collapsedList])
  const [confirm, setConfirm] = useState<Folder | null>(null)
  const [sharing, setSharing] = useState<Folder | null>(null)
  const [connecting, setConnecting] = useState<Folder | null>(null)
  // Sharing needs the account (keys and server).
  const canShare = useAccount((s) => s.phase === 'ready')
  const invalidate = useInvalidateNotes()
  // Someone else's folder: deleting it means leaving it.
  const leaving = Boolean(confirm?.shared && confirm.shared !== 'owner')
  const repo = useRepo()

  // Delete on the folder last clicked here.
  useDeleteKeyHandler('folder', (id) => {
    const f = folders.find((x) => x.id === id)
    if (f && deletable(f)) setConfirm(f)
  })

  // Notes dragged from a list: the folder under them lights up; a folded one unfolds after a
  // moment, as in Finder. Folders dragged within the sidebar reorder siblings personally per account.
  const [dropOn, setDropOn] = useState<string | null>(null)
  const [draggingFolderId, setDraggingFolderId] = useState<string | null>(null)
  const [folderDrop, setFolderDrop] = useState<{
    targetId: string
    side: 'before' | 'after'
  } | null>(null)
  const draggingFolderRef = useRef<{ id: string; parentId: string | null } | null>(null)
  const unfold = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null)
  const stopUnfold = () => {
    if (unfold.current) clearTimeout(unfold.current.timer)
    unfold.current = null
  }
  useEffect(() => {
    const end = () => {
      setDropOn(null)
      setDraggingFolderId(null)
      setFolderDrop(null)
      draggingFolderRef.current = null
      if (unfold.current) clearTimeout(unfold.current.timer)
      unfold.current = null
    }
    document.addEventListener('dragend', end)
    document.addEventListener('drop', end)
    return () => {
      document.removeEventListener('dragend', end)
      document.removeEventListener('drop', end)
    }
  }, [])

  // A folder counts the notes of its subfolders too, as its list shows them.
  const totals = useMemo(() => subtreeCounts(folders), [folders])
  const commentCounts = useFolderCommentCounts(folders)
  const children = useMemo(() => {
    const map = new Map<string | null, Folder[]>()
    for (const f of folders) {
      const list = map.get(f.parentId) ?? []
      list.push(f)
      map.set(f.parentId, list)
    }
    return map
  }, [folders])

  // Visual row where the folder-reorder insertion line renders: for `after` on an expanded folder,
  // place it beneath the last visible descendant so the indicator matches the resulting position.
  const folderDropIndicator = useMemo(() => {
    if (!folderDrop) return null
    if (folderDrop.side === 'before') {
      return { rowId: folderDrop.targetId, edge: 'top' as const }
    }
    return {
      rowId: lastVisibleDescendantId(children, collapsed, folderDrop.targetId),
      edge: 'bottom' as const,
    }
  }, [children, collapsed, folderDrop])

  const rowDragProps = (f: Folder, kids: number, open: boolean) => ({
    draggable: renaming !== f.id,
    onDragStart: (e: React.DragEvent) => {
      if (renaming !== null || (e.target instanceof Element && e.target.closest('input'))) {
        e.preventDefault()
        return
      }
      e.stopPropagation()
      startFolderDrag(e.dataTransfer, f.id)
      draggingFolderRef.current = { id: f.id, parentId: f.parentId }
      setDraggingFolderId(f.id)
      setFolderDrop(null)
    },
    onDragEnd: () => {
      draggingFolderRef.current = null
      setDraggingFolderId(null)
      setFolderDrop(null)
    },
    onDragOver: (e: React.DragEvent) => {
      if (isNoteDrag(e.dataTransfer)) {
        if (f.access === 'view') return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setDropOn(f.id)
        if (kids && !open && unfold.current?.id !== f.id) {
          stopUnfold()
          unfold.current = { id: f.id, timer: setTimeout(() => toggle(f.id), UNFOLD_MS) }
        }
        return
      }
      const dragged = draggingFolderRef.current
      if (!dragged || !isFolderDrag(e.dataTransfer)) return
      const sibling = siblingAncestorOf(folders, f.id, dragged.parentId)
      if (!sibling || sibling.id === dragged.id) {
        setFolderDrop(null)
        return
      }
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      let side: 'before' | 'after' = 'after'
      if (sibling.id === f.id) {
        const rect = e.currentTarget.getBoundingClientRect()
        side = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      }
      setFolderDrop((prev) =>
        prev?.targetId === sibling.id && prev.side === side ? prev : { targetId: sibling.id, side },
      )
    },
    onDragLeave: (e: React.DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
      setDropOn((id) => (id === f.id ? null : id))
      if (unfold.current?.id === f.id) stopUnfold()
    },
    onDrop: (e: React.DragEvent) => {
      if (isNoteDrag(e.dataTransfer)) {
        if (f.access === 'view') return
        e.preventDefault()
        setDropOn(null)
        stopUnfold()
        void dropNotes(draggedNoteIds(e.dataTransfer), f)
        return
      }
      const dragged = draggingFolderRef.current
      if (!dragged || !isFolderDrag(e.dataTransfer)) return
      e.preventDefault()
      e.stopPropagation()
      const sibling = siblingAncestorOf(folders, f.id, dragged.parentId)
      const drop =
        folderDrop ??
        (sibling && sibling.id !== dragged.id
          ? {
              targetId: sibling.id,
              side:
                sibling.id === f.id &&
                e.clientY <
                  e.currentTarget.getBoundingClientRect().top +
                    e.currentTarget.getBoundingClientRect().height / 2
                  ? ('before' as const)
                  : ('after' as const),
            }
          : null)
      draggingFolderRef.current = null
      setDraggingFolderId(null)
      setFolderDrop(null)
      if (!drop) return
      const siblingIds = (children.get(dragged.parentId) ?? EMPTY_FOLDERS).map((x) => x.id)
      const nextIds = computeReorderedSiblingIds(siblingIds, dragged.id, drop.targetId, drop.side)
      if (nextIds) reorder.mutate(nextIds)
    },
  })

  const dropNotes = async (ids: string[], folder: Folder) => {
    const { moved, error } = await moveNotes(repo, ids, folder.id, folders)
    if (error) toast.error(errorMessage(error))
    if (!moved.length) return
    await invalidate()
    endSelection()
    // Undo goes through the repo directly: the toast outlives anything on screen.
    toast(
      moved.length === 1
        ? t('drop.moved', { folder: folder.name })
        : t('drop.movedMany', { folder: folder.name, count: moved.length }),
      {
        action: {
          label: t('common.undo'),
          onClick: () =>
            void (async () => {
              for (const m of moved) await repo.moveNote(m.id, m.from)
              await invalidate()
            })(),
        },
      },
    )
  }

  const rows = useMemo(() => {
    const visible: FolderRow[] = []
    const append = (parentId: string | null, depth: number) => {
      for (const folder of children.get(parentId) ?? EMPTY_FOLDERS) {
        visible.push({ key: folderKey(folder.id), kind: 'folder', folder, depth })
        if (!collapsed.has(folder.id)) append(folder.id, depth + 1)
        if (creatingIn === folder.id)
          visible.push({
            key: inputKey(folder.id),
            kind: 'input',
            parentId: folder.id,
            depth: depth + 1,
          })
      }
    }
    append(null, 0)
    if (creatingIn === null)
      visible.push({ key: inputKey(null), kind: 'input', parentId: null, depth: 0 })
    return visible
  }, [children, collapsed, creatingIn])

  const renderRow = (row: FolderRow) => {
    const { depth } = row
    if (row.kind === 'input') {
      const { parentId } = row
      return (
        <NameInput
          depth={depth}
          onDone={(name) => {
            setCreatingIn(undefined)
            if (name) {
              if (parentId && collapsed.has(parentId)) toggle(parentId)
              create.mutate(parentId ? { name, parentId } : { name })
            }
          }}
        />
      )
    }
    const f = row.folder
    const kids = children.get(f.id)?.length ?? 0
    const open = !collapsed.has(f.id)
    const active = list?.kind === 'folder' && list.id === f.id
    const unread = commentCounts.get(f.id)
    const dropEdge = folderDropIndicator?.rowId === f.id ? folderDropIndicator.edge : null
    return renaming === f.id ? (
      <NameInput
        initial={f.name}
        depth={depth}
        onDone={(name) => {
          setRenaming(null)
          if (name && name !== f.name) rename.mutate({ id: f.id, name })
        }}
      />
    ) : (
      <ContextMenu onOpenChange={(open) => open && setMenu({ id: f.id, kind: 'context' })}>
        <ContextMenuTrigger asChild>
          <div
            data-folder-id={f.id}
            {...rowDragProps(f, kids, open)}
            className={cn(
              'group relative flex items-center rounded-sm pr-1 text-[13px] leading-5 text-sidebar-foreground transition-[background-color,transform,opacity] duration-75 ease-out hover:bg-sidebar-accent/70 active:scale-[0.992] data-[state=open]:bg-sidebar-accent motion-reduce:transition-none motion-reduce:active:scale-100',
              active && 'bg-sidebar-accent font-medium text-foreground',
              dropOn === f.id && 'bg-brand/10 text-foreground ring-2 ring-brand/40 ring-inset',
              draggingFolderId === f.id && 'opacity-45',
            )}
            // Same left edge as Inbox and tags; subfolders step in. The expand arrow
            // sits on the right, so a folder without subfolders has no gap before it.
            style={{ height: FOLDER_ROW_PX, paddingLeft: 10 + depth * 14 }}
          >
            {dropEdge ? (
              <div
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute right-2 z-20 h-0.5 rounded-full bg-brand',
                  dropEdge === 'top' ? 'top-0' : 'bottom-0',
                )}
                style={{ left: 10 + depth * 14 }}
              />
            ) : null}
            <button
              type="button"
              onClick={() => navigate({ kind: 'folder', id: f.id })}
              onDoubleClick={() => renameable(f) && setRenaming(f.id)}
              className="flex min-w-0 flex-1 items-center gap-2.5 py-1 text-left pointer-coarse:py-2"
            >
              <FolderIcon
                className={cn('size-4 shrink-0 opacity-70', active && 'text-muted-foreground')}
              />
              <span className="truncate">{f.name}</span>
              {f.shared ? (
                <span
                  className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground"
                  role="img"
                  aria-label={t('people.sharedFolder')}
                >
                  <SharedFolder className="size-4 shrink-0" />
                </span>
              ) : null}
              {unread && unread.total > 0 ? (
                <span
                  className="inline-block size-[5px] shrink-0 rounded-full bg-[#f14d4c]"
                  title={t('comments.unreadBadge', { count: unread.total })}
                >
                  <span className="sr-only">
                    {t('comments.unreadBadge', { count: unread.total })}
                  </span>
                </span>
              ) : null}
            </button>
            <span className="pl-1 pr-1.5 text-xs font-medium text-muted-foreground tabular-nums group-hover:hidden pointer-coarse:hidden">
              {totals.get(f.id) || ''}
            </span>
            {kids ? (
              <button
                type="button"
                aria-label={f.name}
                aria-expanded={open}
                onClick={() => toggle(f.id)}
                className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground pointer-coarse:size-8"
              >
                <ChevronRight
                  className={cn('size-3.5 transition-transform', open && 'rotate-90')}
                />
              </button>
            ) : null}
            <DropdownMenu onOpenChange={(open) => open && setMenu({ id: f.id, kind: 'dropdown' })}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="hidden size-6 group-hover:inline-flex data-[state=open]:inline-flex pointer-coarse:inline-flex pointer-coarse:size-8"
                  aria-label={t('sidebar.folderActions')}
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              {menu?.id === f.id && menu.kind === 'dropdown' ? (
                <DropdownMenuContent align="start" onCloseAutoFocus={keepFocus}>
                  {f.access === 'view' ? null : (
                    <>
                      <DropdownMenuItem onSelect={startEdit(() => setCreatingIn(f.id))}>
                        <FolderPlus />
                        {t('sidebar.newSubfolder')}
                      </DropdownMenuItem>
                      {renameable(f) ? (
                        <DropdownMenuItem onSelect={startEdit(() => setRenaming(f.id))}>
                          <Pencil />
                          {t('common.rename')}
                        </DropdownMenuItem>
                      ) : null}
                    </>
                  )}
                  {/* A subfolder of a shared folder goes with it, not on its own. */}
                  {canShare && (f.shared || !f.access) ? (
                    <DropdownMenuItem onSelect={() => setSharing(f)}>
                      <Users />
                      {t('people.shareFolder')}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem onSelect={() => setConnecting(f)}>
                    <Plug />
                    {t('skills.connectProject')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {f.access === 'view' && !f.shared ? null : (
                    <DropdownMenuItem destructive onSelect={() => setConfirm(f)}>
                      {f.shared && f.shared !== 'owner' ? <LogOut /> : <Trash2 />}
                      {f.shared && f.shared !== 'owner'
                        ? t('people.leaveFolder')
                        : t('common.delete')}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              ) : null}
            </DropdownMenu>
          </div>
        </ContextMenuTrigger>
        {menu?.id === f.id && menu.kind === 'context' ? (
          <ContextMenuContent onCloseAutoFocus={keepFocus}>
            {f.access === 'view' ? null : (
              <>
                <ContextMenuItem onSelect={startEdit(() => setCreatingIn(f.id))}>
                  <FolderPlus />
                  {t('sidebar.newSubfolder')}
                </ContextMenuItem>
                {renameable(f) ? (
                  <ContextMenuItem onSelect={startEdit(() => setRenaming(f.id))}>
                    <Pencil />
                    {t('common.rename')}
                  </ContextMenuItem>
                ) : null}
              </>
            )}
            {/* A subfolder of a shared folder goes with it, not on its own. */}
            {canShare && (f.shared || !f.access) ? (
              <ContextMenuItem onSelect={() => setSharing(f)}>
                <Users />
                {t('people.shareFolder')}
              </ContextMenuItem>
            ) : null}
            <ContextMenuItem onSelect={() => setConnecting(f)}>
              <Plug />
              {t('skills.connectProject')}
            </ContextMenuItem>
            <ContextMenuSeparator />
            {f.access === 'view' && !f.shared ? null : (
              <ContextMenuItem destructive onSelect={() => setConfirm(f)}>
                {f.shared && f.shared !== 'owner' ? <LogOut /> : <Trash2 />}
                {f.shared && f.shared !== 'owner' ? t('people.leaveFolder') : t('common.delete')}
              </ContextMenuItem>
            )}
          </ContextMenuContent>
        ) : null}
      </ContextMenu>
    )
  }

  return (
    <div className="mt-5">
      <div className="group flex h-8 items-center justify-between pr-1 pl-2.5">
        <span className="text-[11px] font-medium leading-4 text-muted-foreground uppercase">
          {t('sidebar.folders')}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          className="size-6 pointer-coarse:size-8"
          aria-label={t('sidebar.newFolder')}
          onClick={() => setCreatingIn(null)}
        >
          <NewFolder className="size-3.5" />
        </Button>
      </div>
      {rows.length ? (
        <VirtualList
          items={rows}
          itemKey={(row) => row.key}
          estimate={() => FOLDER_ROW_PX}
          fixedSize
          render={renderRow}
          keepKey={
            creatingIn !== undefined ? inputKey(creatingIn) : renaming ? folderKey(renaming) : null
          }
        />
      ) : null}
      {!folders.length && creatingIn !== null ? (
        <p className="px-2.5 text-xs leading-relaxed text-muted-foreground/80">
          {t('sidebar.noFolders')}
        </p>
      ) : null}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={
          leaving
            ? t('people.leaveFolderTitle', { name: confirm?.name ?? '' })
            : t('sidebar.deleteFolderTitle', { name: confirm?.name ?? '' })
        }
        description={
          leaving
            ? t('people.leaveFolderBody')
            : confirm?.shared === 'owner'
              ? `${t('sidebar.deleteFolderBody')} ${t('people.deleteSharedFolder')}`
              : t('sidebar.deleteFolderBody')
        }
        confirmLabel={leaving ? t('people.leaveFolder') : t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        focusConfirm
        onConfirm={async () => {
          const folder = confirm
          if (!folder) return
          setConfirm(null)
          if (list?.kind === 'folder')
            navigate({ kind: 'home', filter: 'inbox' }, { replace: true })
          const ctx = folder.shared ? sharedContext() : null
          const shared = ctx ? await ctx.shared.folder(folder.id) : null
          if (!ctx || !shared) {
            remove.mutate(folder.id)
            return
          }
          // A shared folder: its owner stops sharing it first (the others lose it, the owner's
          // notes go to Inbox as usual); anyone else leaves, and their copy goes away.
          try {
            if (shared.owner) {
              await ctx.shared.unshareFolder(shared.sharedId)
              remove.mutate(folder.id)
            } else {
              await ctx.shared.leaveFolder(shared.sharedId)
              toast(t('people.leftFolder'))
            }
            await invalidate()
            requestSync()
          } catch (err) {
            toast.error(t('people.failed', { error: errorMessage(err) }))
          }
        }}
      />
      <FolderShareDialog folder={sharing} onOpenChange={(open) => !open && setSharing(null)} />
      <FolderProjectDialog folder={connecting} onClose={() => setConnecting(null)} />
    </div>
  )
}
