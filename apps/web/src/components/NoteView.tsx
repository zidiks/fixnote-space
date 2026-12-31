import {
  type Folder as FolderType,
  folderTree,
  formatSkillMarkdown,
  type Note,
  parseSkill,
  ReadOnlyError,
  stripMangledFrontmatter,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@fixnote/ui'
import { useQueryClient } from '@tanstack/react-query'
import {
  Check,
  ChevronRight,
  Clock,
  ExternalLink,
  Folder,
  FolderInput,
  FolderPlus,
  Inbox,
  Link2,
  Loader2,
  MessageSquare,
  Mic,
  Paperclip,
  Pin,
  PinOff,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useUi } from '../app/store'
import { useAccount } from '../lib/account/account'
import { track } from '../lib/analytics'
import { useLlm } from '../lib/assistant/llm'
import { suggestForNewNote } from '../lib/assistant/tidy'
import { useCommentAlerts } from '../lib/comments/store'
import { useDb, useRepo } from '../lib/db'
import { registerDropSink } from '../lib/drop'
import { platform } from '../lib/platform'
import { syncLinkedProjectsForFolder } from '../lib/project-skills-sync'
import {
  keys,
  useDeleteWithUndo,
  useFolderMap,
  useFolderMutations,
  useFolders,
  useInvalidateNotes,
  useMoveNote,
  useNote,
  useSavedNote,
  useSetPinned,
} from '../lib/queries'
import { isResizing } from '../lib/resize'
import { useScrollFadeTop } from '../lib/scroll'
import { writeSkillMeta } from '../lib/shared/projector'
import { useShortcutLabel } from '../lib/shortcuts'
import { formatRelative, formatRelativeCompact } from '../lib/time'
import { registerVoiceSink, toggleVoice, useVoice } from '../lib/voice/voice'
import { ConflictBanner } from './ConflictBanner'
import { DailyBar } from './DailyBar'
import { combo } from './editor/combo'
import {
  type EditorHandoff,
  NoteEditor,
  type NoteEditorHandle,
  type SaveState,
} from './editor/NoteEditor'
import { LiveBar, PendingLiveBar, useSharedLive } from './LiveBar'
import { NewFolderDialog } from './NewFolderDialog'
import { NoteHistoryPanel } from './NoteHistoryPanel'
import { ShareDialog } from './ShareDialog'
import { FolderProjectDialog, SkillHeader } from './SkillDialogs'

/** Finds the root shared folder containing `folderId` (itself or an ancestor), or null. */
function sharedRootOf(
  byId: ReadonlyMap<string, FolderType>,
  folderId: string | null,
): FolderType | null {
  if (!folderId) return null
  const seen = new Set<string>()
  for (let at = byId.get(folderId); at && !seen.has(at.id); at = byId.get(at.parentId ?? '')) {
    seen.add(at.id)
    if (at.shared) return at
  }
  return null
}

/** True when `folderId` equals `rootId` or is a descendant of `rootId`. */
function isInsideFolder(
  byId: ReadonlyMap<string, FolderType>,
  folderId: string | null,
  rootId: string,
): boolean {
  if (!folderId) return false
  const seen = new Set<string>()
  for (let at = byId.get(folderId); at && !seen.has(at.id); at = byId.get(at.parentId ?? '')) {
    seen.add(at.id)
    if (at.id === rootId) return true
  }
  return false
}

export function NoteView({ id }: { id: string }) {
  const { t, i18n } = useTranslation()
  const voiceKeys = useShortcutLabel('voice')
  const repo = useRepo()
  const { driver, tidy, audit } = useDb()
  const qc = useQueryClient()
  const invalidate = useInvalidateNotes()
  const savedNote = useSavedNote()
  const navigate = useUi((s) => s.navigate)
  const note = useNote(id, { fresh: true })
  // Cache-first rendering: show cached note data on frame 0 while `fresh: true` verifies SQLite
  // in the background; on a ~2ms cold miss, hold the previous mounted note briefly so NoteEditor
  // never unmounts and flashes blank before swapping in-place.
  const lastNoteRef = useRef<Note | null>(null)
  if (note.data !== undefined) {
    lastNoteRef.current = note.data
  }
  const displayedNote = note.data !== undefined ? note.data : lastNoteRef.current
  const displayedId = displayedNote?.id ?? id
  // The notes layout can auto-preview a note without the user navigating to it.
  const selected = useUi((s) => s.route.kind === 'note' && s.route.id === id)
  const lastOpenedId = useRef<string | null>(null)
  const loaded = Boolean(note.data && note.data.id === id)
  useEffect(() => {
    if (!selected) {
      lastOpenedId.current = null
      return
    }
    if (!loaded || lastOpenedId.current === id) return
    lastOpenedId.current = id
    track('note_opened')
  }, [selected, loaded, id])
  const folders = useFolders().data ?? []
  const folderMap = useFolderMap()
  const move = useMoveNote()
  const { create: createFolder } = useFolderMutations()
  const [moveOpen, setMoveOpen] = useState(false)
  const [newFolder, setNewFolder] = useState(false)
  const [connectProject, setConnectProject] = useState(false)
  const deleteWithUndo = useDeleteWithUndo()
  const setPinned = useSetPinned()
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [commentCount, setCommentCount] = useState(0)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [privacyRevision, setPrivacyRevision] = useState(0)
  const [findPortal, setFindPortal] = useState<HTMLDivElement | null>(null)
  const [scrollContainer, setScrollContainer] = useState<HTMLDivElement | null>(null)
  const bodyWrapRef = useRef<HTMLDivElement>(null)
  const titleWrapRef = useRef<HTMLSpanElement>(null)
  const bodyAnimRef = useRef<Animation | null>(null)
  const titleAnimRef = useRef<Animation | null>(null)
  useScrollFadeTop(scrollContainer, displayedId)
  const editor = useRef<NoteEditorHandle>(null)
  const handoffRef = useRef<EditorHandoff | null>(null)
  // Tracks which note ID had a solo editor mounted so solo → shared promotion on the SAME note
  // keeps the editor alive until Yjs connects, without leaking across note switches.
  const soloEditorNoteId = useRef<string | null>(null)
  const voice = useVoice((s) => s.status)
  const aiRequest = useUi((s) => s.aiRequest)
  const [sharing, setSharing] = useState(false)
  // Deleting a shared note waits for the server (leaving or unsharing it first).
  const [deleting, setDeleting] = useState(false)
  // Reset per-note transient UI when switching notes inside this persistent NoteView.
  const prevDisplayedId = useRef(displayedId)
  useEffect(() => {
    if (prevDisplayedId.current === displayedId) return
    prevDisplayedId.current = displayedId
    setSaveState('idle')
    setCommentCount(0)
    setHistoryOpen(false)
    setSharing(false)
    setMoveOpen(false)
    setNewFolder(false)
    setConnectProject(false)
    setPrivacyRevision(0)
  }, [displayedId])

  // Replay the GPU-composited Apple spring glide when switching notes on the warmed editor
  // (zero React unmount, cancels cleanly on rapid clicking, honors reduced motion & resize).
  const prevAnimatedId = useRef<string | null>(null)
  useLayoutEffect(() => {
    const prev = prevAnimatedId.current
    prevAnimatedId.current = displayedId
    if (!prev || prev === displayedId || isResizing()) return
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
      return
    const bodyEl = bodyWrapRef.current
    if (bodyEl && typeof bodyEl.animate === 'function') {
      bodyAnimRef.current?.cancel()
      bodyAnimRef.current = bodyEl.animate(
        [
          { opacity: 0.72, transform: 'translate3d(0, 4px, 0)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
        ],
        { duration: 175, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      )
    }
    const titleEl = titleWrapRef.current
    if (titleEl && typeof titleEl.animate === 'function') {
      titleAnimRef.current?.cancel()
      titleAnimRef.current = titleEl.animate([{ opacity: 0.45 }, { opacity: 1 }], {
        duration: 135,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      })
    }
  }, [displayedId])
  // A shared note is always edited live with the people it is shared with.
  const shared = useSharedLive(
    displayedNote?.sharedId ?? null,
    () => {
      toast(t('people.lost'))
      navigate({ kind: 'home' })
    },
    Boolean(displayedNote?.skill),
  )
  // Links live on the server: not in a build without one, and never in local-only mode.
  const accountPhase = useAccount((s) => s.phase)
  const hasServer = accountPhase !== 'disabled'
  const localOnly = useLlm((s) => s.localOnly)
  const canShare = hasServer && !localOnly
  const sharedId = displayedNote?.sharedId ?? null
  const unreadComments = useCommentAlerts((s) => (sharedId ? s.bySharedId[sharedId] : undefined))

  // While this note is open, dictation goes into it.
  useEffect(() => registerVoiceSink('note', (d) => editor.current?.insertText(d.text)), [])
  // Anything dropped onto the window goes into this note.
  useEffect(
    () =>
      registerDropSink({ insert: (markdown, at) => editor.current?.insertDropped(markdown, at) }),
    [],
  )

  // "Tidy up" asked for from elsewhere (a toast after dictation).
  useEffect(() => {
    if (aiRequest?.noteId !== id || note.data?.id !== id) return
    useUi.getState().requestAi(null)
    // Let the editor mount or finish swapping first when the note has just been opened.
    const timer = setTimeout(() => editor.current?.openAi('note', aiRequest.action), 50)
    return () => clearTimeout(timer)
  }, [aiRequest, id, note.data?.id])

  if (!displayedNote) {
    if (note.isPending) return null
    return <p className="p-10 text-center text-sm text-muted-foreground">{t('note.notFound')}</p>
  }
  const n = displayedNote
  const folder = n.folderId ? folderMap.get(n.folderId) : undefined
  if (!n.sharedId) soloEditorNoteId.current = n.id
  const keepSoloWhileConnecting = soloEditorNoteId.current === n.id
  // Non-owner editors/admins of a shared folder can reorganize notes inside that shared folder,
  // but cannot move a shared folder's note out of it (the server keeps it in the folder).
  const lockedSharedRoot =
    n.sharedId && folder?.access && folder.access !== 'owner'
      ? sharedRootOf(folderMap, n.folderId)
      : null

  // Shared notes: leaving or unsharing is handled there too.
  const onDelete = async () => {
    setDeleting(true)
    try {
      await deleteWithUndo(n.id)
    } finally {
      setDeleting(false)
    }
  }
  const pinned = n.pinnedAt !== null

  return (
    <div ref={setFindPortal} className="relative flex h-full min-h-0 flex-col overflow-hidden">
      <div className="mx-auto w-full max-w-3xl shrink-0 px-6 pt-2 sm:px-10">
        <header className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 py-1 text-[13px] text-muted-foreground">
          {/* The path shrinks (the title truncates) before the actions wrap to a new line. */}
          <div className="flex min-w-0 flex-1 basis-40 items-center gap-2">
            <button
              type="button"
              className="flex h-7 max-w-[40%] shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 pointer-coarse:h-9 hover:bg-accent hover:text-foreground"
              onClick={() =>
                navigate(
                  folder ? { kind: 'folder', id: folder.id } : { kind: 'home', filter: 'inbox' },
                )
              }
            >
              {folder ? (
                <Folder className="size-3.5 shrink-0" />
              ) : (
                <Inbox className="size-3.5 shrink-0" />
              )}
              <span className="truncate">{folder?.name ?? t('common.noFolder')}</span>
            </button>
            <ChevronRight className="size-3.5 shrink-0 opacity-50" />
            <span ref={titleWrapRef} className="min-w-0 truncate text-foreground">
              {n.title || t('common.untitled')}
            </span>
          </div>

          {/* Status and actions: one group, which wraps below the path in a narrow window. */}
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => {
                    setHistoryOpen((open) => {
                      const next = !open
                      if (next) editor.current?.closeComments()
                      return next
                    })
                  }}
                  aria-label={t('note.historyTitle')}
                  aria-pressed={historyOpen}
                  className={cn(
                    'inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground/90 tabular-nums select-none transition-colors hover:bg-accent hover:text-foreground pointer-coarse:h-9',
                    historyOpen && 'bg-accent text-foreground',
                  )}
                  aria-live="polite"
                >
                  {saveState === 'saving' ? (
                    <Loader2 className="size-3.5 animate-spin opacity-75" />
                  ) : (
                    <Clock className="size-3.5 opacity-70" />
                  )}
                  <span>
                    {saveState === 'saving'
                      ? t('note.saving')
                      : formatRelativeCompact(n.updatedAt, i18n.resolvedLanguage)}
                  </span>
                </button>
              </TooltipTrigger>
              <TooltipContent>
                {saveState === 'saving'
                  ? t('note.saving')
                  : `${t('note.edited', { time: formatRelative(n.updatedAt, i18n.resolvedLanguage) })} · ${t('note.historyHint')}`}
              </TooltipContent>
            </Tooltip>

            {/* Link notes get a direct Open in browser action in the top bar. */}
            {n.url ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => void platform.openExternal(n.url as string)}
                    aria-label={t('links.openInBrowser')}
                  >
                    <ExternalLink />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t('links.openInBrowser')}</TooltipContent>
              </Tooltip>
            ) : null}

            {/* View only: nothing that would change the note. */}
            {n.readOnly ? null : (
              <>
                {!n.url ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => editor.current?.attachFiles()}
                        aria-label={t('menu.insertFile')}
                      >
                        <Paperclip />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t('menu.insertFile')}</TooltipContent>
                  </Tooltip>
                ) : null}

                {!n.url && !n.skill ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => void toggleVoice('note')}
                        aria-label={t('voice.dictate')}
                        aria-pressed={voice === 'recording'}
                        className={cn(voice === 'recording' && 'text-destructive')}
                      >
                        <Mic />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {voiceKeys ? t('voice.dictateHint', { keys: voiceKeys }) : t('voice.dictate')}
                    </TooltipContent>
                  </Tooltip>
                ) : null}

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => editor.current?.openAi('note')}
                      aria-label={t('ai.title')}
                    >
                      <Sparkles />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('ai.title')}</TooltipContent>
                </Tooltip>
              </>
            )}

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => editor.current?.openFind(false)}
                  aria-label={t('find.label')}
                >
                  <Search />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('find.hint', { keys: combo('F') })}</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="relative"
                  onClick={() => editor.current?.toggleComments()}
                  aria-label={t('comments.title')}
                >
                  <MessageSquare />
                  {unreadComments ? (
                    <span
                      className={cn(
                        'absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-0.5 text-[9px] font-semibold leading-none tabular-nums',
                        unreadComments.mentions > 0
                          ? 'bg-brand text-brand-foreground'
                          : 'bg-foreground text-background',
                      )}
                    >
                      {unreadComments.total > 99 ? '99+' : unreadComments.total}
                    </span>
                  ) : commentCount > 0 ? (
                    <span className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-muted px-0.5 text-[9px] font-semibold leading-none text-muted-foreground tabular-nums">
                      {commentCount > 99 ? '99+' : commentCount}
                    </span>
                  ) : null}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('comments.title')}</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => setPinned.mutate({ id: n.id, pinned: !pinned })}
                  aria-label={pinned ? t('pin.unpin') : t('pin.pin')}
                  aria-pressed={pinned}
                  className={cn(pinned && 'text-brand')}
                >
                  {pinned ? <PinOff /> : <Pin />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{pinned ? t('pin.unpin') : t('pin.pin')}</TooltipContent>
            </Tooltip>

            {n.readOnly ? null : (
              <DropdownMenu open={moveOpen} onOpenChange={setMoveOpen}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-xs" aria-label={t('note.moveTo')}>
                        <FolderInput />
                      </Button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent>{t('note.moveTo')}</TooltipContent>
                </Tooltip>
                {moveOpen ? (
                  <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
                    <DropdownMenuLabel>{t('note.moveTo')}</DropdownMenuLabel>
                    {lockedSharedRoot ? null : (
                      <>
                        <DropdownMenuItem
                          // After the menu has closed, so the dialog gets focus.
                          onSelect={() => setTimeout(() => setNewFolder(true), 0)}
                        >
                          <FolderPlus />
                          {t('menu.moveToNewFolder')}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onSelect={() => move.mutate({ id: n.id, folderId: null })}
                        >
                          <Inbox />
                          <span className="flex-1">{t('common.noFolder')}</span>
                          <Check className={cn(n.folderId !== null && 'invisible')} />
                        </DropdownMenuItem>
                      </>
                    )}
                    {folderTree(
                      folders.filter(
                        (f) =>
                          f.access !== 'view' &&
                          (!n.skill || f.access !== 'edit') &&
                          (!lockedSharedRoot ||
                            isInsideFolder(folderMap, f.id, lockedSharedRoot.id)),
                      ),
                    ).map(({ folder: f, depth }) => (
                      <DropdownMenuItem
                        key={f.id}
                        onSelect={() => move.mutate({ id: n.id, folderId: f.id })}
                        style={{ paddingInlineStart: `${0.5 + depth}rem` }}
                      >
                        <Folder />
                        <span className="flex-1">{f.name}</span>
                        <Check className={cn(n.folderId !== f.id && 'invisible')} />
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                ) : null}
              </DropdownMenu>
            )}

            {canShare ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => {
                      track('share_opened')
                      setSharing(true)
                    }}
                    aria-label={t('share.button')}
                  >
                    <Link2 />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t('share.button')}</TooltipContent>
              </Tooltip>
            ) : null}

            {n.readOnly ? null : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => void onDelete()}
                    loading={deleting}
                    aria-label={t('note.delete')}
                  >
                    <Trash2 />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t('note.delete')}</TooltipContent>
              </Tooltip>
            )}
          </div>
        </header>
      </div>
      {canShare ? <ShareDialog note={n} open={sharing} onOpenChange={setSharing} /> : null}
      <NewFolderDialog
        open={newFolder}
        onOpenChange={setNewFolder}
        onCreate={async (name) => {
          const folder = await createFolder.mutateAsync({ name })
          move.mutate({ id: n.id, folderId: folder.id })
        }}
      />

      <FolderProjectDialog
        folder={connectProject ? (folder ?? null) : null}
        onClose={() => setConnectProject(false)}
      />

      <div ref={setScrollContainer} className="min-h-0 flex-1 overflow-y-auto">
        <div
          ref={bodyWrapRef}
          className="fx-view-enter mx-auto w-full max-w-3xl px-6 pb-32 sm:px-10"
        >
          {n.type === 'daily' && n.dailyDate ? <DailyBar note={n} /> : null}
          <ConflictBanner note={n} />
          {(() => {
            const parsedSkill = n.skill ? parseSkill(n.content) : null
            const updateSkillContent = async (
              nextContent: string,
              opts?: { replaceBody?: boolean },
            ) => {
              const nextParsed = parseSkill(nextContent)
              const cleanBody = nextParsed ? stripMangledFrontmatter(nextParsed.body) : null
              const prevBody = parsedSkill ? stripMangledFrontmatter(parsedSkill.body) : null
              // Sync editor doc when body changed or explicitly requested (Auto-fix / History restore).
              const liveDoc = shared.live?.session.doc
              if (cleanBody !== null && (opts?.replaceBody || cleanBody !== prevBody)) {
                editor.current?.replaceBody(cleanBody, nextParsed?.meta)
              } else if (liveDoc && nextParsed?.meta) {
                liveDoc.transact(() => {
                  writeSkillMeta(liveDoc, nextParsed.meta)
                }, 'skill')
              }
              let saved: Note
              if (shared.live) {
                await shared.live.persist(nextContent, { taken: true, immediate: true })
                saved = (await repo.getNote(n.id)) ?? { ...n, content: nextContent }
              } else {
                saved = await repo.updateContent(n.id, nextContent, { base: n.content })
              }
              savedNote(n, saved)
              await invalidate()
              if (saved.folderId) void syncLinkedProjectsForFolder(driver, saved.folderId)
            }
            const inSharedFolder = Boolean(folder?.shared || folder?.access)
            const showSharedBar = Boolean(
              shared.live ||
                (canShare &&
                  (accountPhase === 'ready' || accountPhase === 'loading') &&
                  ((n.sharedId && !shared.failed) || inSharedFolder)),
            )
            return (
              <>
                {showSharedBar && n.skill ? (
                  <div className="mt-3 overflow-hidden rounded-xl border border-sidebar-border bg-card/80 divide-y divide-border/60">
                    {shared.live ? (
                      <LiveBar live={shared.live} isSkill embedded />
                    ) : (
                      <PendingLiveBar isSkill readOnly={Boolean(n.readOnly)} embedded />
                    )}
                    <SkillHeader
                      note={n}
                      folderName={folder?.name}
                      embedded
                      onConnectProject={folder ? () => setConnectProject(true) : undefined}
                      onUpdateContent={updateSkillContent}
                    />
                  </div>
                ) : (
                  <>
                    {shared.live ? (
                      <LiveBar live={shared.live} />
                    ) : showSharedBar ? (
                      <PendingLiveBar readOnly={Boolean(n.readOnly)} />
                    ) : null}
                    {n.skill ? (
                      <SkillHeader
                        note={n}
                        folderName={folder?.name}
                        onConnectProject={folder ? () => setConnectProject(true) : undefined}
                        onUpdateContent={updateSkillContent}
                      />
                    ) : null}
                  </>
                )}

                <div className="mt-6">
                  {n.sharedId && !shared.live && !shared.failed && !keepSoloWhileConnecting
                    ? null
                    : (() => {
                        // For all skills (both local and shared Yjs), edit only the clean instruction body
                        // in Tiptap so YAML `---` frontmatter is never mangled into `<hr>` / `<h2>`.
                        const cleanBody = parsedSkill
                          ? stripMangledFrontmatter(parsedSkill.body)
                          : null
                        const editorNote = cleanBody !== null ? { ...n, content: cleanBody } : n
                        // Reuse the mounted Tiptap/ProseMirror editor across solo notes of the same
                        // editability (~16ms switch); remount cleanly for live Yjs rooms, readOnly
                        // changes, or privacy fragment reloads.
                        const editorKey = shared.live
                          ? `live:${n.id}:${privacyRevision}`
                          : `solo:${n.readOnly ? 'ro' : 'rw'}:${privacyRevision}`
                        return (
                          <NoteEditor
                            key={editorKey}
                            ref={editor}
                            note={editorNote}
                            live={shared.live ?? undefined}
                            handoffRef={handoffRef}
                            findPortal={findPortal}
                            scrollContainer={scrollContainer}
                            onStateChange={setSaveState}
                            onCommentCount={setCommentCount}
                            onCommentsOpenChange={(open) => {
                              if (open) setHistoryOpen(false)
                            }}
                            onProtected={() => {
                              if (!shared.live) setPrivacyRevision((revision) => revision + 1)
                              else void invalidate()
                            }}
                            onRepeat={async (task, rule) => {
                              // The days after this one that exist already follow the new rule too.
                              const changed = await repo.applyRecurrence(
                                n.dailyDate as string,
                                task,
                                rule,
                              )
                              for (const c of changed) qc.setQueryData(keys.note(c.id), c)
                              if (changed.length) void invalidate()
                            }}
                            onSave={async (markdown, base, protect, yState) => {
                              // View only: what shows here are the others' edits; sync writes them to the note.
                              if (n.readOnly) return n
                              // Always read the latest stored skill metadata so Active/Draft or meta edits
                              // made from SkillHeader are never overwritten by a pending editor debounce save.
                              const latestNote = parsedSkill ? ((await repo.getNote(n.id)) ?? n) : n
                              const latestMeta = parsedSkill
                                ? (parseSkill(latestNote.content)?.meta ?? parsedSkill.meta)
                                : null
                              const fullMarkdown = latestMeta
                                ? formatSkillMarkdown(
                                    {
                                      ...latestMeta,
                                      scope: latestNote.folderId ? 'folder' : 'global',
                                    },
                                    stripMangledFrontmatter(markdown),
                                  )
                                : markdown
                              const fullBase = parsedSkill ? latestNote.content : base
                              let saved: Note
                              let conflictCopy = false
                              try {
                                if (shared.live) {
                                  // A shared note: its document goes to the others (the Markdown is this device's
                                  // copy), saved with it in one step.
                                  const liveDoc = shared.live.session.doc
                                  if (latestMeta) {
                                    liveDoc.transact(() => {
                                      writeSkillMeta(liveDoc, {
                                        ...latestMeta,
                                        scope: latestNote.folderId ? 'folder' : 'global',
                                      })
                                    }, 'skill')
                                  }
                                  await shared.live.persist(fullMarkdown, {
                                    taken: Boolean(parsedSkill),
                                    ...(latestMeta ? {} : { state: yState }),
                                  })
                                  saved = (await repo.getNote(n.id)) ?? n
                                } else
                                  saved = await repo.updateContent(n.id, fullMarkdown, {
                                    base: fullBase,
                                    ...(protect ? { protect } : {}),
                                    onConflictCopy: () => {
                                      conflictCopy = true
                                    },
                                  })
                              } catch (err) {
                                // Made view only while open (the last save of the editor being closed).
                                if (err instanceof ReadOnlyError && !protect) return n
                                throw err
                              }
                              // A newly created non-empty note inside a shared folder: sync fast so
                              // teammates see it right away and it joins the live room seamlessly.
                              const joiningSharedFolder = Boolean(
                                !saved.sharedId &&
                                  folder?.access &&
                                  folder.access !== 'view' &&
                                  fullMarkdown.trim(),
                              )
                              savedNote(n, saved, { fastSync: joiningSharedFolder })
                              if (conflictCopy) void invalidate()
                              if (parsedSkill && saved.folderId) {
                                void syncLinkedProjectsForFolder(driver, saved.folderId)
                              }
                              return parsedSkill
                                ? {
                                    ...saved,
                                    content: stripMangledFrontmatter(
                                      parseSkill(saved.content)?.body ?? markdown,
                                    ),
                                  }
                                : saved
                            }}
                            onLeave={(markdown) => {
                              // A shared note or skill belongs to its people: never thrown away or tidied from here.
                              if (n.sharedId || n.skill) return
                              // A note left blank is not worth keeping: nothing to remember, nothing to tidy later.
                              if (n.type === 'text' && !markdown.trim()) {
                                void repo.deleteNote(n.id).then(invalidate)
                                return
                              }
                              // A fresh note without a folder: offer a folder and a title for it.
                              const fresh = Date.now() - n.createdAt < 2 * 3600_000
                              if (
                                n.type === 'text' &&
                                fresh &&
                                n.folderId === null &&
                                markdown.trim().length >= 80
                              ) {
                                void suggestForNewNote(n, {
                                  tidy,
                                  audit,
                                  refresh: async () => {
                                    await Promise.all([
                                      invalidate(),
                                      qc.invalidateQueries({ queryKey: ['tidy'] }),
                                    ])
                                  },
                                  review: () => useUi.getState().navigate({ kind: 'tidy' }),
                                })
                              }
                            }}
                          />
                        )
                      })()}
                </div>
              </>
            )
          })()}
        </div>
      </div>
      {historyOpen ? (
        <NoteHistoryPanel
          note={n}
          onClose={() => setHistoryOpen(false)}
          onRestore={async (restoredContent) => {
            if (n.readOnly) return
            const nextParsed = parseSkill(restoredContent)
            const bodyToDisplay = nextParsed
              ? stripMangledFrontmatter(nextParsed.body)
              : restoredContent
            editor.current?.replaceBody(bodyToDisplay, nextParsed?.meta)
            let saved: Note
            if (shared.live) {
              await shared.live.persist(restoredContent, {
                taken: true,
                immediate: true,
                historySource: 'restore',
              })
              saved = (await repo.getNote(n.id)) ?? { ...n, content: restoredContent }
            } else {
              saved = await repo.updateContent(n.id, restoredContent, {
                base: n.content,
                historySource: 'restore',
              })
            }
            savedNote(n, saved, { fastSync: true })
            await invalidate()
            if (nextParsed && saved.folderId) {
              void syncLinkedProjectsForFolder(driver, saved.folderId)
            }
          }}
        />
      ) : null}
    </div>
  )
}
