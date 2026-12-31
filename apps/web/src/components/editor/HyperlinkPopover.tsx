import {
  cleanUrl,
  findLinkNote,
  linkHost,
  linkMarkdown,
  type SavedLink,
  standaloneUrl,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, cn, Tooltip, TooltipContent, TooltipTrigger } from '@fixnote/ui'
import type { Editor } from '@tiptap/core'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { useUi } from '../../app/store'
import { useDb } from '../../lib/db'
import { errorMessage } from '../../lib/errors'
import { enrichLinkNoteInBackground, linkFetcher } from '../../lib/links'
import {
  useInvalidateNotes,
  useLinkFolderMutations,
  usePersonalLinkFolders,
} from '../../lib/queries'
import { BookmarkFavicon } from '../LinksView'
import {
  CheckIcon,
  CopyIcon,
  FolderIcon,
  Link2 as Link2Icon,
  PlusIcon,
  SquarePen,
  UnlinkIcon,
} from '../SidebarIcons'
import { getEditorDom, getEditorView } from './editor-view'

interface HoveredLink {
  kind: 'mark' | 'mention'
  href: string
  text: string
  from: number
  to: number
  rect: { left: number; top: number; bottom: number; width: number }
}

function displayUrl(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')
}

function coerceUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const direct = standaloneUrl(trimmed)
  if (direct) return direct
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed)) {
    return standaloneUrl(`https://${trimmed}`)
  }
  return null
}

/** Finds the exact ProseMirror `[from, to]` range of the `link` mark covering `pos`. */
function findLinkMarkRange(
  editor: Editor,
  pos: number,
  href: string,
): { from: number; to: number; text: string } | null {
  const { doc } = editor.state
  const safePos = Math.max(0, Math.min(pos, doc.content.size))
  const $pos = doc.resolve(safePos)
  const parent = $pos.parent
  const parentStart = $pos.start()

  let offset = 0
  let matchStart: number | null = null
  let matchEnd: number | null = null
  const localOffset = $pos.parentOffset

  for (let i = 0; i < parent.childCount; i++) {
    const child = parent.child(i)
    const start = offset
    const end = offset + child.nodeSize
    const hasLink = child.marks.some((m) => m.type.name === 'link' && m.attrs.href === href)
    if (hasLink) {
      if (matchStart === null) matchStart = start
      matchEnd = end
    } else if (matchStart !== null && matchEnd !== null) {
      if (localOffset >= matchStart && localOffset <= matchEnd) break
      matchStart = null
      matchEnd = null
    }
    offset = end
  }

  if (matchStart === null || matchEnd === null) return null
  const from = parentStart + matchStart
  const to = parentStart + matchEnd
  return { from, to, text: doc.textBetween(from, to, '') }
}

/**
 * Floating hover card for inline hyperlinks (`<a>`) and link mentions inside `NoteEditor`,
 * matching Figma `Links · 05 — Save from Notes` (`1470:161577`).
 * Intentionally omits the external-open arrow button (clicking the link text opens it).
 */
export function HyperlinkPopover({ editor, readOnly }: { editor: Editor; readOnly: boolean }) {
  const { t } = useTranslation()
  const { driver, repo, links } = useDb()
  const navigate = useUi((s) => s.navigate)
  const reading = useUi((s) => s.fontMode === 'reading')
  const linkFolders = usePersonalLinkFolders().data ?? []
  const { create: createLinkFolder } = useLinkFolderMutations()
  const invalidate = useInvalidateNotes()

  const [hovered, setHovered] = useState<HoveredLink | null>(null)
  const [mode, setMode] = useState<'card' | 'picker' | 'edit'>('card')
  const [previewTitle, setPreviewTitle] = useState<string | null>(null)
  const [savedLink, setSavedLink] = useState<SavedLink | null | undefined>(undefined)
  const [copied, setCopied] = useState(false)

  // Destination picker state (personal Link Folders)
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [saving, setSaving] = useState(false)

  // Edit link state
  const [editText, setEditText] = useState('')
  const [editHref, setEditHref] = useState('')

  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const cardRef = useRef<HTMLDivElement>(null)
  const modeRef = useRef(mode)
  modeRef.current = mode

  const cancelClose = useCallback(() => {
    clearTimeout(closeTimerRef.current)
  }, [])

  const scheduleClose = useCallback(() => {
    clearTimeout(closeTimerRef.current)
    // Keep open while user is actively picking a folder or editing the link.
    if (modeRef.current !== 'card') return
    closeTimerRef.current = setTimeout(() => {
      setHovered(null)
    }, 180)
  }, [])

  const closeNow = useCallback(() => {
    clearTimeout(closeTimerRef.current)
    setMode('card')
    setCreatingFolder(false)
    setNewFolderName('')
    setHovered(null)
  }, [])

  // Attach hover listeners to ProseMirror DOM.
  useEffect(() => {
    const dom = getEditorDom(editor)
    if (!dom) return

    const onMouseOver = (e: MouseEvent) => {
      if (modeRef.current !== 'card') return
      const target = e.target instanceof Element ? e.target : null
      if (!target) return
      // Skip link cards widget and app blocks.
      if (target.closest('.fixnote-link-card, .fixnote-app-card')) return

      const view = getEditorView(editor)
      if (!view) return

      const mention = target.closest('.fixnote-link-mention') as HTMLElement | null
      if (mention) {
        const href = mention.getAttribute('href') ?? mention.dataset.href ?? ''
        if (!/^https?:\/\//i.test(href)) return
        cancelClose()
        const pos = view.posAtDOM(mention, 0)
        const node = editor.state.doc.nodeAt(pos) ?? editor.state.doc.nodeAt(Math.max(0, pos - 1))
        const nodePos = editor.state.doc.nodeAt(pos)?.type.name === 'linkMention' ? pos : pos - 1
        if (node?.type.name !== 'linkMention') return
        const r = mention.getBoundingClientRect()
        setHovered({
          kind: 'mention',
          href,
          text: String(node.attrs.label ?? mention.textContent ?? href),
          from: nodePos,
          to: nodePos + node.nodeSize,
          rect: { left: r.left, top: r.top, bottom: r.bottom, width: r.width },
        })
        return
      }

      const anchor = target.closest('a[href]') as HTMLAnchorElement | null
      if (!anchor) return
      const href = anchor.getAttribute('href') ?? ''
      if (!/^https?:\/\//i.test(href)) return
      cancelClose()
      const pos = view.posAtDOM(anchor, 0)
      const range = findLinkMarkRange(editor, pos, href)
      if (!range) return
      const r = anchor.getBoundingClientRect()
      setHovered({
        kind: 'mark',
        href,
        text: range.text || anchor.textContent?.trim() || href,
        from: range.from,
        to: range.to,
        rect: { left: r.left, top: r.top, bottom: r.bottom, width: r.width },
      })
    }

    const onMouseOut = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null
      if (!target?.closest('a[href], .fixnote-link-mention')) return
      const related = e.relatedTarget instanceof Element ? e.relatedTarget : null
      if (related && cardRef.current?.contains(related)) return
      if (related?.closest('a[href], .fixnote-link-mention')) return
      scheduleClose()
    }

    dom.addEventListener('mouseover', onMouseOver)
    dom.addEventListener('mouseout', onMouseOut)
    return () => {
      dom.removeEventListener('mouseover', onMouseOver)
      dom.removeEventListener('mouseout', onMouseOut)
      clearTimeout(closeTimerRef.current)
    }
  }, [editor, cancelClose, scheduleClose])

  // Close on Escape, outside click, outside scroll, or window blur when open.
  useEffect(() => {
    if (!hovered) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeNow()
      }
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (target && cardRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('[data-radix-popper-content-wrapper]')) return
      closeNow()
    }
    const onScroll = (e: Event) => {
      const target = e.target instanceof Node ? e.target : null
      if (target && cardRef.current?.contains(target)) return
      closeNow()
    }
    const onBlur = () => closeNow()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [hovered, closeNow])

  // Look up saved status and cached preview title whenever hovered URL changes.
  const hoveredHref = hovered?.href ?? null
  useEffect(() => {
    if (!hoveredHref) {
      setSavedLink(undefined)
      setPreviewTitle(null)
      setCopied(false)
      return
    }
    let cancelled = false
    setSavedLink(undefined)
    setPreviewTitle(null)
    void findLinkNote(driver, hoveredHref)
      .then((found) => {
        if (!cancelled) setSavedLink(found)
      })
      .catch(() => {
        if (!cancelled) setSavedLink(null)
      })
    void links
      .get(hoveredHref, linkFetcher())
      .then((preview) => {
        if (!cancelled && preview?.title) setPreviewTitle(preview.title)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [hoveredHref, driver, links])

  const savedFolderName = useMemo(() => {
    if (!savedLink) return undefined
    if (!savedLink.linkFolderId) return t('links.personalTab')
    return linkFolders.find((f) => f.id === savedLink.linkFolderId)?.name ?? t('links.personalTab')
  }, [savedLink, linkFolders, t])

  if (!hovered) return null

  const cardWidth = mode === 'picker' ? 300 : 380
  const margin = 12
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const left = Math.max(margin, Math.min(hovered.rect.left, vw - cardWidth - margin))
  const estimatedHeight = mode === 'picker' ? 340 : mode === 'edit' ? 210 : 116
  const showAbove =
    hovered.rect.bottom + estimatedHeight + 12 > vh && hovered.rect.top > estimatedHeight + 12
  const top = showAbove
    ? Math.max(margin, hovered.rect.top - estimatedHeight - 6)
    : Math.min(vh - margin - 60, hovered.rect.bottom + 6)

  const resolvedTitle = previewTitle || hovered.text || linkHost(hovered.href) || hovered.href

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(hovered.href)
      setCopied(true)
      toast(t('links.linkCopied'))
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard blocked.
    }
  }

  const handleUnlink = () => {
    if (readOnly || editor.isDestroyed) return
    if (hovered.kind === 'mention') {
      editor
        .chain()
        .focus()
        .insertContentAt({ from: hovered.from, to: hovered.to }, hovered.text)
        .run()
    } else {
      editor
        .chain()
        .focus()
        .setTextSelection({ from: hovered.from, to: hovered.to })
        .unsetLink()
        .run()
    }
    closeNow()
  }

  const openEdit = () => {
    if (readOnly) return
    setEditText(hovered.text)
    setEditHref(hovered.href)
    setMode('edit')
  }

  const commitEdit = () => {
    const valid = coerceUrl(editHref)
    if (!valid) {
      toast.error(t('links.invalid'))
      return
    }
    if (readOnly || editor.isDestroyed) return
    const nextLabel = editText.trim() || valid
    if (hovered.kind === 'mention') {
      editor
        .chain()
        .focus()
        .command(({ tr }) => {
          tr.setNodeMarkup(hovered.from, undefined, { href: valid, label: nextLabel })
          return true
        })
        .run()
    } else {
      const linkMark = editor.schema.marks.link?.create({ href: valid })
      if (linkMark) {
        editor
          .chain()
          .focus()
          .command(({ tr }) => {
            tr.replaceWith(hovered.from, hovered.to, editor.schema.text(nextLabel, [linkMark]))
            return true
          })
          .run()
      }
    }
    closeNow()
  }

  const openPicker = () => {
    setSelectedFolder(null)
    setCreatingFolder(false)
    setNewFolderName('')
    setMode('picker')
  }

  const commitSaveToLinks = async () => {
    if (saving) return
    setSaving(true)
    try {
      let targetLinkFolderId = selectedFolder
      let folderLabel = targetLinkFolderId
        ? (linkFolders.find((f) => f.id === targetLinkFolderId)?.name ?? t('links.personalTab'))
        : t('links.personalTab')

      if (creatingFolder) {
        const cleanName = newFolderName.trim()
        if (!cleanName) {
          setSaving(false)
          return
        }
        const created = await createLinkFolder.mutateAsync(cleanName)
        targetLinkFolderId = created.id
        folderLabel = created.name
      }

      const cleaned = cleanUrl(hovered.href)
      const md = linkMarkdown(
        {
          url: cleaned,
          title: resolvedTitle,
        },
        { pageText: t('links.pageText') },
      )
      const createdNote = await repo.createNote({ content: md, folderId: null })
      if (targetLinkFolderId) await repo.setNoteLinkFolder(createdNote.id, targetLinkFolderId)
      await invalidate()
      enrichLinkNoteInBackground({
        noteId: createdNote.id,
        url: cleaned,
        repo,
        links,
        invalidate,
        pageTextLabel: t('links.pageText'),
      })
      closeNow()
      toast(t('links.linkSavedTitle'), {
        description: t('links.addedToFolder', { folder: folderLabel }),
        action: {
          label: t('links.viewInLinks'),
          onClick: () =>
            navigate(
              targetLinkFolderId
                ? { kind: 'links', folder: targetLinkFolderId }
                : { kind: 'links' },
            ),
        },
      })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <div
      ref={cardRef}
      role="dialog"
      aria-label={resolvedTitle}
      onMouseEnter={cancelClose}
      onMouseLeave={scheduleClose}
      style={{ position: 'fixed', left, top, width: cardWidth, zIndex: 50 }}
      className={cn(
        'overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-float animate-in fade-in-0 zoom-in-[0.98] duration-150',
        !reading && "font-['Geist_Variable',var(--ui-font)] [font-feature-settings:normal]",
      )}
    >
      {mode === 'card' ? (
        <>
          {/* Top link info & 3 right Figma icons (Copy, Edit/SquarePen, Unlink) */}
          <div className="flex items-center gap-2.5 py-2 pr-1.5 pl-3">
            <BookmarkFavicon url={hovered.href} className="size-4" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium leading-5 text-foreground">
                {resolvedTitle}
              </p>
              <p className="truncate text-xs font-medium leading-4 text-muted-foreground">
                {displayUrl(hovered.href)}
              </p>
            </div>
            <div className="flex shrink-0 items-center">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    aria-label={t('links.copyLink')}
                    className="flex size-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
                  </button>
                </TooltipTrigger>
                <TooltipContent>{t('links.copyLink')}</TooltipContent>
              </Tooltip>
              {!readOnly ? (
                <>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={openEdit}
                        aria-label={t('links.editLink')}
                        className="flex size-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <SquarePen className="size-4" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{t('links.editLink')}</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={handleUnlink}
                        aria-label={t('links.unlink')}
                        className="flex size-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <UnlinkIcon className="size-4" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{t('links.unlink')}</TooltipContent>
                  </Tooltip>
                </>
              ) : null}
            </div>
          </div>

          {/* Save area */}
          <div className="border-t border-border p-1">
            {savedLink ? (
              <div className="flex items-center gap-2.5 py-1.5 pr-1 pl-2">
                <CheckIcon className="size-4 shrink-0 text-success" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium leading-[18px] text-foreground">
                    {t('links.alreadySaved')}
                  </p>
                  <p className="truncate text-xs leading-[18px] text-muted-foreground">
                    {savedFolderName}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    closeNow()
                    navigate(
                      savedLink.linkFolderId
                        ? { kind: 'links', folder: savedLink.linkFolderId }
                        : { kind: 'links' },
                    )
                  }}
                  className="h-8 rounded-sm px-3 text-[13px] font-medium text-foreground"
                >
                  {t('links.viewInLinks')}
                </Button>
              </div>
            ) : (
              <button
                type="button"
                onClick={openPicker}
                className="flex h-[34px] w-full items-center gap-2.5 rounded-sm px-2 text-left text-sm font-medium leading-5 text-foreground transition-colors hover:bg-accent"
              >
                <Link2Icon className="size-4 shrink-0 text-muted-foreground" />
                <span>{t('links.saveToLinks')}</span>
              </button>
            )}
          </div>
        </>
      ) : mode === 'edit' ? (
        <form
          className="flex flex-col gap-3 p-4"
          onSubmit={(e) => {
            e.preventDefault()
            commitEdit()
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="inline-link-text"
              className="text-xs font-medium leading-4 text-muted-foreground"
            >
              {t('links.linkTextLabel')}
            </label>
            <input
              id="inline-link-text"
              // biome-ignore lint/a11y/noAutofocus: explicit edit action
              autoFocus
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              className="h-10 w-full rounded-sm border border-input bg-card px-3 text-sm leading-5 text-foreground outline-none transition-colors focus:border-ring"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="inline-link-url"
              className="text-xs font-medium leading-4 text-muted-foreground"
            >
              {t('links.urlLabel')}
            </label>
            <input
              id="inline-link-url"
              value={editHref}
              onChange={(e) => setEditHref(e.target.value)}
              inputMode="url"
              className="h-10 w-full rounded-sm border border-input bg-card px-3 text-sm leading-5 text-foreground outline-none transition-colors focus:border-ring"
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={() => setMode('card')}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!coerceUrl(editHref)}>
              {t('links.add')}
            </Button>
          </div>
        </form>
      ) : (
        /* Destination picker matching Figma `1470:123807` (personal Link Folders) */
        <div>
          <div className="px-4 pt-3.5 pb-2">
            <p className="text-sm font-semibold leading-5 text-foreground">
              {t('links.saveToLinks')}
            </p>
            <p className="mt-0.5 truncate text-xs leading-5 text-muted-foreground">
              {displayUrl(hovered.href)}
            </p>
          </div>
          <div className="max-h-56 overflow-y-auto p-1">
            <p className="px-2 py-1 text-xs font-medium leading-4 text-muted-foreground">
              {t('links.folderLabel')}
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedFolder(null)
                setCreatingFolder(false)
              }}
              className={cn(
                'flex h-[34px] w-full items-center gap-2.5 rounded-sm px-2 text-left text-sm font-medium leading-5 text-foreground transition-colors hover:bg-accent',
                selectedFolder === null && !creatingFolder && 'bg-accent',
              )}
            >
              <FolderIcon
                className={cn(
                  'size-4 shrink-0',
                  selectedFolder === null && !creatingFolder
                    ? 'text-foreground'
                    : 'text-muted-foreground',
                )}
              />
              <span className="min-w-0 flex-1 truncate">{t('links.personalTab')}</span>
              {selectedFolder === null && !creatingFolder ? (
                <CheckIcon className="size-4 shrink-0 text-foreground" />
              ) : null}
            </button>
            {linkFolders.map((f) => {
              const picked = selectedFolder === f.id && !creatingFolder
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setSelectedFolder(f.id)
                    setCreatingFolder(false)
                  }}
                  className={cn(
                    'flex h-[34px] w-full items-center gap-2.5 rounded-sm px-2 text-left text-sm font-medium leading-5 text-foreground transition-colors hover:bg-accent',
                    picked && 'bg-accent',
                  )}
                >
                  <FolderIcon
                    className={cn(
                      'size-4 shrink-0',
                      picked ? 'text-foreground' : 'text-muted-foreground',
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  {picked ? <CheckIcon className="size-4 shrink-0 text-foreground" /> : null}
                </button>
              )
            })}
            {creatingFolder ? (
              <div className="p-1">
                <input
                  // biome-ignore lint/a11y/noAutofocus: explicit new folder action
                  autoFocus
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void commitSaveToLinks()
                    }
                    if (e.key === 'Escape') {
                      e.stopPropagation()
                      setCreatingFolder(false)
                    }
                  }}
                  placeholder={t('links.folderNamePlaceholder')}
                  className="h-10 w-full rounded-sm border border-ring bg-card px-3 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setCreatingFolder(true)}
                className="flex h-[34px] w-full items-center gap-2.5 rounded-sm px-2 text-left text-sm font-medium leading-5 text-foreground transition-colors hover:bg-accent"
              >
                <PlusIcon className="size-4 shrink-0 text-muted-foreground" />
                <span>{t('links.newFolderEllipsis')}</span>
              </button>
            )}
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-border p-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setMode('card')}
              disabled={saving}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              size="sm"
              loading={saving}
              disabled={creatingFolder && !newFolderName.trim()}
              onClick={() => void commitSaveToLinks()}
            >
              {creatingFolder ? t('links.createAndSave') : t('links.saveLink')}
            </Button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  )
}

export interface SelectionLinkTarget {
  from: number
  to: number
  href: string
  rect: { left: number; top: number; bottom: number }
}

/**
 * Floating popover to attach or edit a hyperlink on the currently selected text in `NoteEditor`,
 * triggered from the selection BubbleMenu (`FormatBar`), right-click `EditorMenu`, or `Mod+Shift+K`.
 */
export function SelectionLinkPopover({
  editor,
  target,
  onClose,
}: {
  editor: Editor
  target: SelectionLinkTarget | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const reading = useUi((s) => s.fontMode === 'reading')
  const [href, setHref] = useState('')
  const cardRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!target) return
    setHref(target.href)
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
  }, [target])

  useEffect(() => {
    if (!target) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
        editor.commands.focus()
      }
    }
    const onPointerDown = (e: PointerEvent) => {
      if (cardRef.current?.contains(e.target as Node)) return
      onClose()
    }
    const onBlur = () => onClose()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [target, onClose, editor])

  if (!target) return null

  const cardWidth = 320
  const margin = 12
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const left = Math.max(margin, Math.min(target.rect.left, vw - cardWidth - margin))
  const estimatedHeight = 132
  const showAbove =
    target.rect.bottom + estimatedHeight + 12 > vh && target.rect.top > estimatedHeight + 12
  const top = showAbove
    ? Math.max(margin, target.rect.top - estimatedHeight - 8)
    : Math.min(vh - margin - 60, target.rect.bottom + 8)

  const apply = () => {
    const valid = coerceUrl(href)
    if (!valid) {
      toast.error(t('links.invalid'))
      return
    }
    if (!editor.isDestroyed) {
      editor
        .chain()
        .focus()
        .setTextSelection({ from: target.from, to: target.to })
        .setLink({ href: valid })
        .run()
    }
    onClose()
  }

  const remove = () => {
    if (!editor.isDestroyed) {
      editor
        .chain()
        .focus()
        .setTextSelection({ from: target.from, to: target.to })
        .unsetLink()
        .run()
    }
    onClose()
  }

  return createPortal(
    <div
      ref={cardRef}
      role="dialog"
      aria-label={target.href ? t('menu.editLink') : t('menu.link')}
      style={{ position: 'fixed', left, top, width: cardWidth, zIndex: 55 }}
      className={cn(
        'overflow-hidden rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-float animate-in fade-in-0 zoom-in-[0.98] duration-150',
        !reading && "font-['Geist_Variable',var(--ui-font)] [font-feature-settings:normal]",
      )}
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          apply()
        }}
      >
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="selection-link-url"
            className="text-xs font-medium leading-4 text-muted-foreground"
          >
            {t('links.urlLabel')}
          </label>
          <div className="flex h-10 items-center gap-2 rounded-sm border border-input bg-card px-3 transition-colors focus-within:border-ring">
            <Link2Icon className="size-4 shrink-0 text-muted-foreground" />
            <input
              id="selection-link-url"
              ref={inputRef}
              value={href}
              onChange={(e) => setHref(e.target.value)}
              placeholder={t('links.urlPlaceholder')}
              inputMode="url"
              className="min-w-0 flex-1 bg-transparent text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          {target.href ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={remove}
              className="h-8 gap-1.5 rounded-sm px-2.5 text-[13px] font-medium text-muted-foreground hover:text-destructive"
            >
              <UnlinkIcon className="size-4" />
              {t('links.unlink')}
            </Button>
          ) : null}
          <div className="flex-1" />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              onClose()
              editor.commands.focus()
            }}
          >
            {t('common.cancel')}
          </Button>
          <Button type="submit" size="sm" disabled={!coerceUrl(href)}>
            {t('links.applyLink')}
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
