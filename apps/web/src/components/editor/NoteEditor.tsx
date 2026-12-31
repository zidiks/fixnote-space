import {
  attachmentIdFromUrl,
  containsProtectedReference,
  type Note,
  noteTasks,
  type ProtectedReference,
  type ProtectionChange,
  parseProtectedReference,
  protectedReference,
  type Recurrence,
  redactProtectedReferences,
  scrubYComments,
} from '@fixnote/core'
import { detectSecrets } from '@fixnote/core/privacy/detect'
import { i18n, useTranslation } from '@fixnote/i18n'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  isApple,
  MenuShortcut,
} from '@fixnote/ui'
import { Extension, getMarkRange } from '@tiptap/core'
import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import { Placeholder } from '@tiptap/extensions'
import { Fragment, type Node as PmNode, Slice } from '@tiptap/pm/model'
import { type Editor, EditorContent, useEditor, useEditorState } from '@tiptap/react'
import { updateYFragment, ySyncPluginKey, yUndoPluginKey } from '@tiptap/y-tiptap'
import {
  Bold,
  ChevronRightSquare,
  Clipboard,
  Code,
  Copy,
  Download,
  Eye,
  Heading1,
  Heading2,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListChecks,
  MessageSquarePlus,
  Paperclip,
  Repeat,
  ScanText,
  Scissors,
  Shield,
  ShieldOff,
  Sparkles,
  Strikethrough,
  TextSelect,
  Trash2,
  Type,
} from 'lucide-react'
import {
  type Ref,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { toast } from 'sonner'
import * as Y from 'yjs'
import { useUi } from '../../app/store'
import { attachmentSource, useAccount } from '../../lib/account/account'
import { track } from '../../lib/analytics'
import { providerLabel, refreshAfterProtection, stop } from '../../lib/assistant/assistant'
import { useLlm } from '../../lib/assistant/llm'
import { registerOpenNote } from '../../lib/assistant/open-notes'
import { attachmentKind, isTextIndexable } from '../../lib/attachment-kind'
import {
  acquireAttachmentUrl,
  copyAttachmentImageToClipboard,
  dataUrlImagesFromHtml,
  FileTooLargeError,
  ImageTooLargeError,
  readClipboardImages,
  releaseAttachmentUrl,
  saveAttachment,
  storeFileCard,
  storeImage,
} from '../../lib/attachments'
import { LIVE_FIELD, type LiveEditing } from '../../lib/collab/live'
import { AI_FIELD, aiIn } from '../../lib/collab/people'
import { useDb } from '../../lib/db'
import { useLoadPreview } from '../../lib/links'
import { usePlatform } from '../../lib/platform'
import {
  discardProtectedFragment,
  dismissPrivacyFinding,
  loadProtectedFragment,
  protectedFragmentSaved,
  stageProtectedFragment,
} from '../../lib/privacy'
import { writeSkillMeta } from '../../lib/shared/projector'
import { type AiEditHandle, AiEditLayer, useAiEdit } from './AiEdit'

export interface EditorHandoff {
  noteId: string
  markdown: string
  docJson?: Record<string, unknown>
  from: number
  to: number
  focused: boolean
  scrollTop?: number
  at: number
}

export interface NoteEditorHandle {
  openAi: AiEditHandle['open']
  openFind(withReplace?: boolean): void
  toggleComments(): void
  closeComments(): void
  /** Opens the native file picker to attach any file (PDF, Word, Excel, image, etc.). */
  attachFiles(): void
  /** Dictated text: at the cursor while typing, otherwise as a new paragraph at the end. */
  insertText(text: string): void
  /**
   * Markdown dropped onto the window (images, files, links, text): as blocks next to the block
   * under the pointer, or at the end when the drop was not over the text.
   */
  insertDropped(markdown: string, at: { x: number; y: number } | null): void
  /** Replaces the editor document body (both solo and live Yjs) without triggering extra saves. */
  replaceBody(markdown: string, skillMeta?: Note['skill']): void
}

import {
  AppContextMenu,
  AppCreatorDialog,
  AppExpandDialog,
  AppInsertConfirmDialog,
  AppSettingsDialog,
} from './AppBlockDialogs'
import { AttachmentViewerDialog, type AttachmentViewerTarget } from './AttachmentViewerDialog'
import { AiRangeExtension, rangeMarkdown } from './ai-range'
import { AiTyping, aiTypingKey, changedRange, revealRange } from './ai-typing'
import type {
  AppContextMenuTarget,
  AppCreatorTarget,
  AppExpandTarget,
  AppInsertRequest,
  AppSettingsTarget,
} from './app-block'
import { BlockHandle } from './BlockHandle'
import { BlockHighlight } from './block-ops'
import { CommentsLayer } from './CommentsPanel'
import { CollapsibleLists, flushCollapsibleLists } from './collapsible-lists'
import { combo } from './combo'
import { CommentsHighlight } from './comments-highlight'
import { getCachedDoc, setCachedDoc, swapEditorDocument } from './doc-cache'
import { getEditorDom, getEditorView } from './editor-view'
import { FindHighlight } from './find-highlight'
import {
  HyperlinkPopover,
  SelectionLinkPopover,
  type SelectionLinkTarget,
} from './HyperlinkPopover'
import { HeadingShortcuts, NEW_NOTE_DOC } from './heading-shortcuts'
import { ImageTextDialog } from './ImageTextDialog'
import { LiveCarets } from './LiveCarets'
import { LinkCards, retryLinkCards } from './link-cards'
import { type LinkPaste, LinkPasteMenu, pastedUrl, pasteUrl } from './link-paste'
import { MentionMenu } from './MentionMenu'
import {
  clampMenuRange,
  isContextClick,
  MenuSelectionExtension,
  type MenuSelectionRange,
  setMenuSelection,
} from './menu-selection'
import { NoteFindBar } from './NoteFindBar'
import { NoteOutline } from './NoteOutline'
import { PrivacyHighlight, PrivacyReview } from './PrivacyReview'
import type { ScanRange } from './privacy-scan'
import { ProtectedDisplay, type ProtectedTarget, protectedAt } from './protected-display'
import { protectedRangeText } from './protected-text'
import { RepeatDialog } from './RepeatDialog'
import { RecurringTasks, repeatOf, setRepeat, type TaskTarget, taskAt } from './recurring'
import { RemoteFade } from './remote-fade'
import { SlashMenu } from './SlashMenu'
import { noteSchema } from './schema'
import { useNoteComments } from './use-comments'
import { stopVideo } from './video-block'

export type SaveState = 'idle' | 'saving' | 'saved'

/** Files in a paste or drop (images, PDFs, Word, Excel, etc.). Some webviews list them only under `items`. */
function clipboardFiles(data: DataTransfer | null): File[] {
  if (!data) return []
  const files = [...data.files]
  if (files.length) return files
  return [...data.items]
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter((f): f is File => f !== null)
}

/** Long text with no Markdown structure: paragraphs of prose, no headings or lists. */
function looksLikeDump(text: string) {
  if (text.length < 500) return false
  return !/^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s|```)/m.test(text)
}

/** A GFM table: a `| a | b |` row followed by its `| --- | --- |` rule. */
const MD_TABLE = /^\s*\|.*\|\s*\r?\n\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/m

const SAVE_DELAY = 400

function selectedText(editor: Editor) {
  const { from, to } = editor.state.selection
  return redactProtectedReferences(editor.state.doc.textBetween(from, to, '\n'))
}

/** Returns the selected image node if the selection covers a single image and no text. */
function singleSelectedImage(state: Editor['state']): { id: string; alt: string } | null {
  const sel = state.selection
  if (sel.empty) return null
  if ('node' in sel && sel.node instanceof Object) {
    const node = sel.node as PmNode
    if (node.type.name === 'image') {
      const id = attachmentIdFromUrl(String(node.attrs.src ?? ''))
      return id ? { id, alt: String(node.attrs.alt ?? '') } : null
    }
    return null
  }
  let found: { id: string; alt: string } | null = null
  let valid = true
  state.doc.nodesBetween(sel.from, sel.to, (node) => {
    if (!valid) return false
    if (node.type.name === 'image') {
      const id = attachmentIdFromUrl(String(node.attrs.src ?? ''))
      if (!id || found) {
        valid = false
        return false
      }
      found = { id, alt: String(node.attrs.alt ?? '') }
      return false
    }
    if (node.isText && node.text?.trim()) {
      valid = false
      return false
    }
    return true
  })
  return valid ? found : null
}

function redactClipboard(fragment: Fragment): Fragment {
  const children: PmNode[] = []
  fragment.forEach((node) => {
    if (node.isText && node.text && containsProtectedReference(node.text))
      children.push(node.type.schema.text(redactProtectedReferences(node.text), node.marks))
    else children.push(node.isLeaf ? node : node.copy(redactClipboard(node.content)))
  })
  return Fragment.fromArray(children)
}

/** Editor right-click menu: clipboard, formatting and blocks, like a native text view. */
function EditorMenu({
  editor,
  savedSelection,
  onAskAi,
  onLink,
  onComment,
  onInsertImage,
  onInsertFile,
  onCopyImage,
  onPasteFiles,
  onRepeat,
  onPreview,
  onDownload,
  onRemove,
  onImageText,
  onProtect,
  onUnprotect,
  readOnly,
}: {
  editor: Editor
  /** Selection captured at right-click time so macOS/WKWebView focus shifts never drop it. */
  savedSelection?: MenuSelectionRange | null
  /** View only: the menu offers copying and selecting, nothing that changes the note. */
  readOnly: boolean
  onAskAi: () => void
  onLink: () => void
  onComment: () => void
  onInsertImage: () => void
  onInsertFile: () => void
  onCopyImage: (img: { id: string; alt: string }) => Promise<boolean>
  onPasteFiles: (files: File[]) => void
  onProtect: () => void
  /** Set when the menu was opened on a protected fragment. */
  onUnprotect?: () => void
  /** Set when the menu was opened on a task of a daily note. */
  onRepeat?: () => void
  /** Set when the menu was opened on an attachment: opens the in-app viewer. */
  onPreview?: () => void
  /** Set when the menu was opened on a file attachment: downloads it. */
  onDownload?: () => void
  /** Set when the menu was opened on an attached file or an image. */
  onRemove?: { label: string; run: () => void }
  /** Set when the menu was opened on an image or indexable document: shows the extracted text. */
  onImageText?: () => void
}) {
  const { t } = useTranslation()
  const pickedOverlay = useRef(false)
  const closedByEscape = useRef(false)
  // Subscribed, so the menu reflects the selection and marks at the moment it opens.
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      hasSelection: !e.state.selection.empty,
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      link: e.isActive('link'),
      h1: e.isActive('heading', { level: 1 }),
      h2: e.isActive('heading', { level: 2 }),
      bulletList: e.isActive('bulletList'),
      taskList: e.isActive('taskList'),
      details: e.isActive('details'),
      plainText:
        e.isActive('paragraph') &&
        !e.isActive('bulletList') &&
        !e.isActive('orderedList') &&
        !e.isActive('taskList') &&
        !e.isActive('blockquote') &&
        !e.isActive('details') &&
        !e.isActive('callout'),
    }),
  })
  const hasSelection = state.hasSelection || Boolean(savedSelection)
  const restoreSelection = () => {
    if (!savedSelection || editor.isDestroyed || !editor.state.selection.empty) return
    const clamped = clampMenuRange(savedSelection, editor.state.doc.content.size)
    if (clamped) editor.commands.setTextSelection(clamped)
  }
  const chain = () => {
    restoreSelection()
    return editor.chain().focus()
  }
  const openOverlay = (fn: () => void) => () => {
    pickedOverlay.current = true
    restoreSelection()
    fn()
  }

  const copy = async (cut: boolean) => {
    restoreSelection()
    const img = singleSelectedImage(editor.state)
    if (img) {
      await onCopyImage(img)
    } else {
      await navigator.clipboard.writeText(selectedText(editor))
    }
    if (cut) chain().deleteSelection().run()
    else editor.commands.focus()
  }
  const paste = async () => {
    try {
      const imgs = await readClipboardImages()
      if (imgs.length) {
        onPasteFiles(imgs)
        return
      }
      const text = await navigator.clipboard.readText()
      chain().insertContent(text, { contentType: 'markdown' }).run()
    } catch {
      toast(i18n.t('menu.pasteBlocked'))
      editor.commands.focus()
    }
  }

  const items: (
    | {
        icon: typeof Bold
        label: string
        hint: string
        run: () => void
        disabled?: boolean
        active?: boolean
      }
    | 'sep'
  )[] = [
    {
      icon: Sparkles,
      label: t('menu.askAi'),
      hint: combo('E', { shift: true }),
      run: openOverlay(onAskAi),
    },
    'sep',
    {
      icon: Scissors,
      label: t('menu.cut'),
      hint: combo('X'),
      run: () => void copy(true),
      disabled: !hasSelection,
    },
    {
      icon: Copy,
      label: t('menu.copy'),
      hint: combo('C'),
      run: () => void copy(false),
      disabled: !hasSelection,
    },
    { icon: Clipboard, label: t('menu.paste'), hint: combo('V'), run: () => void paste() },
    { icon: ImagePlus, label: t('menu.insertImage'), hint: '', run: onInsertImage },
    { icon: Paperclip, label: t('menu.insertFile'), hint: '', run: onInsertFile },
    {
      icon: TextSelect,
      label: t('menu.selectAll'),
      hint: combo('A'),
      run: () => chain().selectAll().run(),
    },
    'sep',
    {
      icon: Bold,
      label: t('menu.bold'),
      hint: combo('B'),
      run: () => chain().toggleBold().run(),
      active: state.bold,
    },
    {
      icon: Italic,
      label: t('menu.italic'),
      hint: combo('I'),
      run: () => chain().toggleItalic().run(),
      active: state.italic,
    },
    {
      icon: Strikethrough,
      label: t('menu.strike'),
      hint: combo('S', { shift: true }),
      run: () => chain().toggleStrike().run(),
      active: state.strike,
    },
    {
      icon: Code,
      label: t('menu.code'),
      hint: combo('E'),
      run: () => chain().toggleCode().run(),
      active: state.code,
    },
    ...(hasSelection
      ? [
          {
            icon: Link2,
            label: state.link ? t('menu.editLink') : t('menu.link'),
            hint: combo('K', { shift: true }),
            run: openOverlay(onLink),
            active: state.link,
          },
        ]
      : []),
    'sep',
    {
      icon: Type,
      label: t('menu.text'),
      hint: '',
      run: () => {
        let c = chain()
        if (editor.isActive('details')) c = c.unsetDetails()
        c.clearNodes().setParagraph().run()
      },
      active: state.plainText,
    },
    {
      icon: Heading1,
      label: t('menu.heading1'),
      hint: combo('1'),
      run: () => chain().toggleHeading({ level: 1 }).run(),
      active: state.h1,
    },
    {
      icon: Heading2,
      label: t('menu.heading2'),
      hint: combo('2'),
      run: () => chain().toggleHeading({ level: 2 }).run(),
      active: state.h2,
    },
    {
      icon: List,
      label: t('menu.bulletList'),
      hint: combo('8', { shift: true }),
      run: () => chain().toggleBulletList().run(),
      active: state.bulletList,
    },
    {
      icon: ListChecks,
      label: t('menu.taskList'),
      hint: combo('9', { shift: true }),
      run: () => chain().toggleTaskList().run(),
      active: state.taskList,
    },
    {
      icon: ChevronRightSquare,
      label: t('menu.toggle'),
      hint: '',
      run: () => (state.details ? chain().unsetDetails().run() : chain().setDetails().run()),
      active: state.details,
    },
  ]
  if (readOnly) {
    const keep = new Set<string>([t('menu.copy'), t('menu.selectAll')])
    items.splice(0, items.length, ...items.filter((it) => it !== 'sep' && keep.has(it.label)))
  } else {
    if (onRepeat)
      items.unshift(
        { icon: Repeat, label: t('repeat.menu'), hint: '', run: openOverlay(onRepeat) },
        'sep',
      )
    if (onRemove) items.unshift({ icon: Trash2, hint: '', ...onRemove }, 'sep')
  }
  // Previewing, downloading and reading text change nothing: offered in view-only notes too.
  const attachmentActions: typeof items = []
  if (onPreview)
    attachmentActions.push({
      icon: Eye,
      label: t('viewer.open'),
      hint: '',
      run: openOverlay(onPreview),
    })
  if (onImageText)
    attachmentActions.push({
      icon: ScanText,
      label: t('ocr.menu'),
      hint: '',
      run: openOverlay(onImageText),
    })
  if (onDownload)
    attachmentActions.push({
      icon: Download,
      label: t('viewer.download'),
      hint: '',
      run: onDownload,
    })
  if (attachmentActions.length) items.unshift(...attachmentActions, 'sep')

  return (
    <ContextMenuContent
      className="min-w-64 whitespace-nowrap"
      onEscapeKeyDown={() => {
        closedByEscape.current = true
      }}
      onCloseAutoFocus={(e) => {
        if (pickedOverlay.current) {
          e.preventDefault()
          return
        }
        if (closedByEscape.current) {
          const view = getEditorView(editor)
          if (view) {
            e.preventDefault()
            restoreSelection()
            view.focus()
          }
        }
      }}
    >
      {!readOnly && onUnprotect ? (
        <>
          <ContextMenuItem onSelect={onUnprotect}>
            <ShieldOff />
            {t('privacy.unprotect')}
          </ContextMenuItem>
          <ContextMenuSeparator />
        </>
      ) : null}
      {!readOnly && hasSelection ? (
        <ContextMenuItem onSelect={openOverlay(onComment)}>
          <MessageSquarePlus />
          {t('comments.add')}
          <MenuShortcut>{combo('M', { alt: true })}</MenuShortcut>
        </ContextMenuItem>
      ) : null}
      {!readOnly && hasSelection && !onUnprotect ? (
        <ContextMenuItem onSelect={openOverlay(onProtect)}>
          <Shield />
          {t('privacy.protect')}
        </ContextMenuItem>
      ) : null}
      {items.map((it, i) =>
        it === 'sep' ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: static list
          <ContextMenuSeparator key={i} />
        ) : (
          <ContextMenuItem
            key={it.label}
            disabled={it.disabled}
            onSelect={it.run}
            className={it.active ? 'text-brand [&_svg]:opacity-100' : undefined}
          >
            <it.icon />
            {it.label}
            {it.hint ? <MenuShortcut>{it.hint}</MenuShortcut> : null}
          </ContextMenuItem>
        ),
      )}
    </ContextMenuContent>
  )
}

interface AttachmentRange {
  kind: 'file' | 'image'
  from: number
  to: number
  id: string | null
  name: string
  size: string
}

/** The attached file card, inline chip, or image under a right-click, as the document range it takes. */
function attachmentAt(editor: Editor, target: EventTarget | null): AttachmentRange | null {
  if (!(target instanceof Element)) return null
  const view = getEditorView(editor)
  if (!view) return null
  const { state } = editor
  const card = target.closest('[data-attachment-file]')
  if (card) {
    const pos = view.posAtDOM(card, 0)
    for (const at of [pos, pos - 1]) {
      const node = at >= 0 ? state.doc.nodeAt(at) : null
      if (node?.type.name === 'attachmentFile') {
        return {
          kind: 'file',
          from: at,
          to: at + node.nodeSize,
          id: typeof node.attrs.id === 'string' && node.attrs.id ? node.attrs.id : null,
          name: typeof node.attrs.name === 'string' ? node.attrs.name : 'file',
          size: typeof node.attrs.size === 'string' ? node.attrs.size : '',
        }
      }
    }
  }
  const chip = target.closest('a[href^="attachment:"]')
  const link = state.schema.marks.link
  if (chip && link) {
    const range = getMarkRange(state.doc.resolve(view.posAtDOM(chip, 0)), link)
    const href = chip.getAttribute('href') ?? ''
    return range
      ? {
          kind: 'file',
          ...range,
          id: attachmentIdFromUrl(href),
          name: chip.textContent?.trim() || 'file',
          size: chip.getAttribute('title') ?? '',
        }
      : null
  }
  const img = target.closest('img')
  if (!img) return null
  const pos = view.posAtDOM(img, 0)
  for (const at of [pos, pos - 1]) {
    const node = at >= 0 ? state.doc.nodeAt(at) : null
    if (node?.type.name === 'image') {
      const src = typeof node.attrs.src === 'string' ? node.attrs.src : ''
      return {
        kind: 'image',
        from: at,
        to: at + node.nodeSize,
        id: attachmentIdFromUrl(src),
        name: (typeof node.attrs.alt === 'string' && node.attrs.alt) || 'image.png',
        size: '',
      }
    }
  }
  return null
}

/**
 * Live editor instances per note. React may unmount and remount the same editor right away
 * (StrictMode in dev, Suspense), so "the user left the note" is only true once no instance
 * remains after the current task.
 */
const mounted = new Map<string, number>()
const leaveSnapshots = new Map<
  string,
  { markdown: string; onLeave?: ((markdown: string) => void) | undefined }
>()
const inFlightMarkdown = new Map<string, string>()

function collectPlainUrls(doc: PmNode): Set<string> {
  const urls = new Set<string>()
  doc.descendants((node) => {
    if (!node.isText || node.marks.some((m) => m.type.name === 'link')) return
    for (const url of node.text?.match(/https?:\/\/[^\s<>"]+/g) ?? []) urls.add(url)
  })
  return urls
}

/**
 * Markdown in, Markdown out. Reuses a single warmed Tiptap/ProseMirror instance across solo notes
 * for instant (~16ms) switching, flushing outgoing edits, isolating undo/plugin state, and keeping
 * later query refreshes from resetting the document under the cursor.
 */
export function NoteEditor({
  note,
  onSave,
  onStateChange,
  onCommentCount,
  onCommentsOpenChange,
  onLeave,
  onRepeat,
  onProtected,
  live,
  handoffRef,
  findPortal,
  scrollContainer,
  ref,
}: {
  note: Note
  /**
   * A shared note: the content comes from its Yjs document (and live room), not from
   * `note.content`. Fixed for the editor's lifetime (NoteView remounts it to switch).
   */
  live?: LiveEditing
  /** Seamless solo → live handoff: carries unsaved text, selection and focus across the swap. */
  handoffRef?: RefObject<EditorHandoff | null>
  /** Optional non-scrolling NoteView container for floating overlays (Find bar, Outline rail). */
  findPortal?: HTMLElement | null
  /** Optional scrollable NoteView body element for heading outline scroll-spy & jump. */
  scrollContainer?: HTMLElement | null
  /** A task of this daily note got a new repeat rule (null: stopped repeating). */
  onRepeat?: (task: string, rule: Recurrence | null) => void
  /** Lets the note header open the AI popover for the whole note. */
  ref?: Ref<NoteEditorHandle>
  /** Persists `markdown`, an edit that started from `base`; resolves with what was stored. */
  onSave: (
    markdown: string,
    base: string,
    protect?: ProtectionChange,
    yState?: Uint8Array,
  ) => Promise<Note>
  onProtected: () => void
  onStateChange?: (state: SaveState) => void
  onCommentCount?: (openCount: number) => void
  onCommentsOpenChange?: (open: boolean) => void
  /** Called on unmount with the final Markdown. */
  onLeave?: (markdown: string) => void
}) {
  const { t } = useTranslation()
  // Keep immutable document snapshots while typing; serialize only at the save boundary.
  const pending = useRef<PmNode | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const initialContent = !live ? (inFlightMarkdown.get(note.id) ?? note.content) : note.content
  const latest = useRef<string | PmNode>(initialContent)
  const saves = useRef<Promise<unknown>>(Promise.resolve())
  const savingById = useRef(new Map<string, number>())
  /** The stored text each note's queued edits started from (prevents cross-note base bleed). */
  const base = useRef(initialContent)
  const baseById = useRef(new Map<string, string>([[note.id, note.content]]))
  const editorRef = useRef<Editor | null>(null)
  const liveRef = useRef(live)
  /** This device is writing the assistant's change into the live document right now. */
  const aiApplying = useRef(false)
  // Shared with this account to view only: nothing here may change the note.
  const readOnly = Boolean(live?.readOnly || note.readOnly)
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly
  // Golden invariant: `noteRef` and `callbacks` always describe the note currently loaded inside
  // ProseMirror. Same-note re-renders refresh them immediately; note-id switches wait until
  // `useLayoutEffect` has flushed the outgoing note first.
  const noteRef = useRef(note)
  const sameNote = noteRef.current.id === note.id
  if (sameNote) noteRef.current = note
  const openAi = useRef<AiEditHandle['open']>(() => undefined)
  const stopInlineAi = useRef<() => void>(() => undefined)
  const selectCommentRef = useRef<(threadId: string) => void>(() => undefined)
  const hoverCommentRef = useRef<(threadId: string | null) => void>(() => undefined)
  const startCommentRef = useRef<() => void>(() => undefined)
  const toggleCommentsRef = useRef<() => void>(() => undefined)
  const closeCommentsRef = useRef<() => void>(() => undefined)
  const startLinkRef = useRef<() => void>(() => undefined)
  const [selectionLink, setSelectionLink] = useState<SelectionLinkTarget | null>(null)
  const platform = usePlatform()
  const loadPreview = useLoadPreview()
  useEffect(() => {
    const offline = useLlm.subscribe((state, prev) => {
      if (state.localOnly !== prev.localOnly) stopVideo()
    })
    const account = useAccount.subscribe((state, prev) => {
      if (state.phase !== prev.phase) stopVideo()
    })
    return () => {
      offline()
      account()
    }
  }, [])
  const { attachments, audit, driver, repo } = useDb()
  const [manualPrivacy, setManualPrivacy] = useState<ScanRange | null>(null)
  const protectRef = useRef<
    (
      range: ScanRange,
      audience: ProtectedReference['audience'],
      edit?: { reference: string; text: string },
    ) => Promise<void>
  >(async () => undefined)
  const protecting = useRef(false)
  const images = useRef(attachments)
  images.current = attachments
  const links = useRef({
    load: loadPreview,
    open: (url: string) => void platform.openExternal(url),
  })
  links.current = { load: loadPreview, open: (url: string) => void platform.openExternal(url) }
  const [linkPaste, setLinkPaste] = useState<LinkPaste | null>(null)
  const closeLinkPaste = useCallback(() => setLinkPaste(null), [])
  /** URLs kept as plain text: typing a space after one must not turn it back into a link. */
  const plainUrls = useRef(new Set<string>())
  const changeLinkPaste = useCallback((next: LinkPaste) => {
    if (next.mode === 'text') plainUrls.current.add(next.url)
    setLinkPaste(next)
  }, [])
  const fileInput = useRef<HTMLInputElement>(null)
  const anyFileInput = useRef<HTMLInputElement>(null)
  const editorHostRef = useRef<HTMLDivElement>(null)
  const scrollContainerRef = useRef<HTMLElement | null>(scrollContainer ?? null)
  scrollContainerRef.current = scrollContainer ?? null
  const wasFocusedRef = useRef(false)
  const [dropLineY, setDropLineY] = useState<number | null>(null)
  const hasDropLine = dropLineY !== null
  // DropLayer intercepts `drop` on window in the capture phase and stops propagation, so clear
  // the external drop indicator from window capture listeners as well as dragend/blur.
  useEffect(() => {
    if (!hasDropLine) return
    const clear = () => setDropLineY(null)
    window.addEventListener('drop', clear, true)
    window.addEventListener('dragend', clear, true)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('drop', clear, true)
      window.removeEventListener('dragend', clear, true)
      window.removeEventListener('blur', clear)
    }
  }, [hasDropLine])
  const callbacks = useRef({ onSave, onStateChange, onLeave, onRepeat })
  if (sameNote) callbacks.current = { onSave, onStateChange, onLeave, onRepeat }
  /** The task right-clicked in a daily note, and the one whose repeat is being edited. */
  const [menuOpen, setMenuOpen] = useState(false)
  const [blockMenuOpen, setBlockMenuOpen] = useState(false)
  const [menuTask, setMenuTask] = useState<TaskTarget | null>(null)
  /** The attached file or image right-clicked, as the range that removes it. */
  const [menuAttachment, setMenuAttachment] = useState<AttachmentRange | null>(null)
  /** The protected fragment right-clicked (to restore it as ordinary text). */
  const [menuProtected, setMenuProtected] = useState<ProtectedTarget | null>(null)
  /** The image or document whose extracted text is shown (its attachment id). */
  const [imageText, setImageText] = useState<string | null>(null)
  /** The attachment currently open in the in-app viewer. */
  const [viewerTarget, setViewerTarget] = useState<AttachmentViewerTarget | null>(null)
  /** Interactive `fixnote-app` overlays: context menu, creator modal, settings dialog, expand modal, insert confirm. */
  const [appMenu, setAppMenu] = useState<AppContextMenuTarget | null>(null)
  const [appCreator, setAppCreator] = useState<AppCreatorTarget | null>(null)
  const [appSettings, setAppSettings] = useState<AppSettingsTarget | null>(null)
  const [expandedApp, setExpandedApp] = useState<AppExpandTarget | null>(null)
  const [appInsertRequest, setAppInsertRequest] = useState<AppInsertRequest | null>(null)
  const [repeatTask, setRepeatTask] = useState<(TaskTarget & { rule: Recurrence | null }) | null>(
    null,
  )
  const [menuSelection, setMenuSelectionState] = useState<MenuSelectionRange | null>(null)
  const preservedMenuSelection = useRef<(MenuSelectionRange & { at: number }) | null>(null)

  /** Swaps the document without firing a save, keeping the caret roughly where it was. */
  const replaceContent = useRef((markdown: string) => {
    const e = editorRef.current
    if (!e || e.isDestroyed) return
    const { from } = e.state.selection
    e.commands.setContent(markdown, { contentType: 'markdown', emitUpdate: false })
    e.commands.setTextSelection(Math.min(from, e.state.doc.content.size))
    latest.current = markdown
  }).current

  // Count each outcome once per note session. Only locally changed documents reach this save queue.
  const savedEdit = useRef(false)
  const failedEdit = useRef(false)
  const flush = useRef(async () => {
    clearTimeout(timer.current)
    const doc = pending.current
    const manager = editorRef.current?.markdown
    if (doc === null || !manager) return
    const targetId = noteRef.current.id
    const targetCallbacks = callbacks.current
    const markdown = manager.serialize(doc.toJSON())
    const liveDoc = liveRef.current?.session.doc
    // Capture the Yjs state at the exact same instant as `markdown` so queued saves never pair
    // stale Markdown with newer keystrokes (or read a destroyed doc during unmount).
    const yState = liveDoc && !liveDoc.isDestroyed ? Y.encodeStateAsUpdate(liveDoc) : undefined
    if (latest.current === doc) latest.current = markdown
    pending.current = null
    if (!liveRef.current) inFlightMarkdown.set(targetId, markdown)
    const nextSaving = (savingById.current.get(targetId) ?? 0) + 1
    savingById.current.set(targetId, nextSaving)
    // A slow save may overlap the next pause/blur or note switch. Queue writes per note identity
    // so each starts from the right base and an older response never touches another note.
    const write = saves.current
      .then(async () => {
        const currentBase = baseById.current.get(targetId) ?? base.current
        if (markdown === currentBase) return
        if (noteRef.current.id === targetId) targetCallbacks.onStateChange?.('saving')
        const saved = await targetCallbacks.onSave(markdown, currentBase, undefined, yState)
        if (
          noteRef.current.id === targetId &&
          !savedEdit.current &&
          saved.content !== currentBase
        ) {
          savedEdit.current = true
          track('note_edited')
        }
        baseById.current.set(targetId, saved.content)
        if (noteRef.current.id === targetId) {
          base.current = saved.content
          const remaining = savingById.current.get(targetId) ?? 1
          if (
            !liveRef.current &&
            remaining === 1 &&
            pending.current === null &&
            latest.current === markdown &&
            saved.content !== markdown
          )
            replaceContent(saved.content)
          if (remaining === 1 && pending.current === null) targetCallbacks.onStateChange?.('saved')
        }
      })
      .catch((err) => {
        if (noteRef.current.id === targetId) {
          pending.current ??= doc
          if (!failedEdit.current) {
            failedEdit.current = true
            track('note_save_failed')
          }
          if ((savingById.current.get(targetId) ?? 1) === 1) targetCallbacks.onStateChange?.('idle')
        }
        throw err
      })
      .finally(() => {
        const left = (savingById.current.get(targetId) ?? 1) - 1
        if (left <= 0) {
          savingById.current.delete(targetId)
          if (inFlightMarkdown.get(targetId) === markdown) inFlightMarkdown.delete(targetId)
        } else {
          savingById.current.set(targetId, left)
        }
      })
    saves.current = write.catch(() => undefined)
    await write
  }).current

  const startWithH1 =
    !live && !readOnly && note.type === 'text' && !note.skill && !initialContent.trim()

  const editor = useEditor({
    // Toolbar state uses useEditorState; typing need not render the whole editor's React tree.
    shouldRerenderOnTransaction: false,
    extensions: [
      ...noteSchema({
        // Live, undo is Yjs's own (only this device's changes are undone).
        live: Boolean(live),
        shouldAutoLink: (url) => !plainUrls.current.has(url),
        resolveImage: (id) => acquireAttachmentUrl(images.current, id),
        releaseImage: (id) => releaseAttachmentUrl(id),
        loadVideo: (id) => images.current.load(id, attachmentSource()),
        allowOnlineVideo: () => !useLlm.getState().localOnly,
        allowExternalImages: () => !useLlm.getState().localOnly,
        openAttachment: (file) => setViewerTarget(file),
        downloadAttachment: (file) => void saveAttachment(images.current, file.id, file.name),
        loadLinkPreview: (url) => links.current.load(url),
        openLink: (url) => links.current.open(url),
        app: {
          // Shared notes require an explicit click before running collaborator-editable code.
          requireConsent: () => Boolean(liveRef.current || noteRef.current.sharedId),
          onExpand: (target) => setExpandedApp(target),
          onAskAi: ({ from, to }, instruction) => {
            const e = editorRef.current
            if (!e || e.isDestroyed) return
            e.commands.setNodeSelection(from)
            openAi.current('selection', instruction ? 'custom' : undefined, {
              range: { from, to },
              instruction,
            })
          },
          onInsertRequest: (req) => setAppInsertRequest(req),
          onContextMenu: (target) => setAppMenu(target),
          onOpenSettings: (target) => setAppSettings(target),
          onOpenCreator: (target) => setAppCreator(target),
        },
      }),
      Placeholder.configure({ placeholder: t('note.placeholder') }),
      AiRangeExtension,
      PrivacyHighlight,
      ProtectedDisplay.configure({
        canEdit: () => !readOnlyRef.current,
        save: (ref, from, text) => {
          const reference = protectedReference(ref)
          return protectRef.current({ from, to: from + reference.length }, ref.audience, {
            text,
            reference,
          })
        },
        load: (ref) =>
          loadProtectedFragment(
            ref,
            noteRef.current.sharedId ?? undefined,
            !useLlm.getState().localOnly,
          ),
      }),
      AiTyping.configure({
        // A shared note: the assistant's text types in for everyone in it.
        aiWriting: () =>
          aiApplying.current || Boolean(live && aiIn(live.session.awareness).some((a) => !a.self)),
      }),
      RecurringTasks,
      LinkCards.configure({
        load: (url) => links.current.load(url),
        open: (url) => links.current.open(url),
      }),
      ...(live
        ? [
            Collaboration.configure({ document: live.session.doc, field: LIVE_FIELD }),
            CollaborationCaret.configure({
              provider: live.session,
              user: live.user,
              // Drawn by LiveCarets over the text, so they can glide. The anchor stays in the
              // line (a zero-width character) so the caret's place can still be measured.
              render: () => {
                const el = document.createElement('span')
                el.className = 'live-caret-anchor'
                el.textContent = '\u2060'
                return el
              },
            }),
            RemoteFade.configure({
              aiWriting: () =>
                aiApplying.current || aiIn(live.session.awareness).some((a) => !a.self),
            }),
          ]
        : []),
      CommentsHighlight.configure({
        onSelectThread: (threadId) => selectCommentRef.current(threadId),
        onHoverThread: (threadId) => hoverCommentRef.current(threadId),
      }),
      FindHighlight,
      BlockHighlight,
      MenuSelectionExtension,
      CollapsibleLists.configure({ noteId: note.id, getNoteId: () => noteRef.current.id }),
      HeadingShortcuts,
      Extension.create({
        name: 'aiShortcut',
        addKeyboardShortcuts: () => ({
          'Mod-Shift-e': () => {
            openAi.current('selection')
            return true
          },
          'Mod-Alt-m': () => {
            startCommentRef.current()
            return true
          },
          'Mod-Shift-k': () => {
            startLinkRef.current()
            return true
          },
        }),
      }),
    ],
    ...(live
      ? {}
      : startWithH1
        ? { content: NEW_NOTE_DOC }
        : { content: initialContent, contentType: 'markdown' as const }),
    editable: !readOnly,
    onFocus: () => {
      wasFocusedRef.current = true
    },
    onCreate: ({ editor: e }) => {
      // URLs stored as plain text stay text when the user types next to them.
      plainUrls.current = collectPlainUrls(e.state.doc)
      if (!live) {
        setCachedDoc(note.id, initialContent, startWithH1, e.schema, e.state.doc)
      }
    },
    autofocus:
      handoffRef?.current?.noteId === note.id || live
        ? false
        : initialContent.trim()
          ? false
          : 'end',
    editorProps: {
      transformCopied: (slice) =>
        new Slice(redactClipboard(slice.content), slice.openStart, slice.openEnd),
      clipboardTextSerializer: (_slice, view) => {
        const { from, to } = view.state.selection
        const text = view.state.doc.textBetween(from, to, '\n\n')
        // The default Tiptap serializer reads the original selection from the view.
        return containsProtectedReference(text) ? redactProtectedReferences(text) : ''
      },
      attributes: {
        class: 'fixnote-editor',
        spellcheck: 'true',
        'aria-label': note.title || t('common.untitled'),
      },
      // A click opens a link in the browser (an attached file: opens the in-app viewer); Alt/Option+click places
      // the caret in the link to edit it.
      handleClick: (_view, _pos, event) => {
        if (event.altKey || event.button !== 0) return false
        const target = event.target instanceof Element ? event.target : null
        const anchor = target?.closest('a[href]')
        const href = anchor?.getAttribute('href')
        if (!href) return false
        const fileId = attachmentIdFromUrl(href)
        if (fileId) {
          event.preventDefault()
          setViewerTarget({
            id: fileId,
            name: anchor?.textContent?.trim() || 'file',
            size: anchor?.getAttribute('title') || undefined,
          })
          return true
        }
        if (!/^https?:\/\//i.test(href)) return false
        event.preventDefault()
        links.current.open(href)
        return true
      },
      handleDOMEvents: {
        mousedown: (view, event) => {
          if (!isContextClick(event, isApple)) return false
          const { selection } = view.state
          if (selection.empty) {
            preservedMenuSelection.current = null
            return false
          }
          const ed = editorRef.current
          const att = ed ? attachmentAt(ed, event.target) : null
          const outsideAttachment =
            att !== null && (att.to <= selection.from || att.from >= selection.to)
          if (outsideAttachment) {
            preservedMenuSelection.current = null
            return false
          }
          preservedMenuSelection.current = {
            from: selection.from,
            to: selection.to,
            at: Date.now(),
          }
          // Prevent macOS WKWebView / Safari from collapsing or altering an active text selection
          // before the `contextmenu` event fires.
          event.preventDefault()
          return true
        },
        copy: (view) => {
          const img = singleSelectedImage(view.state)
          if (img) void copyAttachmentImageToClipboard(images.current, img.id, img.alt)
          return false
        },
        cut: (view) => {
          const img = singleSelectedImage(view.state)
          if (img) void copyAttachmentImageToClipboard(images.current, img.id, img.alt)
          return false
        },
      },
      // A long unformatted paste (a dump from a chat or a dictation): offer to tidy it up.
      handlePaste: (_view, event) => {
        if (readOnlyRef.current) return true
        const html = event.clipboardData?.getData('text/html') ?? ''
        // An image copied from Fixnote carries data-attachment-src: let ProseMirror parse it
        // directly so the existing attachment:<id> (and any surrounding text) stays lossless.
        if (html.includes('data-attachment-src="attachment:')) return false
        const files = clipboardFiles(event.clipboardData)
        if (files.length) {
          void insertFiles(files)
          return true
        }
        const text = event.clipboardData?.getData('text/plain') ?? ''
        if (!text.trim() && html) {
          const dataImages = dataUrlImagesFromHtml(html)
          if (dataImages.length) {
            void insertFiles(dataImages)
            return true
          }
        }
        // WebView2 / WKWebView occasionally fire a paste event with an empty DataTransfer for OS
        // bitmap screenshots; fall back to the Async Clipboard API to pull the image.
        if (!text && !html) {
          void readClipboardImages().then((imgs) => {
            if (imgs.length) void insertFiles(imgs)
          })
          return true
        }
        // A lone URL: inserted as a bookmark or a link, with a menu to pick another form.
        const url = pastedUrl(text)
        const e = editorRef.current
        if (url && e && !e.isActive('code') && !e.isActive('codeBlock')) {
          setLinkPaste(pasteUrl(e, url))
          return true
        }
        // A Markdown table copied as plain text (from a chat, a README) becomes a table.
        if (e && !html && MD_TABLE.test(text)) {
          e.chain().focus().insertContent(text, { contentType: 'markdown' }).run()
          return true
        }
        if (looksLikeDump(text)) {
          setTimeout(() => {
            toast(t('ai.structureOffer'), {
              action: {
                label: t('ai.structureAction'),
                onClick: () => openAi.current('note', 'structure'),
              },
            })
          }, 0)
        }
        return false
      },
    },
    onUpdate: ({ editor: e, transaction }) => {
      if (protecting.current) return
      // Initial Yjs binding hydration (_forceRerender), stored refreshes, and non-undo Yjs updates
      // are not local edits: keep `latest` fresh without scheduling a save that bumps `edited_at`.
      const ySyncMeta = transaction.getMeta(ySyncPluginKey) as
        | { binding?: unknown; isChangeOrigin?: boolean; isUndoRedoOperation?: boolean }
        | undefined
      if (ySyncMeta?.binding || (ySyncMeta?.isChangeOrigin && !ySyncMeta?.isUndoRedoOperation)) {
        latest.current = e.state.doc
        return
      }
      // Automatic table schema normalization on non-user transactions must not mark a note dirty.
      if (transaction.getMeta('fix-tables$')) return
      latest.current = e.state.doc
      pending.current = e.state.doc
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void flush(), SAVE_DELAY)
    },
    onBlur: () => {
      wasFocusedRef.current = false
      void flush()
    },
  })
  editorRef.current = editor

  const protect = async (
    range: ScanRange,
    audience: ProtectedReference['audience'],
    edit?: { reference: string; text: string },
  ) => {
    const e = editorRef.current
    if (!e || e.isDestroyed || !e.isEditable || protecting.current) throw new Error('Cannot edit')
    if (audience === 'members' && !live) throw new Error('Missing shared note')
    const original = e.state.doc
    const previousValue = protectedRangeText(original, range)
    const clear = edit?.text ?? previousValue
    const selected = edit ? edit.text : rangeMarkdown(e, range)
    if (
      !clear.trim() ||
      (edit ? previousValue !== edit.reference : containsProtectedReference(selected))
    )
      throw new Error('Invalid selection')
    // Crypto and the save are asynchronous. Keep the captured range tied to this exact document.
    e.setEditable(false, false)
    stop()
    stopInlineAi.current()
    let ref: ProtectedReference | undefined
    let savingReference = false
    try {
      await flush()
      await saves.current
      if (e.isDestroyed || e.state.doc !== original) throw new Error('Note changed')
      ref = await stageProtectedFragment(
        driver,
        { text: clear, markdown: selected },
        audience,
        live?.sharedId,
      )
      if (e.isDestroyed || e.state.doc !== original) throw new Error('Note changed')
      const tr = e.state.tr
        .replaceWith(range.from, range.to, e.schema.text(protectedReference(ref)))
        .setMeta('privacyReferenceChange', true)
        .setMeta('addToHistory', false)
        .setMeta('preventUpdate', true)
      const markdown = e.markdown?.serialize(tr.doc.toJSON())
      if (!markdown?.includes(protectedReference(ref)))
        throw new Error('Invalid fragment reference')
      const change = {
        fragmentId: ref.fragmentId,
        reference: protectedReference(ref),
        values: edit ? [] : [clear, selected],
        retiredShared: (() => {
          const old = edit ? parseProtectedReference(edit.reference) : null
          return old?.audience === 'members' && live && edit && !markdown.includes(edit.reference)
            ? { fragmentId: old.fragmentId, sharedId: live.sharedId }
            : undefined
        })(),
      }
      const previous = base.current
      protecting.current = true
      savingReference = true
      if (live) {
        // Clone first, then save and apply the reference-bearing Yjs update after the commit.
        const draft = new Y.Doc()
        try {
          Y.applyUpdate(draft, Y.encodeStateAsUpdate(live.session.doc))
          updateYFragment(draft, draft.getXmlFragment(LIVE_FIELD), tr.doc, {
            mapping: new Map(),
            isOMark: new Map(),
          })
          if (change.values.length) scrubYComments(draft, change.values)
          yUndoPluginKey.getState(e.state)?.undoManager.clear()
          await live.persistProtection(markdown, Y.encodeStateAsUpdate(draft), previous, change)
          yUndoPluginKey.getState(e.state)?.undoManager.clear()
          const saved = await repo.getNote(note.id)
          if (saved) base.current = saved.content
          onProtected()
        } finally {
          draft.destroy()
        }
      } else {
        const saved = await callbacks.current.onSave(markdown, previous, change)
        base.current = saved.content
        baseById.current.set(noteRef.current.id, saved.content)
        pending.current = null
        latest.current = saved.content
        getEditorView(e)?.dispatch(tr)
        onProtected()
      }
      latest.current = base.current
      pending.current = null
      protectedFragmentSaved()
      void refreshAfterProtection(note.id)
    } catch (error) {
      if (ref && !savingReference)
        await discardProtectedFragment(driver, ref).catch(() => undefined)
      throw error
    } finally {
      protecting.current = false
      if (!e.isDestroyed && !readOnlyRef.current) e.setEditable(true, false)
    }
  }
  protectRef.current = protect

  const insertFiles = async (files: File[], at?: number) => {
    for (const file of files) {
      try {
        const e = editorRef.current
        if (!e || e.isDestroyed) return
        if (file.type.startsWith('image/')) {
          const src = await storeImage(images.current, file)
          if (e.isDestroyed) return
          const node = [{ type: 'image', attrs: { src, alt: '' } }, { type: 'paragraph' }]
          if (at === undefined) e.chain().focus().insertContent(node).run()
          else e.chain().focus().insertContentAt(at, node).run()
        } else {
          const card = await storeFileCard(images.current, file)
          if (e.isDestroyed) return
          const node = [
            { type: 'attachmentFile', attrs: { id: card.id, name: card.name, size: card.size } },
            { type: 'paragraph' },
          ]
          if (at === undefined) e.chain().focus().insertContent(node).run()
          else e.chain().focus().insertContentAt(at, node).run()
        }
      } catch (err) {
        if (err instanceof FileTooLargeError) {
          toast.error(t('drop.tooLarge', { name: file.name }))
        } else {
          toast.error(
            err instanceof ImageTooLargeError
              ? t('note.imageTooLarge')
              : t('note.imageFailed', {
                  message: err instanceof Error ? err.message : String(err),
                }),
          )
        }
      }
    }
  }
  const ai = useAiEdit(
    editor,
    note.title,
    useCallback(
      (before: string, after: string) => {
        const folderId = noteRef.current.folderId
        void audit.record(
          {
            kind: 'edit',
            summary: t('tidy.logEdit', { note: noteRef.current.title || t('common.untitled') }),
            provider: providerLabel(),
          },
          [
            {
              noteId: noteRef.current.id,
              before: { content: before, folderId },
              after: { content: after, folderId },
            },
          ],
        )
      },
      [audit, t],
    ),
  )
  stopInlineAi.current = ai.dismiss
  openAi.current = (target, action, opts) => {
    if (readOnlyRef.current) toast(i18n.t('people.viewOnly'))
    else ai.open(target, action, opts)
  }
  const comments = useNoteComments({
    editor,
    note,
    live,
    readOnly,
    onOpenCountChange: onCommentCount,
  })
  selectCommentRef.current = comments.selectThread
  hoverCommentRef.current = comments.handleHoverThread
  startCommentRef.current = comments.startDraft
  toggleCommentsRef.current = comments.toggleOverview
  closeCommentsRef.current = comments.closeOverview
  const onCommentsOpenChangeRef = useRef(onCommentsOpenChange)
  onCommentsOpenChangeRef.current = onCommentsOpenChange
  useEffect(() => {
    onCommentsOpenChangeRef.current?.(comments.overviewOpen)
  }, [comments.overviewOpen])

  const startLink = useCallback(() => {
    const e = editorRef.current
    const view = getEditorView(e)
    if (!e || !view || readOnlyRef.current) return
    const { from, to, empty } = e.state.selection
    if (empty) return
    const start = view.coordsAtPos(from)
    const end = view.coordsAtPos(to)
    const existingHref = String(e.getAttributes('link').href ?? '')
    setSelectionLink({
      from,
      to,
      href: existingHref,
      rect: {
        left: Math.min(start.left, end.left),
        top: Math.min(start.top, end.top),
        bottom: Math.max(start.bottom, end.bottom),
      },
    })
  }, [])
  startLinkRef.current = startLink

  const [findOpen, setFindOpen] = useState(false)
  const [findReplace, setFindReplace] = useState(false)
  const [findSeed, setFindSeed] = useState('')
  const [findFocusTick, setFindFocusTick] = useState(0)

  const openFind = useCallback((withReplace = false) => {
    const e = editorRef.current
    if (!e || e.isDestroyed) return
    const sel = !e.state.selection.empty ? selectedText(e).trim() : ''
    const singleLine = sel && !sel.includes('\n') && sel.length <= 120 ? sel : ''
    setFindSeed(singleLine)
    setFindOpen(true)
    if (withReplace && !readOnlyRef.current) setFindReplace(true)
    setFindFocusTick((n) => n + 1)
  }, [])

  // Mod+F opens Find in the open note (and Mod+H / ⌘⌥F opens Find & Replace when editable).
  // Capture phase ensures the open note takes priority over useNativeFeel's global Mod+F fallback
  // and prevents Windows desktop's Ctrl+H browser-shortcut blocker from swallowing Replace.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      // Never intercept shortcuts inside open modal dialogs (Settings, Spotlight, etc.).
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      const apple = isApple
      const mod = apple ? e.metaKey : e.ctrlKey
      if (!mod || e.shiftKey) return
      if (!apple && e.metaKey) return
      const isF = e.code === 'KeyF' || e.key.toLowerCase() === 'f'
      const isH = e.code === 'KeyH' || e.key.toLowerCase() === 'h'
      if (isF && !e.altKey && (!apple || !e.ctrlKey)) {
        e.preventDefault()
        openFind(false)
      } else if (
        !readOnlyRef.current &&
        ((apple && isF && e.altKey && !e.ctrlKey) || (!apple && isH && !e.altKey))
      ) {
        e.preventDefault()
        openFind(true)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [openFind])

  useImperativeHandle(
    ref,
    () => ({
      openAi: (target, action, opts) => openAi.current(target, action, opts),
      openFind: (withReplace) => openFind(withReplace),
      toggleComments: () => toggleCommentsRef.current(),
      closeComments: () => closeCommentsRef.current(),
      attachFiles: () => anyFileInput.current?.click(),
      replaceBody: (markdown, skillMeta) => {
        const e = editorRef.current
        if (!e || e.isDestroyed) return
        clearTimeout(timer.current)
        pending.current = null
        const parsed = e.markdown?.parse(markdown)
        if (!parsed) return
        const next = e.schema.nodeFromJSON(parsed)
        const lv = liveRef.current
        aiApplying.current = true
        try {
          if (lv) {
            lv.session.doc.transact(() => {
              if (skillMeta) writeSkillMeta(lv.session.doc, skillMeta)
              updateYFragment(lv.session.doc, lv.session.doc.getXmlFragment(LIVE_FIELD), next, {
                mapping: new Map(),
                isOMark: new Map(),
              })
            }, 'skill')
          } else {
            e.commands.setContent(parsed, { emitUpdate: false })
          }
          base.current = markdown
          baseById.current.set(noteRef.current.id, markdown)
          latest.current = markdown
        } finally {
          aiApplying.current = false
        }
      },
      insertDropped: (markdown, at) => {
        setDropLineY(null)
        const e = editorRef.current
        if (!e || e.isDestroyed || !markdown.trim()) return
        if (readOnlyRef.current) {
          toast(i18n.t('people.viewOnly'))
          return
        }
        const { doc } = e.state
        const view = getEditorView(e)
        // After the top-level block under the pointer, so text is never split mid-line.
        const hit = at && view ? view.posAtCoords({ left: at.x, top: at.y }) : null
        let pos = doc.content.size
        if (hit) {
          const $pos = doc.resolve(hit.pos)
          pos = $pos.depth > 0 ? $pos.after(1) : hit.pos
        }
        const last = doc.lastChild
        // An empty last line takes the drop instead of staying below it.
        if (
          !hit &&
          last &&
          last.content.size === 0 &&
          (last.type.name === 'paragraph' || (doc.childCount === 1 && last.type.name === 'heading'))
        ) {
          pos = doc.content.size - last.nodeSize
        }
        e.chain().insertContentAt(pos, markdown.trim(), { contentType: 'markdown' }).run()
        // One empty line at the end, to keep typing below what was dropped.
        const end = e.state.doc.lastChild
        if (end?.type.name !== 'paragraph' || end.content.size > 0) {
          e.chain().insertContentAt(e.state.doc.content.size, { type: 'paragraph' }).run()
        }
        e.commands.focus()
      },
      insertText: (text) => {
        const e = editorRef.current
        if (!e || e.isDestroyed) return
        if (readOnlyRef.current) {
          toast(i18n.t('people.viewOnly'))
          return
        }
        const { doc, selection } = e.state
        if (e.isFocused) {
          const before = selection.$from.parent.textBetween(0, selection.$from.parentOffset)
          const spaced = before && !/\s$/.test(before) ? ` ${text}` : text
          e.chain().focus().insertContent(spaced).run()
          return
        }
        const last = doc.lastChild
        if (last?.isTextblock && last.content.size === 0) {
          e.chain()
            .insertContentAt(doc.content.size - 1, text)
            .focus('end')
            .run()
        } else {
          e.chain()
            .insertContentAt(doc.content.size, {
              type: 'paragraph',
              content: [{ type: 'text', text }],
            })
            .focus('end')
            .run()
        }
      },
    }),
    [openFind],
  )

  // Signing in lets the web app read pages: fill in the link cards that could not load before.
  const accountPhase = useAccount((s) => s.phase)
  const prevAccountPhase = useRef(accountPhase)
  useEffect(() => {
    const prev = prevAccountPhase.current
    prevAccountPhase.current = accountPhase
    if (prev !== 'ready' && accountPhase === 'ready') {
      const view = getEditorView(editor)
      if (view) retryLinkCards(view)
    }
  }, [accountPhase, editor])

  // The assistant changes this note: the change types in where it happens. Solo, it is one step of
  // the editor (not saved again: it is stored already); in a shared note it goes into the live
  // document, so the others get it at once and nothing typed meanwhile overwrites it.
  useEffect(() => {
    if (readOnly) return
    let idle: ReturnType<typeof setTimeout> | undefined
    const awareness = () => liveRef.current?.session.awareness
    const unregister = registerOpenNote(note.id, {
      aiStarts: () => {
        clearTimeout(idle)
        const lv = liveRef.current
        lv?.session.awareness.setLocalStateField(AI_FIELD, { by: lv.user.name })
      },
      aiEnds: () => {
        clearTimeout(idle)
        // A moment longer, so the others see who wrote what they just saw appear.
        idle = setTimeout(() => awareness()?.setLocalStateField(AI_FIELD, null), 2500)
      },
      aiChanged: (after) => {
        const e = editorRef.current
        if (!e || e.isDestroyed) return false
        const parsed = e.markdown?.parse(after)
        if (!parsed) return false
        const next = e.schema.nodeFromJSON(parsed)
        const lv = liveRef.current
        if (lv) {
          const start = changedRange(e.state.doc, next)?.from
          aiApplying.current = true
          try {
            lv.session.doc.transact(() => {
              updateYFragment(lv.session.doc, lv.session.doc.getXmlFragment(LIVE_FIELD), next, {
                mapping: new Map(),
                isOMark: new Map(),
              })
            }, 'ai')
          } finally {
            aiApplying.current = false
          }
          // Stored with the note's new text at once, so it is not taken in a second time as an
          // edit made outside the editor. Skills go through `onSave` so YAML frontmatter stays intact.
          let persisted: Promise<unknown>
          if (noteRef.current.skill) {
            const md = e.getMarkdown()
            base.current = md
            latest.current = md
            persisted = callbacks.current.onSave(md, base.current)
          } else {
            persisted = lv.persist(e.getMarkdown(), { taken: true })
          }
          const view = getEditorView(e)
          if (start !== undefined && view) revealRange(view, start)
          return persisted.then(
            () => true,
            () => true,
          )
        }
        // Unsaved typing: the save merges the change in, as with any other.
        if (pending.current !== null || (savingById.current.get(noteRef.current.id) ?? 0) > 0)
          return false
        const range = changedRange(e.state.doc, next)
        base.current = after
        baseById.current.set(noteRef.current.id, after)
        latest.current = after
        if (!range) return true
        const view = getEditorView(e)
        if (!view) return false
        const tr = e.state.tr
          .replace(range.from, range.toBefore, next.slice(range.from, range.toAfter))
          .setMeta('preventUpdate', true)
          .setMeta(aiTypingKey, { start: { from: range.from, to: range.toAfter } })
        view.dispatch(tr)
        revealRange(view, range.from)
        return true
      },
    })
    return () => {
      unregister()
      clearTimeout(idle)
      awareness()?.setLocalStateField(AI_FIELD, null)
    }
  }, [note.id, readOnly])

  // In-place solo note switch (~16ms): flush the outgoing note with its own callbacks & base,
  // cache its parsed ProseMirror doc, reset undo/plugin state cleanly via `swapEditorDocument`,
  // and load the incoming note without unmounting Tiptap or its 20+ extensions.
  useLayoutEffect(() => {
    if (live || noteRef.current.id === note.id) return
    const e = editor ?? editorRef.current
    if (!e || e.isDestroyed) {
      noteRef.current = note
      callbacks.current = { onSave, onStateChange, onLeave, onRepeat }
      base.current = note.content
      baseById.current.set(note.id, note.content)
      latest.current = note.content
      return
    }

    // 1. Flush outgoing note using outgoing noteRef & callbacks before touching either ref.
    const outgoing = noteRef.current
    const outgoingCallbacks = callbacks.current
    void flush()
    flushCollapsibleLists(e)
    const outgoingValue = latest.current
    const outgoingMarkdown =
      typeof outgoingValue === 'string'
        ? outgoingValue
        : (e.markdown?.serialize(outgoingValue.toJSON()) ?? e.getMarkdown())
    leaveSnapshots.set(outgoing.id, {
      markdown: outgoingMarkdown,
      onLeave: outgoingCallbacks.onLeave,
    })
    const outgoingStartH1 =
      !readOnlyRef.current &&
      outgoing.type === 'text' &&
      !outgoing.skill &&
      !outgoingMarkdown.trim()
    setCachedDoc(outgoing.id, outgoingMarkdown, outgoingStartH1, e.schema, e.state.doc)

    // 2. Dismiss transient per-note UI without stealing focus.
    stopInlineAi.current()
    setFindOpen(false)
    setFindReplace(false)
    setMenuOpen(false)
    setBlockMenuOpen(false)
    setMenuTask(null)
    setMenuAttachment(null)
    setMenuProtected(null)
    setImageText(null)
    setViewerTarget(null)
    setAppMenu(null)
    setAppCreator(null)
    setAppSettings(null)
    setExpandedApp(null)
    setAppInsertRequest(null)
    setRepeatTask(null)
    setSelectionLink(null)
    setLinkPaste(null)
    setManualPrivacy(null)
    setMenuSelectionState(null)
    preservedMenuSelection.current = null
    setDropLineY(null)

    // 3. Switch refs & save tracking cleanly to the incoming note (honoring any in-flight save
    //    if the user bounced A → B → A before SQLite settled).
    const nextContent = inFlightMarkdown.get(note.id) ?? note.content
    const nextStartWithH1 =
      !readOnlyRef.current && note.type === 'text' && !note.skill && !nextContent.trim()
    noteRef.current = note
    callbacks.current = { onSave, onStateChange, onLeave, onRepeat }
    base.current = nextContent
    if ((savingById.current.get(note.id) ?? 0) === 0) {
      baseById.current.set(note.id, note.content)
    }
    latest.current = nextContent
    pending.current = null
    savedEdit.current = false
    failedEdit.current = false

    // 4. Swap ProseMirror state atomically from parsed-doc LRU cache or Markdown parser.
    let nextDoc = getCachedDoc(note.id, nextContent, nextStartWithH1, e.schema)
    if (!nextDoc) {
      const json = nextStartWithH1
        ? NEW_NOTE_DOC
        : (e.markdown?.parse(nextContent) ?? { type: 'doc', content: [{ type: 'paragraph' }] })
      nextDoc = e.schema.nodeFromJSON(json)
      setCachedDoc(note.id, nextContent, nextStartWithH1, e.schema, nextDoc)
    }
    plainUrls.current = collectPlainUrls(nextDoc)
    swapEditorDocument(e, nextDoc)
    getEditorDom(e)?.setAttribute('aria-label', note.title || t('common.untitled'))
    if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0
    if (nextStartWithH1) e.commands.focus('end')
  }, [editor, flush, live, note, onLeave, onRepeat, onSave, onStateChange, t])

  // Sync brought a newer version of this note: show it if there is no unsaved typing. (Live, the
  // room is the source: the stored text is what the leading device wrote from it. A change made
  // outside the editor (MCP, Telegram) comes in with a save, here at once when nothing is typed.)
  useEffect(() => {
    if (noteRef.current.id !== note.id) return
    if ((savingById.current.get(note.id) ?? 0) > 0) return
    const lv = liveRef.current
    if (lv) {
      base.current = note.content
      baseById.current.set(note.id, note.content)
      // For skills, `note.content` and `latest.current` hold only the instruction body (without
      // YAML frontmatter); never call raw `lv.persist(latest.current)` or it would strip `fixnote: skill`.
      if (noteRef.current.skill) {
        if (pending.current === null) latest.current = note.content
        return
      }
      if (
        !lv.readOnly &&
        pending.current === null &&
        typeof latest.current === 'string' &&
        note.content !== latest.current
      ) {
        const currentLatest = latest.current
        latest.current = note.content
        void lv.persist(currentLatest, { onlyIfOutside: true })
      }
      return
    }
    if (pending.current !== null || note.content === base.current) return
    base.current = note.content
    baseById.current.set(note.id, note.content)
    replaceContent(note.content)
  }, [note.content, note.id, replaceContent])

  useEffect(() => {
    const id = note.id
    mounted.set(id, (mounted.get(id) ?? 0) + 1)
    leaveSnapshots.delete(id)
    return () => {
      mounted.set(id, (mounted.get(id) ?? 1) - 1)
      if (!leaveSnapshots.has(id) && noteRef.current.id === id) {
        const value = latest.current
        const markdown =
          typeof value === 'string' ? value : editorRef.current?.markdown?.serialize(value.toJSON())
        if (markdown !== undefined) {
          leaveSnapshots.set(id, { markdown, onLeave: callbacks.current.onLeave })
        }
      }
      setTimeout(() => {
        if (mounted.get(id)) {
          leaveSnapshots.delete(id)
          return
        }
        mounted.delete(id)
        const snap = leaveSnapshots.get(id)
        leaveSnapshots.delete(id)
        if (snap) snap.onLeave?.(snap.markdown)
      }, 0)
    }
  }, [note.id])

  // Seamless solo → live handoff when a newly created note in a shared folder becomes shared
  // while the user is actively typing: capture unsaved text/doc structure, caret position, scroll
  // offset, and focus right before the solo instance unmounts, and restore them reliably into the
  // live Yjs editor (guarding across the next paint frame so WebKit/Chromium never drops focus).
  useLayoutEffect(() => {
    if (!handoffRef) return
    if (!live) {
      return () => {
        const e = editorRef.current
        if (!e || e.isDestroyed) return
        const { from, to } = e.state.selection
        const activeEl = document.activeElement
        const view = getEditorView(e)
        const domFocused = Boolean(view?.dom && activeEl && view.dom.contains(activeEl))
        const focused = Boolean(
          e.isFocused ||
            view?.hasFocus() ||
            domFocused ||
            (wasFocusedRef.current && (activeEl === document.body || activeEl === null)),
        )
        handoffRef.current = {
          noteId: noteRef.current.id,
          markdown: e.getMarkdown(),
          docJson: e.getJSON() as Record<string, unknown>,
          from,
          to,
          focused,
          scrollTop: scrollContainerRef.current?.scrollTop,
          at: Date.now(),
        }
        // When already promoted to a shared note, the live instance persists any unsaved tail
        // directly into Yjs; skip stale solo flush.
        if (noteRef.current.sharedId) {
          clearTimeout(timer.current)
          pending.current = null
        }
      }
    }
    const h = handoffRef.current
    if (
      !h ||
      h.noteId !== noteRef.current.id ||
      Date.now() - h.at > 2000 ||
      !editor ||
      editor.isDestroyed
    ) {
      if (h && (h.noteId !== noteRef.current.id || Date.now() - h.at > 2000))
        handoffRef.current = null
      if (
        live &&
        editor &&
        !editor.isDestroyed &&
        !readOnlyRef.current &&
        !noteRef.current.content.trim()
      ) {
        editor.commands.focus('end')
      }
      return
    }
    handoffRef.current = null
    const norm = (s: string) => s.replace(/\r\n?/g, '\n').trimEnd()
    const currentMd = editor.getMarkdown()
    const needsStructureSync =
      norm(currentMd) !== norm(h.markdown) || editor.state.doc.content.size < h.to
    if (needsStructureSync) {
      let next: PmNode | null = null
      if (h.docJson) {
        try {
          next = editor.schema.nodeFromJSON(h.docJson)
        } catch {
          next = null
        }
      }
      if (!next) {
        const parsed = editor.markdown?.parse(h.markdown)
        if (parsed) next = editor.schema.nodeFromJSON(parsed)
      }
      if (next) {
        aiApplying.current = true
        try {
          live.session.doc.transact(() => {
            updateYFragment(live.session.doc, live.session.doc.getXmlFragment(LIVE_FIELD), next, {
              mapping: new Map(),
              isOMark: new Map(),
            })
          }, 'handoff')
        } finally {
          aiApplying.current = false
        }
        base.current = h.markdown
        latest.current = h.markdown
        const yState = Y.encodeStateAsUpdate(live.session.doc)
        void live.persist(h.markdown, { taken: true, immediate: true, state: yState })
      }
    }
    const max = editor.state.doc.content.size
    const targetSelection = {
      from: Math.min(h.from, max),
      to: Math.min(h.to, max),
    }
    editor.commands.setTextSelection(targetSelection)
    if (h.scrollTop !== undefined && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = h.scrollTop
    }
    if (!h.focused) return
    const docAtHandoff = editor.state.doc
    getEditorView(editor)?.focus()
    const restoreFocus = () => {
      const view = getEditorView(editor)
      if (!view) return
      const activeEl = document.activeElement
      const anotherControlFocused =
        activeEl instanceof HTMLElement &&
        activeEl !== document.body &&
        !view.dom.contains(activeEl)
      if (anotherControlFocused) return
      if (editor.state.doc === docAtHandoff) {
        const clampedMax = editor.state.doc.content.size
        editor.commands.setTextSelection({
          from: Math.min(targetSelection.from, clampedMax),
          to: Math.min(targetSelection.to, clampedMax),
        })
      }
      if (!view.hasFocus()) view.focus()
      if (h.scrollTop !== undefined && scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = h.scrollTop
      }
    }
    const raf = requestAnimationFrame(restoreFocus)
    return () => cancelAnimationFrame(raf)
  }, [editor, handoffRef, live])

  useEffect(() => {
    const onHide = () => void flush()
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onHide)
      void flush()
    }
  }, [flush])

  const unprotect = async (target: ProtectedTarget) => {
    const e = editorRef.current
    if (!e || e.isDestroyed || !e.isEditable || protecting.current) return
    const plain = await loadProtectedFragment(
      target.ref,
      live?.sharedId,
      !useLlm.getState().localOnly,
    ).catch(() => null)
    if (plain === null) {
      toast.error(t('privacy.unavailable'))
      return
    }
    if (e.isDestroyed) return
    const current = protectedRangeText(e.state.doc, { from: target.from, to: target.to })
    if (current !== target.reference) return
    // Suppress automatic re-detection of the passage the user just explicitly unprotected.
    for (const hit of detectSecrets(plain)) {
      void dismissPrivacyFinding(driver, note.id, hit.kind, plain.slice(hit.from, hit.to)).catch(
        () => undefined,
      )
    }
    const lines = plain.replace(/\r\n?/g, '\n').split('\n')
    const nodes: PmNode[] = []
    const hardBreak = e.schema.nodes.hardBreak
    lines.forEach((line, i) => {
      if (i > 0 && hardBreak) nodes.push(hardBreak.create())
      if (line) nodes.push(e.schema.text(line))
    })
    const view = getEditorView(e)
    if (!view) return
    const tr = e.state.tr
      .replaceWith(target.from, target.to, nodes.length ? nodes : e.schema.text(plain))
      .setMeta('privacyReferenceChange', true)
    view.dispatch(tr)
    view.focus()
  }

  const liveEditor = getEditorDom(editor) ? editor : null

  return (
    // Clicks below the text land here and put the caret at the end, like in Bear. Done on
    // mousedown and synchronously, so a key pressed right after the click is not lost.
    // biome-ignore lint/a11y/noStaticElementInteractions: pointer convenience; the editor itself stays keyboard accessible
    <div
      ref={editorHostRef}
      className="relative min-h-[50vh] cursor-text pb-24"
      onMouseDown={(e) => {
        const view = getEditorView(editor)
        if (e.target !== e.currentTarget || !editor || !view) return
        e.preventDefault()
        editor.commands.setTextSelection(editor.state.doc.content.size)
        view.focus()
      }}
      onDragOver={(e) => {
        const view = getEditorView(editor)
        if (
          readOnly ||
          !editor ||
          !view ||
          !e.dataTransfer?.types.includes('Files') ||
          view.dragging
        ) {
          return
        }
        const host = editorHostRef.current
        if (!host) return
        const hit = view.posAtCoords({ left: e.clientX, top: e.clientY })
        if (!hit) {
          setDropLineY(null)
          return
        }
        const $pos = editor.state.doc.resolve(hit.pos)
        const afterPos = $pos.depth > 0 ? $pos.after(1) : hit.pos
        const domNode = view.nodeDOM($pos.depth > 0 ? $pos.before(1) : Math.max(0, afterPos - 1))
        const hostRect = host.getBoundingClientRect()
        if (domNode instanceof HTMLElement) {
          const r = domNode.getBoundingClientRect()
          setDropLineY(r.bottom - hostRect.top + 4)
        } else {
          const coords = view.coordsAtPos(Math.min(afterPos, editor.state.doc.content.size))
          setDropLineY(coords.bottom - hostRect.top + 4)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        setDropLineY(null)
      }}
      onDrop={() => setDropLineY(null)}
    >
      {dropLineY !== null ? (
        <div
          aria-hidden="true"
          style={{ top: dropLineY }}
          className="fixnote-external-drop-line pointer-events-none absolute inset-x-0 z-20"
        />
      ) : null}
      {liveEditor && !readOnly ? (
        <BlockHandle
          key={note.id}
          editor={liveEditor}
          hostRef={editorHostRef}
          scrollContainer={scrollContainer ?? null}
          readOnly={readOnly}
          onAskAi={(range, anchorRect) => ai.open('selection', undefined, { range, anchorRect })}
          onComment={() => comments.startDraft()}
          onMenuOpenChange={setBlockMenuOpen}
        />
      ) : null}
      <ContextMenu
        onOpenChange={(open) => {
          setMenuOpen(open)
          if (!editor || editor.isDestroyed) return
          if (!open) {
            setMenuSelection(editor, null)
            setMenuSelectionState(null)
            preservedMenuSelection.current = null
          } else {
            const { selection } = editor.state
            const saved = preservedMenuSelection.current
            const range = !selection.empty
              ? { from: selection.from, to: selection.to }
              : saved && Date.now() - saved.at < 1000
                ? clampMenuRange(saved, editor.state.doc.content.size)
                : null
            if (range) {
              if (selection.empty) editor.commands.setTextSelection(range)
              setMenuSelection(editor, range)
              setMenuSelectionState(range)
            }
          }
        }}
      >
        <ContextMenuTrigger
          asChild
          onContextMenu={(e) => {
            if (editor && !editor.isDestroyed) {
              const saved = preservedMenuSelection.current
              if (editor.state.selection.empty && saved && Date.now() - saved.at < 1000) {
                const clamped = clampMenuRange(saved, editor.state.doc.content.size)
                if (clamped) editor.commands.setTextSelection(clamped)
              }
              const { selection } = editor.state
              if (!selection.empty) {
                const range = { from: selection.from, to: selection.to }
                preservedMenuSelection.current = { ...range, at: Date.now() }
                setMenuSelection(editor, range)
                setMenuSelectionState(range)
              } else {
                setMenuSelection(editor, null)
                setMenuSelectionState(null)
              }
            }
            setMenuTask(editor && note.dailyDate ? taskAt(editor, e.clientX, e.clientY) : null)
            setMenuAttachment(editor ? attachmentAt(editor, e.target) : null)
            setMenuProtected(editor ? protectedAt(editor, e.target) : null)
          }}
        >
          <EditorContent editor={editor} />
        </ContextMenuTrigger>
        {liveEditor && menuOpen ? (
          <EditorMenu
            editor={liveEditor}
            savedSelection={menuSelection}
            readOnly={readOnly}
            onAskAi={() => ai.open('selection')}
            onLink={() => setTimeout(startLink, 0)}
            onComment={() => setTimeout(comments.startDraft, 0)}
            onInsertImage={() => fileInput.current?.click()}
            onInsertFile={() => anyFileInput.current?.click()}
            onCopyImage={(img) => copyAttachmentImageToClipboard(images.current, img.id, img.alt)}
            onPasteFiles={(files) => void insertFiles(files)}
            onProtect={() => {
              const { from, to } = liveEditor.state.selection
              setManualPrivacy({ from, to })
            }}
            onUnprotect={menuProtected ? () => void unprotect(menuProtected) : undefined}
            onPreview={
              menuAttachment?.id
                ? () => {
                    const target = {
                      id: menuAttachment.id as string,
                      name: menuAttachment.name,
                      size: menuAttachment.size || undefined,
                    }
                    setTimeout(() => setViewerTarget(target), 0)
                  }
                : undefined
            }
            onDownload={
              menuAttachment?.id && menuAttachment.kind === 'file'
                ? () =>
                    void saveAttachment(
                      images.current,
                      menuAttachment.id as string,
                      menuAttachment.name,
                    )
                : undefined
            }
            onRemove={
              menuAttachment
                ? {
                    label: t(
                      menuAttachment.kind === 'file' ? 'menu.deleteFile' : 'menu.deleteImage',
                    ),
                    run: () =>
                      liveEditor
                        .chain()
                        .focus()
                        .deleteRange({ from: menuAttachment.from, to: menuAttachment.to })
                        .run(),
                  }
                : undefined
            }
            onImageText={
              menuAttachment?.id &&
              (menuAttachment.kind === 'image'
                ? Boolean(platform.ocr)
                : isTextIndexable(attachmentKind(menuAttachment.name)))
                ? () => {
                    const id = menuAttachment.id
                    if (id) setTimeout(() => setImageText(id), 0)
                  }
                : undefined
            }
            onRepeat={
              menuTask
                ? () => {
                    const target = { ...menuTask, rule: repeatOf(liveEditor, menuTask.pos) }
                    // After the menu has closed, so the dialog gets focus.
                    setTimeout(() => setRepeatTask(target), 0)
                  }
                : undefined
            }
          />
        ) : null}
      </ContextMenu>
      {liveEditor ? (
        <NoteFindBar
          editor={liveEditor}
          open={findOpen}
          showReplace={findReplace}
          readOnly={readOnly}
          initialQuery={findSeed}
          focusTick={findFocusTick}
          portal={findPortal}
          onToggleReplace={() => setFindReplace((v) => !v)}
          onSearchAll={(q) => {
            setFindOpen(false)
            setFindReplace(false)
            useUi.getState().openSpotlight(q)
          }}
          onClose={() => {
            setFindOpen(false)
            setFindReplace(false)
          }}
        />
      ) : null}
      {liveEditor ? (
        <NoteOutline
          editor={liveEditor}
          noteId={note.id}
          portal={findPortal ?? null}
          scrollContainer={scrollContainer ?? null}
        />
      ) : null}
      {liveEditor && live ? (
        <LiveCarets editor={liveEditor} awareness={live.session.awareness} />
      ) : null}
      {imageText ? <ImageTextDialog id={imageText} onClose={() => setImageText(null)} /> : null}
      {viewerTarget ? (
        <AttachmentViewerDialog target={viewerTarget} onClose={() => setViewerTarget(null)} />
      ) : null}
      <AppContextMenu target={appMenu} onClose={() => setAppMenu(null)} />
      <AppCreatorDialog target={appCreator} onClose={() => setAppCreator(null)} />
      <AppSettingsDialog target={appSettings} onClose={() => setAppSettings(null)} />
      <AppExpandDialog target={expandedApp} onClose={() => setExpandedApp(null)} />
      <AppInsertConfirmDialog
        request={appInsertRequest}
        onClose={() => setAppInsertRequest(null)}
      />
      {editor && repeatTask && note.dailyDate ? (
        <RepeatDialog
          date={note.dailyDate}
          rule={repeatTask.rule}
          onClose={() => setRepeatTask(null)}
          onSave={(rule) => {
            setRepeatTask(null)
            if (editor.state.doc.nodeAt(repeatTask.pos)?.type.name !== 'taskItem') return
            setRepeat(editor, repeatTask.pos, rule)
            const task = noteTasks(editor.getMarkdown())[repeatTask.index]
            if (task) callbacks.current.onRepeat?.(task.text, rule)
          }}
        />
      ) : null}
      {liveEditor ? (
        <AiEditLayer
          editor={liveEditor}
          ai={ai}
          onLink={!readOnly ? startLink : undefined}
          onComment={!readOnly ? comments.startDraft : undefined}
          hideBubble={Boolean(
            menuOpen || blockMenuOpen || comments.draft || comments.activeThreadId || selectionLink,
          )}
        />
      ) : null}
      {liveEditor ? (
        <HyperlinkPopover key={note.id} editor={liveEditor} readOnly={readOnly} />
      ) : null}
      {liveEditor && !readOnly ? (
        <SelectionLinkPopover
          editor={liveEditor}
          target={selectionLink}
          onClose={() => setSelectionLink(null)}
        />
      ) : null}
      <CommentsLayer
        overviewOpen={comments.overviewOpen}
        readOnly={readOnly}
        isShared={Boolean(live)}
        currentUser={comments.currentUser}
        threads={comments.threads}
        activeThreadId={comments.activeThreadId}
        hoveredThreadId={comments.hoveredThreadId}
        unreadThreadIds={comments.unreadThreadIds}
        orphanThreadIds={comments.orphanThreadIds}
        collaborators={comments.collaborators}
        draft={comments.draft}
        getThreadAnchorRect={comments.getThreadAnchorRect}
        getDraftAnchorRect={comments.getDraftAnchorRect}
        onCloseOverview={comments.closeOverview}
        onOpenOverview={comments.openOverview}
        onClosePopover={comments.closePopover}
        onSelectThread={comments.selectThread}
        onCreateThread={comments.createThread}
        onCreateNoteThread={comments.createNoteThread}
        onCancelDraft={comments.cancelDraft}
        onReply={comments.reply}
        onSetStatus={comments.setStatus}
        onDeleteMessage={comments.deleteMessage}
      />
      {liveEditor && !readOnly ? (
        <SlashMenu
          editor={liveEditor}
          onInsertImage={() => fileInput.current?.click()}
          onInsertFile={() => anyFileInput.current?.click()}
        />
      ) : null}
      {liveEditor && !readOnly && live ? (
        <MentionMenu
          editor={liveEditor}
          collaborators={comments.collaborators}
          currentUser={comments.currentUser}
        />
      ) : null}
      {liveEditor && !readOnly ? (
        <PrivacyReview
          editor={liveEditor}
          noteId={note.id}
          shared={Boolean(live)}
          manual={manualPrivacy}
          onProtect={protect}
        />
      ) : null}
      {liveEditor && linkPaste ? (
        <LinkPasteMenu
          editor={liveEditor}
          paste={linkPaste}
          onChange={changeLinkPaste}
          onClose={closeLinkPaste}
        />
      ) : null}
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])].filter((f) =>
            f.type.startsWith('image/'),
          )
          e.currentTarget.value = ''
          if (files.length) void insertFiles(files)
        }}
      />
      <input
        ref={anyFileInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])]
          e.currentTarget.value = ''
          if (files.length) void insertFiles(files)
        }}
      />
    </div>
  )
}
