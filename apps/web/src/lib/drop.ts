import type { Attachments } from '@fixnote/core'
import { i18n } from '@fixnote/i18n'
import { attachmentKind } from './attachment-kind'
import { FileTooLargeError, ImageTooLargeError, storeFile, storeImage } from './attachments'

/** Where a drop goes while a note is open: the note's editor. */
export interface DropSink {
  insert(markdown: string, at: { x: number; y: number } | null): void
}

let sink: DropSink | null = null

/** The open note takes drops; without one, a drop makes a new note. */
export function registerDropSink(next: DropSink): () => void {
  sink = next
  return () => {
    if (sink === next) sink = null
  }
}

export const dropSink = () => sink

/** Files read as text and put into the note as they are. */
const TEXT_FILE = /\.(md|markdown|txt|text)$/i
const MAX_TEXT_FILE = 1024 * 1024

/** Something from outside the app, not text dragged within a note. */
export function isExternalDrag(data: DataTransfer | null): boolean {
  if (!data) return false
  const types = [...data.types]
  return types.includes('Files') || types.includes('text/uri-list') || types.includes('text/plain')
}

export interface DropSnapshot {
  files: File[]
  uriList: string
  plainText: string
}

/** Captures `DataTransfer` synchronously during the `drop` event before the browser clears it. */
export function snapshotDrop(data: DataTransfer): DropSnapshot {
  let files = [...data.files]
  if (!files.length && data.items?.length) {
    files = [...data.items]
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((f): f is File => f !== null)
  }
  return {
    files,
    uriList: data.getData('text/uri-list') || '',
    plainText: data.getData('text/plain') || '',
  }
}

/**
 * What was dropped, as Markdown: images and other files become attachments, links become
 * bookmarks (a URL on its own line), text files and plain text are inserted as they are. Items the
 * app could not take are listed in `failed`, with the reason.
 */
export async function droppedMarkdown(
  data: DataTransfer | DropSnapshot,
  attachments: Attachments,
): Promise<{ markdown: string; failed: string[] }> {
  const snap: DropSnapshot = 'plainText' in data ? data : snapshotDrop(data)
  const blocks: string[] = []
  const failed: string[] = []
  if (snap.files.length) {
    for (const file of snap.files) {
      try {
        if (file.type.startsWith('image/') || attachmentKind(file.name, file.type) === 'image')
          blocks.push(`![](${await storeImage(attachments, file)})`)
        else if (TEXT_FILE.test(file.name) && file.size <= MAX_TEXT_FILE) {
          const text = (await file.text()).trim()
          if (text) blocks.push(text)
        } else blocks.push(await storeFile(attachments, file))
      } catch (err) {
        failed.push(
          err instanceof ImageTooLargeError || err instanceof FileTooLargeError
            ? i18n.t('drop.tooLarge', { name: file.name })
            : `${file.name}: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }
    return { markdown: blocks.join('\n\n'), failed }
  }
  const uris = snap.uriList
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && /^https?:\/\//i.test(l))
  if (uris.length) return { markdown: uris.join('\n\n'), failed }
  return { markdown: snap.plainText.trim(), failed }
}
