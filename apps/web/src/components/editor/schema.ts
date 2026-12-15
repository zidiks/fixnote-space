import type { AnyExtension } from '@tiptap/core'
import { FixnoteApp, type FixnoteAppOptions } from './app-block'
import { headlessNoteSchema, type NoteSchemaOptions } from './base-schema'
import { NoteCodeBlock } from './code-block'

export interface InteractiveNoteSchemaOptions extends NoteSchemaOptions {
  app?: Partial<FixnoteAppOptions>
}

/**
 * The extensions that make up a note's interactive editor document (nodes, marks, Markdown,
 * syntax-highlighted code blocks, and sandboxed `fixnote-app` mini-apps).
 */
export function noteSchema(opts: InteractiveNoteSchemaOptions = {}): AnyExtension[] {
  const { app, ...base } = opts
  const appExt = FixnoteApp.configure({
    requireConsent: app?.requireConsent ?? (() => Boolean(base.readOnly)),
    ...(app?.onExpand ? { onExpand: app.onExpand } : {}),
    ...(app?.onAskAi ? { onAskAi: app.onAskAi } : {}),
    ...(app?.onInsertRequest ? { onInsertRequest: app.onInsertRequest } : {}),
  })
  return headlessNoteSchema(base, NoteCodeBlock, appExt)
}
