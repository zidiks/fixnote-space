import {
  APP_MAX_HEIGHT,
  APP_MIN_HEIGHT,
  type AppThemeMode,
  appFenceMarker,
  formatAppBlockMarkdown,
  isAppFenceLanguage,
  parseAppFenceInfo,
} from '@fixnote/core'
import { type JSONContent, mergeAttributes, Node } from '@tiptap/core'
import CodeBlock from '@tiptap/extension-code-block'

function codeBlockText(node: JSONContent): string {
  if (!Array.isArray(node.content)) return ''
  return node.content.map((c) => (typeof c.text === 'string' ? c.text : '')).join('')
}

/**
 * Backward-compatible `codeBlock` extension used by both headless projection and the live editor.
 *
 * Interactive `fixnote-app` widgets are stored as standard `codeBlock` nodes in ProseMirror/Yjs
 * (`language = 'fixnote-app title="…"'`) so older Fixnote versions opening a shared folder never
 * crash or delete unknown Yjs node types — they safely render and preserve them as code blocks.
 */
export const CompatCodeBlock = CodeBlock.extend({
  priority: 200,

  renderMarkdown(node: JSONContent) {
    const lang = typeof node.attrs?.language === 'string' ? node.attrs.language : ''
    const code = codeBlockText(node)
    if (isAppFenceLanguage(lang)) {
      return formatAppBlockMarkdown(parseAppFenceInfo(lang), code)
    }
    const body = code.replace(/\r\n?/g, '\n')
    const fence = appFenceMarker(body)
    return body ? `${fence}${lang}\n${body}\n${fence}` : `${fence}${lang}\n${fence}`
  },
})

/**
 * Legacy schema definition for pre-existing Yjs documents that still contain a `fixnoteApp` node.
 * Intentionally has no `markdownTokenizer` so all new Markdown parses create backward-compatible
 * `codeBlock` nodes instead.
 */
export const FixnoteAppBase = Node.create({
  name: 'fixnoteApp',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  priority: 250,

  addAttributes() {
    return {
      title: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-app-title') ?? '',
      },
      theme: {
        default: 'auto' as AppThemeMode,
        parseHTML: (el) => (el.getAttribute('data-app-theme') === 'custom' ? 'custom' : 'auto'),
      },
      height: {
        default: null as number | null,
        parseHTML: (el) => {
          const raw = el.getAttribute('data-app-height')
          const n = raw ? Number(raw) : Number.NaN
          return Number.isFinite(n) && n >= APP_MIN_HEIGHT
            ? Math.round(Math.min(APP_MAX_HEIGHT, n))
            : null
        },
      },
      description: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-app-description') ?? '',
      },
      code: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-app-code') ?? el.textContent ?? '',
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-fixnote-app]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-fixnote-app': '',
        'data-app-title': String(node.attrs.title ?? ''),
        'data-app-theme': node.attrs.theme === 'custom' ? 'custom' : 'auto',
        ...(node.attrs.height ? { 'data-app-height': String(node.attrs.height) } : {}),
        ...(node.attrs.description
          ? { 'data-app-description': String(node.attrs.description) }
          : {}),
        'data-app-code': String(node.attrs.code ?? ''),
      }),
      String(node.attrs.title ?? 'Interactive app'),
    ]
  },

  renderMarkdown(node: JSONContent) {
    const attrs = node.attrs ?? {}
    return formatAppBlockMarkdown(
      {
        title: String(attrs.title ?? ''),
        theme: attrs.theme === 'custom' ? 'custom' : 'auto',
        height: typeof attrs.height === 'number' ? attrs.height : null,
        description: String(attrs.description ?? ''),
      },
      String(attrs.code ?? ''),
    )
  },
})
