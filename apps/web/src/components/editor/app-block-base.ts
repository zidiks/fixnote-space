import {
  APP_MAX_HEIGHT,
  APP_MIN_HEIGHT,
  type AppThemeMode,
  formatAppBlockMarkdown,
  parseAppFenceInfo,
} from '@fixnote/core'
import { type JSONContent, type MarkdownToken, mergeAttributes, Node } from '@tiptap/core'

const FENCE_OPEN = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*fixnote-app(?:[ \t]+([^\n]*))?[ \t]*(?:\r?\n|$)/

/**
 * Headless schema definition for interactive ` ```fixnote-app ` blocks. Used directly by Yjs ⇄
 * Markdown projection and extended with the sandboxed interactive `NodeView` in `app-block.ts`.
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

  markdownTokenizer: {
    name: 'fixnoteApp',
    level: 'block',
    start: (src: string) => src.search(/^[ ]{0,3}(`{3,}|~{3,})[ \t]*fixnote-app(?=[ \t\r\n]|$)/m),
    tokenize(src: string) {
      const open = FENCE_OPEN.exec(src)
      if (!open?.[1]) return undefined
      const markerChar = open[1][0] as string
      const markerLen = open[1].length
      const info = open[2] ?? ''
      const rest = src.slice(open[0].length)
      const closeRe = new RegExp(`^[ ]{0,3}${markerChar}{${markerLen},}[ \\t]*(?:\\r?\\n|$)`, 'm')
      const close = closeRe.exec(rest)
      let raw: string
      let code: string
      if (close) {
        code = rest.slice(0, close.index).replace(/\r?\n$/, '')
        raw = src.slice(0, open[0].length + close.index + close[0].length)
      } else {
        code = rest.replace(/\r?\n$/, '')
        raw = src
      }
      const meta = parseAppFenceInfo(info)
      return {
        type: 'fixnoteApp',
        raw,
        title: meta.title,
        theme: meta.theme,
        height: meta.height,
        description: meta.description,
        code,
      }
    },
  },

  parseMarkdown(token: MarkdownToken, helpers) {
    const t = token as MarkdownToken & {
      title?: string
      theme?: AppThemeMode
      height?: number | null
      description?: string
      code?: string
    }
    return helpers.createNode('fixnoteApp', {
      title: String(t.title ?? ''),
      theme: t.theme === 'custom' ? 'custom' : 'auto',
      height: typeof t.height === 'number' ? t.height : null,
      description: String(t.description ?? ''),
      code: String(t.code ?? ''),
    })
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
