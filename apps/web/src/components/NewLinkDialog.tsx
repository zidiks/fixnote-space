import { folderTree, standaloneUrl } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from '@fixnote/ui'
import { useQueryClient } from '@tanstack/react-query'
import { Clipboard, Link2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useUi } from '../app/store'
import { notifyNotesChanged } from '../lib/assistant/assistant'
import { useDb } from '../lib/db'
import { errorMessage } from '../lib/errors'
import { type LinkSaveDeps, saveLinkWithToast } from '../lib/link-save'
import { usePlatform } from '../lib/platform'
import { useFolders } from '../lib/queries'

/**
 * Quick dialog for saving a link (`New link` button): auto-focused URL input, 1-click clipboard
 * URL suggestion, optional folder override and personal note.
 */
export function NewLinkDialog({
  open,
  defaultFolderId = null,
  onClose,
}: {
  open: boolean
  defaultFolderId?: string | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const { driver, repo, links } = useDb()
  const platform = usePlatform()
  const qc = useQueryClient()
  const navigate = useUi((s) => s.navigate)
  const folders = useFolders().data ?? []
  const [urlValue, setUrlValue] = useState('')
  const [noteValue, setNoteValue] = useState('')
  const [folderId, setFolderId] = useState<string>(defaultFolderId ?? '__auto__')
  const [clipboardUrl, setClipboardUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const deps = useMemo<LinkSaveDeps>(
    () => ({
      db: driver,
      repo,
      previews: links,
      refresh: () => {
        notifyNotesChanged()
        return qc.invalidateQueries()
      },
    }),
    [driver, repo, links, qc],
  )

  useEffect(() => {
    if (!open) return
    setUrlValue('')
    setNoteValue('')
    setFolderId(defaultFolderId ?? '__auto__')
    setClipboardUrl(null)
    requestAnimationFrame(() => inputRef.current?.focus())
    // Offer a 1-click pill if the clipboard already holds a URL. On desktop WebView2 grants
    // clipboard-read silently; on web only peek when already granted so opening the dialog never
    // triggers a browser permission popup.
    let cancelled = false
    const peek = async () => {
      if (!navigator.clipboard?.readText) return
      if (platform.kind !== 'desktop') {
        try {
          const status = await navigator.permissions?.query({
            name: 'clipboard-read' as PermissionName,
          })
          if (status?.state !== 'granted') return
        } catch {
          return
        }
      }
      try {
        const text = await navigator.clipboard.readText()
        if (cancelled) return
        const u = standaloneUrl(text)
        if (u) setClipboardUrl(u)
      } catch {
        // Blocked or empty clipboard.
      }
    }
    void peek()
    return () => {
      cancelled = true
    }
  }, [open, defaultFolderId, platform.kind])

  const writableFolders = folderTree(folders.filter((f) => f.access !== 'view'))

  const submit = async () => {
    const clean = standaloneUrl(urlValue)
    if (!clean) {
      toast.error(t('links.invalid'))
      return
    }
    setBusy(true)
    try {
      const saved = await saveLinkWithToast(deps, {
        url: clean,
        ...(noteValue.trim() ? { selection: noteValue.trim() } : {}),
      })
      if (folderId !== '__auto__' && saved.folderId !== (folderId || null)) {
        await repo.moveNote(saved.noteId, folderId || null)
        await deps.refresh()
      }
      onClose()
      navigate({ kind: 'note', id: saved.noteId })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="max-w-md p-5" data-back-layer>
        <DialogTitle className="flex items-center gap-2 text-base font-semibold">
          <Link2 className="size-4 text-brand" />
          {t('links.newLink')}
        </DialogTitle>
        <DialogDescription className="mt-1 text-sm text-muted-foreground">
          {t('links.newLinkHint')}
        </DialogDescription>
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="space-y-1.5">
            <Input
              ref={inputRef}
              value={urlValue}
              onChange={(e) => setUrlValue(e.target.value)}
              placeholder="https://…"
              aria-label={t('links.add')}
              inputMode="url"
            />
            {clipboardUrl && !urlValue.trim() ? (
              <button
                type="button"
                onClick={() => setUrlValue(clipboardUrl)}
                className="flex w-full items-center gap-1.5 rounded-md border border-dashed bg-muted/40 px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Clipboard className="size-3.5 shrink-0" />
                <span className="truncate">{clipboardUrl}</span>
              </button>
            ) : null}
          </div>
          <Input
            value={noteValue}
            onChange={(e) => setNoteValue(e.target.value)}
            placeholder={t('links.notePlaceholder')}
            aria-label={t('links.notePlaceholder')}
          />
          <select
            value={folderId}
            onChange={(e) => setFolderId(e.target.value)}
            aria-label={t('note.moveTo')}
            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm outline-none focus:border-ring"
          >
            <option value="__auto__">{t('links.autoFolder')}</option>
            <option value="">{t('common.noFolder')}</option>
            {writableFolders.map(({ folder: f, depth }) => (
              <option key={f.id} value={f.id}>
                {'  '.repeat(depth)}
                {f.name}
              </option>
            ))}
          </select>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              {t('window.close')}
            </Button>
            <Button type="submit" loading={busy} disabled={!urlValue.trim()}>
              {t('links.add')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Instant paste-to-save: when viewing Links or a writable folder and focus is not inside a text
 * field or editor, pasting a standalone URL saves it right away.
 */
export function usePasteUrlToSave(enabled: boolean, folderId: string | null = null) {
  const { driver, repo, links } = useDb()
  const qc = useQueryClient()

  useEffect(() => {
    if (!enabled) return
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.closest('[contenteditable="true"]'))
      ) {
        return
      }
      const raw = e.clipboardData?.getData('text/plain') ?? ''
      const url = standaloneUrl(raw)
      if (!url) return
      e.preventDefault()
      const deps: LinkSaveDeps = {
        db: driver,
        repo,
        previews: links,
        refresh: () => {
          notifyNotesChanged()
          return qc.invalidateQueries()
        },
      }
      void saveLinkWithToast(deps, { url })
        .then(async (saved) => {
          if (folderId && saved.folderId !== folderId) {
            await repo.moveNote(saved.noteId, folderId)
            await deps.refresh()
          }
        })
        .catch((err) => toast.error(errorMessage(err)))
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [enabled, folderId, driver, repo, links, qc])
}
