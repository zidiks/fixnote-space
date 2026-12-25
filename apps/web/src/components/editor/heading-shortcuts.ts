import { isApple } from '@fixnote/ui'
import { Extension, type JSONContent } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'

const HEADING_CODES: Record<string, 1 | 2 | 3 | 4> = {
  Digit1: 1,
  Digit2: 2,
  Digit3: 3,
  Digit4: 4,
}

const headingShortcutsKey = new PluginKey('fixnoteHeadingShortcuts')

/**
 * Default heading hotkeys (`Ctrl+1/2/3/4` on Windows/Linux, `⌘1/2/3/4` on macOS) matched by
 * physical key (`KeyboardEvent.code`) so they work across any keyboard layout, plus Backspace at
 * the start of a heading turning it back into a normal paragraph (essential when new notes open on
 * an empty H1).
 */
export const HeadingShortcuts = Extension.create({
  name: 'headingShortcuts',

  addKeyboardShortcuts() {
    return {
      'Mod-1': () => this.editor.commands.toggleHeading({ level: 1 }),
      'Mod-2': () => this.editor.commands.toggleHeading({ level: 2 }),
      'Mod-3': () => this.editor.commands.toggleHeading({ level: 3 }),
      'Mod-4': () => this.editor.commands.toggleHeading({ level: 4 }),
      Backspace: () => {
        const { selection } = this.editor.state
        if (
          selection.empty &&
          selection.$from.parent.type.name === 'heading' &&
          selection.$from.parentOffset === 0
        ) {
          return this.editor.commands.setParagraph()
        }
        return false
      },
    }
  },

  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      new Plugin({
        key: headingShortcutsKey,
        props: {
          handleKeyDown: (_view, event) => {
            const mod = isApple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
            if (!mod || event.altKey || event.shiftKey) return false
            const level = HEADING_CODES[event.code]
            if (!level || !editor.isEditable) return false
            event.preventDefault()
            editor.commands.toggleHeading({ level })
            return true
          },
        },
      }),
    ]
  },
})

/** Initial document for a brand-new blank note: starts immediately on an H1 line. */
export const NEW_NOTE_DOC: JSONContent = {
  type: 'doc',
  content: [{ type: 'heading', attrs: { level: 1 } }],
}
