import type { NoteSummary } from '@fixnote/core'
import { attachmentIdFromUrl, folderTree, linkHost } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  cn,
} from '@fixnote/ui'
import {
  Blocks,
  CalendarDays,
  Check,
  CheckSquare,
  Download,
  ExternalLink,
  FileText,
  Folder,
  FolderInput,
  Inbox,
  Link2,
  MessageSquare,
  Pin,
  PinOff,
  SquareArrowOutUpRight,
  Trash2,
  Users,
} from 'lucide-react'
import { memo, useEffect, useState } from 'react'
import { useUi } from '../app/store'
import { useLlm } from '../lib/assistant/llm'
import { acquireAttachmentUrl, releaseAttachmentUrl } from '../lib/attachments'
import { useCommentAlerts } from '../lib/comments/store'
import { useDb } from '../lib/db'
import { platform } from '../lib/platform'
import {
  useDeleteWithUndo,
  useFolderMap,
  useFolders,
  useMoveNote,
  useSetPinned,
} from '../lib/queries'
import { useNotePress } from '../lib/selection'
import { formatCardDate } from '../lib/time'
import { CheckSquareIcon, FolderIcon } from './SidebarIcons'
import { exportSkillMarkdown } from './SkillDialogs'
import { SLIDING_INDICATOR } from './SlidingIndicator'

const LOCAL_IMG_SRC = /^(data:image\/|blob:)/i

/** Site favicon for a saved link, respecting localOnly and falling back to Link2 on error. */
function LinkFavicon({ url, className = 'size-3.5' }: { url: string; className?: string }) {
  const localOnly = useLlm((s) => s.localOnly)
  const [failed, setFailed] = useState(false)
  const host = linkHost(url)
  if (localOnly || !host || failed) {
    return <Link2 className={cn(className, 'shrink-0 text-muted-foreground')} />
  }
  return (
    <img
      src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=32`}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => setFailed(true)}
      className={cn(className, 'shrink-0 rounded-[3px] object-contain')}
    />
  )
}

/** Distinct leading icon by item kind: Skill icon, Link favicon, Daily calendar, or Document. */
function NoteItemIcon({ note, className = 'size-3.5' }: { note: NoteSummary; className?: string }) {
  if (note.skill) return <Blocks className={cn(className, 'shrink-0 text-brand')} />
  if (note.url) return <LinkFavicon url={note.url} className={className} />
  if (note.type === 'daily') return <CalendarDays className={cn(className, 'shrink-0')} />
  return <FileText className={cn(className, 'shrink-0')} />
}

/** The note's first image: attachments resolve to a ref-counted object URL; remote URLs respect localOnly. */
function useCoverUrl(src: string): string | null {
  const { attachments } = useDb()
  const localOnly = useLlm((s) => s.localOnly)
  const id = attachmentIdFromUrl(src)
  const [resolved, setResolved] = useState<string | null>(null)

  useEffect(() => {
    if (!id) {
      setResolved(null)
      return
    }
    let alive = true
    void acquireAttachmentUrl(attachments, id).then((file) => {
      if (!alive) return
      setResolved(file?.mime.startsWith('image/') ? file.url : null)
    })
    return () => {
      alive = false
      releaseAttachmentUrl(id)
    }
  }, [attachments, id])

  if (id) return resolved
  if (localOnly && !LOCAL_IMG_SRC.test(src)) return null
  return src || null
}

function Cover({ src }: { src: string }) {
  const resolved = useCoverUrl(src)
  if (!resolved) return null
  return (
    <img
      src={resolved}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      className="-mx-2.5 -mt-2.5 mb-3 h-28 w-[calc(100%+1.25rem)] max-w-none rounded-lg object-cover"
      onError={(e) => {
        e.currentTarget.style.display = 'none'
      }}
    />
  )
}

function Thumb({ src, small = false }: { src: string; small?: boolean }) {
  const resolved = useCoverUrl(src)
  if (!resolved) return null
  return (
    <img
      src={resolved}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      className={cn(
        'shrink-0 rounded-lg border object-cover',
        small ? 'mt-0.5 size-9 self-start rounded-md' : 'size-16 self-center',
      )}
      onError={(e) => {
        e.currentTarget.style.display = 'none'
      }}
    />
  )
}

/** Lazy menu body: only subscribes to folders & mutations when right-click menu is open. */
function NoteMenuBody({ note }: { note: NoteSummary }) {
  const { t } = useTranslation()
  const { repo } = useDb()
  const navigate = useUi((s) => s.navigate)
  const folders = useFolders().data ?? []
  const move = useMoveNote()
  const deleteWithUndo = useDeleteWithUndo()
  const setPinned = useSetPinned()
  const pinned = note.pinnedAt !== null
  const open = () => navigate({ kind: 'note', id: note.id })

  return (
    <ContextMenuContent>
      <ContextMenuItem onSelect={open}>
        <SquareArrowOutUpRight />
        {t('menu.open')}
      </ContextMenuItem>
      {note.url ? (
        <ContextMenuItem onSelect={() => void platform.openExternal(note.url as string)}>
          <ExternalLink />
          {t('links.openInBrowser')}
        </ContextMenuItem>
      ) : null}
      {note.skill ? (
        <ContextMenuItem
          onSelect={() => {
            void repo.getNote(note.id).then((full) => {
              if (full) void exportSkillMarkdown(full)
            })
          }}
        >
          <Download />
          {t('skills.export')}
        </ContextMenuItem>
      ) : null}
      <ContextMenuItem onSelect={() => setPinned.mutate({ id: note.id, pinned: !pinned })}>
        {pinned ? <PinOff /> : <Pin />}
        {pinned ? t('pin.unpin') : t('pin.pin')}
      </ContextMenuItem>
      {/* View only: no moving or deleting it from here. */}
      {note.readOnly ? null : (
        <>
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <FolderInput />
              {t('menu.moveTo')}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuItem onSelect={() => move.mutate({ id: note.id, folderId: null })}>
                <Inbox />
                <span className="flex-1">{t('common.noFolder')}</span>
                <Check className={cn(note.folderId !== null && 'invisible')} />
              </ContextMenuItem>
              {folderTree(folders.filter((f) => f.access !== 'view')).map(
                ({ folder: f, depth }) => (
                  <ContextMenuItem
                    key={f.id}
                    onSelect={() => move.mutate({ id: note.id, folderId: f.id })}
                    style={{ paddingInlineStart: `${0.5 + depth}rem` }}
                  >
                    <Folder />
                    <span className="flex-1">{f.name}</span>
                    <Check className={cn(note.folderId !== f.id && 'invisible')} />
                  </ContextMenuItem>
                ),
              )}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSeparator />
          <ContextMenuItem destructive onSelect={() => void deleteWithUndo(note.id)}>
            <Trash2 />
            {t('note.delete')}
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  )
}

/** Right-click menu of a note in a list, the same for every view. */
function NoteMenu({ note, children }: { note: NoteSummary; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <ContextMenu onOpenChange={setOpen}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      {open ? <NoteMenuBody note={note} /> : null}
    </ContextMenu>
  )
}

interface ItemProps {
  note: NoteSummary
  /** The folder being listed: a note in one of its subfolders says which. */
  inFolder?: string | undefined
  /** The time shown: when the note was created (sorted by creation) or last edited. */
  date?: 'edited' | 'created'
}

/** Unread comment/mention pill for a shared note; subscribes selectively to avoid re-renders. */
function CommentBadge({ sharedId }: { sharedId: string | null }) {
  const { t } = useTranslation()
  const unread = useCommentAlerts((s) => (sharedId ? s.bySharedId[sharedId] : undefined))
  if (!unread) return null
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums',
        unread.mentions > 0 ? 'bg-brand text-brand-foreground' : 'bg-muted text-muted-foreground',
      )}
      title={t('comments.unreadBadge', { count: unread.total })}
    >
      <MessageSquare className="size-2.5" />
      {unread.total > 99 ? '99+' : unread.total}
    </span>
  )
}

/** Small marks after the date: pinned, shared, unread comments, the subfolder. */
function useMarks(
  note: NoteSummary,
  inFolder: string | undefined,
  opts?: { quietIcons?: boolean; hideShared?: boolean; hidePin?: boolean; hideComments?: boolean },
) {
  const { t } = useTranslation()
  const folderMap = useFolderMap()
  const subfolder =
    inFolder && note.folderId && note.folderId !== inFolder
      ? folderMap.get(note.folderId)?.name
      : undefined
  const quiet = opts?.quietIcons
  return (
    <>
      {note.pinnedAt !== null && !opts?.hidePin ? (
        <Pin className="size-3.5 shrink-0 text-brand" aria-label={t('pin.pinned')} />
      ) : null}
      {note.sharedId && !opts?.hideShared ? (
        <Users className="size-3.5 shrink-0 text-brand" aria-label={t('people.badge')} />
      ) : null}
      {!opts?.hideComments ? <CommentBadge sharedId={note.sharedId} /> : null}
      {note.skill ? (
        <>
          <span className="inline-flex shrink-0 items-center rounded bg-brand/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-brand">
            v{note.skill.version}
          </span>
          {note.skill.status === 'draft' ? (
            <span className="inline-flex shrink-0 items-center rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground">
              {t('skills.statusDraft')}
            </span>
          ) : null}
        </>
      ) : null}
      {note.url ? (
        <span className="flex min-w-0 items-center gap-1" title={note.url}>
          <span className="truncate">{linkHost(note.url)}</span>
        </span>
      ) : null}
      {subfolder ? (
        <span className="flex min-w-0 items-center gap-1">
          {quiet ? (
            <FolderIcon className="size-3.5 shrink-0" />
          ) : (
            <Folder className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{subfolder}</span>
        </span>
      ) : null}
    </>
  )
}

function Tasks({ tasks, quiet }: { tasks: NoteSummary['tasks']; quiet?: boolean }) {
  return tasks ? (
    <span className="flex shrink-0 items-center gap-1 tabular-nums">
      {quiet ? <CheckSquareIcon className="size-3.5" /> : <CheckSquare className="size-3.5" />}
      {tasks.done}/{tasks.total}
    </span>
  ) : null
}

const itemClass =
  'outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset data-[state=open]:bg-accent/60 data-[selected]:bg-brand/10 [-webkit-touch-callout:none]'

/** While picking notes: an empty circle, or a checked one. */
function SelectMark({ selected, className }: { selected: boolean; className?: string }) {
  const { t } = useTranslation()
  return (
    <span
      role="img"
      aria-label={selected ? t('select.selected') : t('select.notSelected')}
      className={cn(
        'flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
        selected
          ? 'border-brand bg-brand text-brand-foreground'
          : 'border-muted-foreground/50 bg-card',
        className,
      )}
    >
      {selected ? <Check className="size-3.5" strokeWidth={3} /> : null}
    </span>
  )
}

/** Cards view: a card with the first image, the title and a long excerpt. */
function NoteCardView({ note, inFolder, date = 'edited' }: ItemProps) {
  const { t, i18n } = useTranslation()
  const marks = useMarks(note, inFolder)
  const press = useNotePress(note)

  return (
    <NoteMenu note={note}>
      <button
        type="button"
        {...press.props}
        className="group relative flex h-full min-h-32 w-full flex-col rounded-lg border bg-card p-5 text-left shadow-xs transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-apple)] outline-none [-webkit-touch-callout:none] after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-float after:opacity-0 after:transition-opacity after:duration-150 after:ease-[var(--ease-apple)] hover:border-foreground/15 hover:after:opacity-100 active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-ring/40 data-[selected]:border-brand data-[selected]:ring-2 data-[selected]:ring-brand/40 data-[state=open]:ring-2 data-[state=open]:ring-ring/40 motion-reduce:transition-none motion-reduce:active:scale-100"
      >
        {press.selecting ? (
          <SelectMark selected={press.selected} className="absolute top-3 right-3 z-10" />
        ) : null}
        {note.cover ? <Cover src={note.cover} /> : null}
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <NoteItemIcon note={note} className="size-3.5" />
          <span>
            {formatCardDate(
              date === 'created' ? note.createdAt : note.updatedAt,
              i18n.resolvedLanguage,
            )}
          </span>
          {marks}
          {note.tasks ? (
            <span className="ml-auto">
              <Tasks tasks={note.tasks} />
            </span>
          ) : null}
        </div>
        <p
          className={cn(
            'mt-2 line-clamp-2 font-medium leading-[22px] [overflow-wrap:anywhere]',
            !note.title && 'text-muted-foreground',
          )}
        >
          {note.title || t('common.untitled')}
        </p>
        {note.excerpt ? (
          <p className="mt-1.5 line-clamp-7 text-[13px] leading-[22px] text-muted-foreground [overflow-wrap:anywhere]">
            {note.excerpt}
          </p>
        ) : null}
      </button>
    </NoteMenu>
  )
}

/** List view: a row with the title, two lines of the text, the date and a thumbnail. */
function NoteRowView({ note, inFolder, date = 'edited' }: ItemProps) {
  const { t, i18n } = useTranslation()
  const marks = useMarks(note, inFolder)
  const press = useNotePress(note)

  return (
    <NoteMenu note={note}>
      <button
        type="button"
        {...press.props}
        className={cn(
          'flex w-full gap-4 px-4 py-3 text-left transition-[background-color,transform] duration-75 ease-out hover:bg-accent active:scale-[0.996] motion-reduce:transition-none motion-reduce:active:scale-100',
          itemClass,
        )}
      >
        {press.selecting ? <SelectMark selected={press.selected} className="self-center" /> : null}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            {note.skill || note.url ? <NoteItemIcon note={note} className="size-3.5" /> : null}
            <span
              className={cn(
                'block min-w-0 flex-1 truncate font-medium leading-[22px]',
                !note.title && 'text-muted-foreground',
              )}
            >
              {note.title || t('common.untitled')}
            </span>
          </span>
          {note.excerpt ? (
            <span className="mt-0.5 line-clamp-2 text-[13px] leading-[22px] text-muted-foreground [overflow-wrap:anywhere]">
              {note.excerpt}
            </span>
          ) : null}
          <span className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            {note.type === 'daily' ? <CalendarDays className="size-3.5 shrink-0" /> : null}
            <span className="shrink-0">
              {formatCardDate(
                date === 'created' ? note.createdAt : note.updatedAt,
                i18n.resolvedLanguage,
              )}
            </span>
            {marks}
            <Tasks tasks={note.tasks} />
          </span>
        </span>
        {note.cover ? <Thumb src={note.cover} /> : null}
      </button>
    </NoteMenu>
  )
}

/** Compact view: one line per note, for long lists. */
function NoteLineView({ note, inFolder, date = 'edited' }: ItemProps) {
  const { t, i18n } = useTranslation()
  const marks = useMarks(note, inFolder)
  const press = useNotePress(note)

  return (
    <NoteMenu note={note}>
      <button
        type="button"
        {...press.props}
        className={cn(
          'flex h-10 w-full items-center gap-2.5 px-3 text-left text-sm transition-[background-color,transform] duration-75 ease-out hover:bg-accent active:scale-[0.996] motion-reduce:transition-none motion-reduce:active:scale-100',
          itemClass,
        )}
      >
        {press.selecting ? (
          <SelectMark selected={press.selected} />
        ) : (
          <NoteItemIcon note={note} className="size-4 text-muted-foreground" />
        )}
        <span className={cn('shrink truncate font-medium', !note.title && 'text-muted-foreground')}>
          {note.title || t('common.untitled')}
        </span>
        {note.excerpt ? (
          <span className="hidden min-w-0 flex-1 truncate text-muted-foreground sm:block">
            {note.excerpt}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          {marks}
          <Tasks tasks={note.tasks} />
          <span className="w-20 text-right tabular-nums">
            {formatCardDate(
              date === 'created' ? note.createdAt : note.updatedAt,
              i18n.resolvedLanguage,
            )}
          </span>
        </span>
      </button>
    </NoteMenu>
  )
}

/**
 * The notes layout's middle column: a compact card with the title, one line of the text (or the
 * search match), secondary marks when present, and a small thumbnail. `active`: the note open beside it.
 */
function NoteSnippetView({
  note,
  inFolder,
  active = false,
  excerpt,
  onOpen,
}: ItemProps & { active?: boolean; excerpt?: React.ReactNode; onOpen?: () => void }) {
  const { t } = useTranslation()
  const folderMap = useFolderMap()
  const unreadComments = useCommentAlerts((s) =>
    note.sharedId ? s.bySharedId[note.sharedId] : undefined,
  )
  const marks = useMarks(note, inFolder, {
    quietIcons: true,
    hideShared: true,
    hidePin: true,
    hideComments: true,
  })
  const press = useNotePress(note, onOpen)
  const text = excerpt ?? note.excerpt
  const hasSubfolder = Boolean(
    inFolder && note.folderId && note.folderId !== inFolder && folderMap.has(note.folderId),
  )
  const hasMeta = Boolean(
    note.type === 'daily' || note.skill || note.url || hasSubfolder || note.tasks,
  )

  return (
    <NoteMenu note={note}>
      <button
        type="button"
        {...press.props}
        aria-current={active ? 'page' : undefined}
        data-active={active ? 'true' : undefined}
        className={cn(
          'relative flex w-full gap-3 rounded-lg px-4 pt-3 pb-3.5 text-left transition-[background-color,transform] duration-75 ease-[var(--ease-apple)] hover:bg-accent/70 active:scale-[0.988] data-[selected]:bg-brand/10 motion-reduce:transition-none motion-reduce:active:scale-100',
          SLIDING_INDICATOR
            ? 'aria-[current=page]:hover:bg-transparent'
            : 'aria-[current=page]:bg-accent',
          itemClass,
        )}
      >
        {press.selecting ? <SelectMark selected={press.selected} className="mt-0.5" /> : null}
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="flex flex-col gap-0.5">
            <span className="flex items-center gap-3">
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                {note.skill || note.url ? <NoteItemIcon note={note} className="size-3.5" /> : null}
                <span
                  className={cn(
                    'block min-w-0 flex-1 truncate text-sm font-medium leading-5',
                    !note.title && 'text-muted-foreground',
                  )}
                >
                  {note.title || t('common.untitled')}
                </span>
              </span>
              {unreadComments && unreadComments.total > 0 ? (
                <span
                  className="inline-block size-[5px] shrink-0 rounded-full bg-[#f14d4c]"
                  title={t('comments.unreadBadge', { count: unreadComments.total })}
                >
                  <span className="sr-only">
                    {t('comments.unreadBadge', { count: unreadComments.total })}
                  </span>
                </span>
              ) : null}
            </span>
            {text ? (
              <span className="line-clamp-1 text-[13px] leading-[18px] text-muted-foreground [overflow-wrap:anywhere]">
                {text}
              </span>
            ) : null}
          </span>
          {hasMeta ? (
            <span className="flex items-center gap-1.5 text-xs font-medium leading-4 text-muted-foreground">
              {note.type === 'daily' ? <CalendarDays className="size-3.5 shrink-0" /> : null}
              {marks}
              <Tasks tasks={note.tasks} quiet />
            </span>
          ) : null}
        </span>
        {note.cover ? <Thumb src={note.cover} small /> : null}
      </button>
    </NoteMenu>
  )
}

// Card hooks use refs for pointer gestures, which can make the compiler skip these functions.
// Explicit boundaries keep a selection change from rendering every other loaded note.
export const NoteCard = memo(NoteCardView)
export const NoteRow = memo(NoteRowView)
export const NoteLine = memo(NoteLineView)
export const NoteSnippet = memo(NoteSnippetView)
