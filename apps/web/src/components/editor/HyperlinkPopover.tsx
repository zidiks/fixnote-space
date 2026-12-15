import {
  cleanUrl,
  findLinkNote,
  folderTree,
  linkHost,
  linkMarkdown,
  type SavedLink,
  standaloneUrl,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, cn, Tooltip, TooltipContent, TooltipTrigger } from '@fixnote/ui'
import type { Editor } from '@tiptap/core'
import { Check, Copy, Link2, Pencil, Plus, Unlink } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { useUi } from '../../app/store'
import { useDb } from '../../lib/db'
import { errorMessage } from '../../lib/errors'
import { linkFetcher } from '../../lib/links'
import { useFolderMutations, useFolders, useInvalidateNotes } from '../../lib/queries'
import { BookmarkFavicon } from '../LinksView'
import { FolderIcon } from '../SidebarIcons'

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
 * matching Figma `Links · 05 — Save from Notes` (`1470:160906`).
 * Intentionally omits the external-open arrow button (clicking the link text opens it).
 */
export function HyperlinkPopover({ editor, readOnly }: { editor: Editor; readOnly: boolean }) {
  const { t } = useTranslation()
  const { driver, repo, links } = useDb()
  const navigate = useUi((s) => s.navigate)
  const reading = useUi((s) => s.fontMode === 'reading')
  const folders = useFolders().data ?? []
  const { create: createFolder } = useFolderMutations()
  const invalidate = useInvalidateNotes()

  const [hovered, setHovered] = useState<HoveredLink | null>(null)
  const [mode, setMode] = useState<'card' | 'picker' | 'edit'>('card')
  const [previewTitle, setPreviewTitle] = useState<string | null>(null)
  const [savedLink, setSavedLink] = useState<SavedLink | null | undefined>(undefined)
  const [copied, setCopied] = useState(false)

  // Destination picker state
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
    if (editor.isDestroyed) return
    const dom = editor.view.dom

    const onMouseOver = (e: MouseEvent) => {
      if (modeRef.current !== 'card') return
      const target = e.target instanceof Element ? e.target : null
      if (!target) return
      // Skip link cards widget and app blocks.
      if (target.closest('.fixnote-link-card, .fixnote-app-card')) return

      const mention = target.closest('.fixnote-link-mention') as HTMLElement | null
      if (mention) {
        const href = mention.getAttribute('href') ?? mention.dataset.href ?? ''
        if (!/^https?:\/\//i.test(href)) return
        cancelClose()
        const pos = editor.view.posAtDOM(mention, 0)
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
      const pos = editor.view.posAtDOM(anchor, 0)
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

  // Close on Escape or click outside when in picker/edit mode.
  useEffect(() => {
    if (!hovered) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeNow()
    }
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (target && cardRef.current?.contains(target)) return
      closeNow()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onPointerDown)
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

  const writableFolders = useMemo(
    () => folderTree(folders.filter((f) => f.access !== 'view')),
    [folders],
  )
  const savedFolderName = useMemo(() => {
    if (!savedLink) return undefined
    if (!savedLink.folderId) return t('links.personalTab')
    return folders.find((f) => f.id === savedLink.folderId)?.name ?? t('links.personalTab')
  }, [savedLink, folders, t])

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
      let targetFolderId = selectedFolder
      let folderLabel = targetFolderId
        ? (folders.find((f) => f.id === targetFolderId)?.name ?? t('links.personalTab'))
        : t('links.personalTab')

      if (creatingFolder) {
        const cleanName = newFolderName.trim()
        if (!cleanName) {
          setSaving(false)
          return
        }
        const created = await createFolder.mutateAsync({ name: cleanName })
        targetFolderId = created.id
        folderLabel = created.name
      }

      const md = linkMarkdown(
        {
          url: cleanUrl(hovered.href),
          title: resolvedTitle,
        },
        { pageText: t('links.pageText') },
      )
      await repo.createNote({ content: md, folderId: targetFolderId })
      await invalidate()
      closeNow()
      toast(t('links.linkSavedTitle'), {
        description: t('links.addedToFolder', { folder: folderLabel }),
        action: {
          label: t('links.viewInLinks'),
          onClick: () =>
            navigate(
              targetFolderId ? { kind: 'links', folder: targetFolderId } : { kind: 'links' },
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
          {/* Top link info & actions (explicitly without the external-open arrow button) */}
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
                    {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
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
                        <Pencil className="size-4" />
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
                        <Unlink className="size-4" />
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
                <Check className="size-4 shrink-0 text-success" />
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
                      savedLink.folderId
                        ? { kind: 'links', folder: savedLink.folderId }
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
                <Link2 className="size-4 shrink-0 text-muted-foreground" />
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
              className="h-9 w-full rounded-sm border border-input bg-card px-3 text-sm leading-5 outline-none focus:border-ring focus:ring-2 focus:ring-ring/25"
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
              className="h-9 w-full rounded-sm border border-input bg-card px-3 text-sm leading-5 outline-none focus:border-ring focus:ring-2 focus:ring-ring/25"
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
        /* Destination picker matching Figma 1470:124107 */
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
              <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{t('links.personalTab')}</span>
              {selectedFolder === null && !creatingFolder ? (
                <Check className="size-4 shrink-0 text-foreground" />
              ) : null}
            </button>
            {writableFolders.map(({ folder: f, depth }) => {
              const picked = selectedFolder === f.id && !creatingFolder
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setSelectedFolder(f.id)
                    setCreatingFolder(false)
                  }}
                  style={{ paddingLeft: `${8 + depth * 12}px` }}
                  className={cn(
                    'flex h-[34px] w-full items-center gap-2.5 rounded-sm pr-2 text-left text-sm font-medium leading-5 text-foreground transition-colors hover:bg-accent',
                    picked && 'bg-accent',
                  )}
                >
                  <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  {picked ? <Check className="size-4 shrink-0 text-foreground" /> : null}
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
                  className="h-10 w-full rounded-sm border border-ring bg-card px-3 text-sm leading-5 outline-none"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setCreatingFolder(true)}
                className="flex h-[34px] w-full items-center gap-2.5 rounded-sm px-2 text-left text-sm font-medium leading-5 text-foreground transition-colors hover:bg-accent"
              >
                <Plus className="size-4 shrink-0 text-muted-foreground" />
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
