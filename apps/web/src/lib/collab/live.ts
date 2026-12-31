import {
  CollabSession,
  type NoteRevisionSource,
  noteKeyBytes,
  type ProtectionChange,
} from '@fixnote/core'
import * as Y from 'yjs'
import { requestSync, sharedContext } from '../account/account'
import { assignColors, colorFor, type LiveUser } from './people'

/** How long typing in a shared note pauses before its server copy is saved. */
const SAVE_PAUSE = 1500

/** A shared note open in the editor: its live room, and how this person shows up to the others. */
export interface LiveEditing {
  session: CollabSession
  user: LiveUser
  sharedId: string
  /** A viewer: sees others' edits, cannot edit. */
  readOnly: boolean
  /**
   * Stores the document and the Markdown the editor shows for it (into the note too), and asks
   * sync to send it. An edit made to the note outside the editor meanwhile (MCP, Telegram) comes
   * into the document. `taken`: the editor already shows the note's text (the assistant's change).
   * `state`: optional Yjs snapshot captured synchronously alongside `markdown`.
   */
  persist(
    markdown: string,
    opts?: {
      taken?: boolean
      onlyIfOutside?: boolean
      immediate?: boolean
      state?: Uint8Array
      historySource?: NoteRevisionSource
    },
  ): Promise<void>
  persistProtection(
    markdown: string,
    state: Uint8Array,
    base: string,
    protect: ProtectionChange,
  ): Promise<void>
  /**
   * Takes in the stored document after sync brought the server's copy. A viewer cannot ask the
   * room for what it missed (it may not send), so this is how it catches up; for editors it is a
   * harmless merge.
   */
  refresh(): Promise<void>
  /** Closes the live session and schedules Y.Doc destruction after any in-flight unmount flush. */
  close(): void
}

/** The Yjs field the editor content lives in. */
export const LIVE_FIELD = 'default'

/**
 * Opens a shared note for editing: its document as stored on this device, joined to the note's
 * live room so edits show as they are typed. Null when signed out or when the note is not shared
 * with this account (any more).
 */
export async function openShared(sharedId: string, isSkill = false): Promise<LiveEditing | null> {
  const ctx = sharedContext()
  if (!ctx) return null
  const stored = await ctx.shared.doc(sharedId)
  // Wait for the canonical Yjs state before starting a live session so a solo→live handoff never
  // seeds a second independent Y.Doc alongside another device's initial upload.
  if (!stored?.state) return null
  const doc = new Y.Doc()
  Y.applyUpdate(doc, stored.state)
  const readOnly =
    stored.role === 'view' || (isSkill && stored.role === 'edit' && Boolean(stored.folderSharedId))
  const session = new CollabSession({
    key: noteKeyBytes(stored.noteKey),
    roomId: sharedId,
    transport: ctx.backend.collab(sharedId),
    doc,
    listenOnly: readOnly,
    // Keep the Y.Doc readable for an in-flight unmount flush from NoteEditor after NoteView's
    // effect cleanup closes the room transport.
    destroyDoc: false,
  })
  const user: LiveUser = {
    name: ctx.email.split('@')[0] || ctx.email,
    email: ctx.email,
    id: ctx.userId,
    color: colorFor(ctx.userId),
    role: stored.role,
  }
  session.awareness.setLocalStateField('user', user)
  // No two people in the note share a colour: when someone comes or goes, everyone recomputes the
  // same assignment and takes their own colour from it (carets and avatars follow).
  const recolor = () => {
    const ids = [...session.awareness.getStates().values()]
      .map((s) => (s as { user?: Partial<LiveUser> }).user?.id)
      .filter((id): id is string => Boolean(id))
    const color = assignColors(ids).get(user.id) ?? user.color
    if (color === user.color) return
    user.color = color
    session.awareness.setLocalStateField('user', { ...user })
  }
  session.awareness.on('change', recolor)
  // Open immediately from this device's stored state instead of blocking on a 1.2s peer timeout:
  // if another person is in the room, their HELLO/UPDATE arrives live and merges smoothly.
  return {
    session,
    user,
    sharedId,
    readOnly,
    persist: async (markdown, opts) => {
      const snapshot = opts?.state ?? Y.encodeStateAsUpdate(doc)
      const outside = await ctx.shared.saveDoc(sharedId, snapshot, markdown, {
        ...opts,
        historyAuthor: ctx.email,
      })
      if (outside && !doc.isDestroyed) Y.applyUpdate(doc, outside, 'stored')
      if (opts?.onlyIfOutside && !outside) return
      // People in the note get each keystroke live; the server copy can wait for a short pause
      // unless an immediate sync was requested (e.g. a new comment with notifications).
      requestSync(opts?.immediate ? 150 : SAVE_PAUSE)
    },
    persistProtection: async (markdown, state, base, protect) => {
      await ctx.shared.saveDoc(sharedId, state, markdown, { taken: true, base, protect })
      // Apply only after the vault and note are durable. This update contains references only.
      if (!doc.isDestroyed) Y.applyUpdate(doc, state, 'privacy')
      requestSync(150)
    },
    refresh: async () => {
      const now = await ctx.shared.doc(sharedId)
      if (now?.state && !doc.isDestroyed) session.applyExternal(now.state)
    },
    close: () => {
      session.awareness.off('change', recolor)
      session.destroy()
      setTimeout(() => {
        if (!doc.isDestroyed) doc.destroy()
      }, 1000)
    },
  }
}
