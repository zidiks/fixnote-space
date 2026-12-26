import type { LinkPreview } from '@fixnote/core'
import type { AnyExtension } from '@tiptap/core'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Markdown } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'
import { CompatCodeBlock, FixnoteAppBase } from './app-block-base'
import { AttachmentFile } from './attachment-file'
import { AttachmentImage } from './attachment-image'
import { Callout } from './callout'
import { NoteDetails, NoteDetailsContent, NoteDetailsSummary } from './details'
import { LinkMention } from './link-mention'
import { ImageAwareParagraph } from './paragraph'
import { ClipVideo, type VideoOptions } from './video-block'

export interface NoteSchemaOptions {
  shouldAutoLink?: (url: string) => boolean
  resolveImage?: (id: string) => Promise<{ url: string; mime: string } | null>
  releaseImage?: (id: string) => void
  allowExternalImages?: () => boolean
  loadVideo?: VideoOptions['loadVideo']
  allowOnlineVideo?: () => boolean
  openAttachment?: (file: { id: string; name: string; size?: string }) => void
  downloadAttachment?: (file: { id: string; name: string }) => void
  loadLinkPreview?: (url: string) => Promise<LinkPreview | null>
  openLink?: (url: string) => void
  /** Undo comes from Yjs when the note is edited live. */
  live?: boolean
  /** A note only shown (a shared link's page): links open in a new tab. */
  readOnly?: boolean
}

/**
 * Document schema without DOM/lowlight syntax highlighting — used by headless Markdown ⇄ Yjs
 * projection and background parsers so they don't pull highlight.js grammars into the bundle.
 */
export function headlessNoteSchema(
  opts: NoteSchemaOptions = {},
  customCodeBlock?: AnyExtension,
  customAppBlock?: AnyExtension,
): AnyExtension[] {
  const video: VideoOptions = {
    loadVideo: opts.loadVideo,
    resolveImage: opts.resolveImage,
    releaseImage: opts.releaseImage,
    openLink: opts.openLink,
    allowOnline: opts.allowOnlineVideo,
    downloadAttachment: opts.downloadAttachment,
  }
  return [
    StarterKit.configure({
      ...(opts.live ? { undoRedo: false as const } : {}),
      codeBlock: false as const,
      paragraph: false,
      // TrailingNode inserts an empty paragraph on ANY transaction (even meta-only ones like
      // link-card refresh or unmount cleanup), turning untouched notes into dirty edits.
      trailingNode: false,
      heading: { levels: [1, 2, 3, 4] },
      link: opts.readOnly
        ? {
            openOnClick: true,
            autolink: false,
            protocols: ['attachment', 'mention'],
            HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer nofollow' },
          }
        : {
            openOnClick: false,
            autolink: true,
            linkOnPaste: true,
            // Files dropped into a note are links to attachment:<id>; team @mentions use mention:<email>.
            protocols: ['attachment', 'mention'],
            ...(opts.shouldAutoLink ? { shouldAutoLink: opts.shouldAutoLink } : {}),
          },
    }),
    ImageAwareParagraph,
    customCodeBlock ?? CompatCodeBlock,
    customAppBlock ?? FixnoteAppBase,
    TaskList,
    TaskItem.configure({ nested: true }),
    // Markdown (GFM) tables, read and written as `| a | b |`.
    TableKit.configure({ table: { resizable: false } }),
    // Obsidian callouts, `> [!info] Title` in Markdown (notes imported from Obsidian).
    Callout,
    // Folded sections, `<details>` in Markdown (a call's transcript).
    NoteDetails,
    NoteDetailsSummary,
    NoteDetailsContent,
    Markdown,
    AttachmentImage.configure({
      ...(opts.resolveImage ? { resolve: opts.resolveImage } : {}),
      ...(opts.releaseImage ? { release: opts.releaseImage } : {}),
      ...(opts.allowExternalImages ? { allowExternal: opts.allowExternalImages } : {}),
      ...(opts.openAttachment ? { onOpen: opts.openAttachment } : {}),
    }),
    ClipVideo.configure(video),
    AttachmentFile.configure({
      video,
      ...(opts.openAttachment ? { onOpen: opts.openAttachment } : {}),
      ...(opts.downloadAttachment ? { onDownload: opts.downloadAttachment } : {}),
    }),
    LinkMention.configure({
      ...(opts.loadLinkPreview ? { load: opts.loadLinkPreview } : {}),
      ...(opts.openLink ? { open: opts.openLink } : {}),
      ...(opts.allowExternalImages ? { allowExternal: opts.allowExternalImages } : {}),
    }),
  ]
}
