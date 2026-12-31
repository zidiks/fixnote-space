import { Extension } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Editor } from '@tiptap/react'
import { getEditorView } from './editor-view'
import { projectScanText } from './privacy-scan'

function findScrollParent(el: Element | null): HTMLElement | null {
  let parent = el?.parentElement ?? null
  while (parent) {
    const { overflowY } = getComputedStyle(parent)
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') return parent
    parent = parent.parentElement
  }
  return null
}

export interface FindMatch {
  from: number
  to: number
}

export interface FindHighlightState {
  query: string
  caseSensitive: boolean
  activeIndex: number
  matches: FindMatch[]
  decorations: DecorationSet
}

export type FindHighlightMeta =
  | { query: string; caseSensitive: boolean; activeIndex?: number }
  | { activeIndex: number }
  | { clear: true }

export const findHighlightKey = new PluginKey<FindHighlightState>('fixnoteFind')

const MAX_MATCHES = 2000

/**
 * Finds all non-overlapping occurrences of `query` in `doc` using `projectScanText`, so protected
 * fragments are masked out, formatting marks are transparent, and block boundaries break matches.
 */
export function findMatchesInDoc(doc: PmNode, query: string, caseSensitive: boolean): FindMatch[] {
  if (!query) return []
  const proj = projectScanText(doc, 0, doc.content.size)
  if (!proj.text) return []
  const haystack = caseSensitive ? proj.text : proj.text.toLocaleLowerCase()
  const needle = caseSensitive ? query : query.toLocaleLowerCase()
  if (!needle) return []

  const matches: FindMatch[] = []
  let offset = 0
  while (matches.length < MAX_MATCHES) {
    const idx = haystack.indexOf(needle, offset)
    if (idx === -1) break
    const end = idx + needle.length
    const from = proj.positionAt(idx)
    const last = proj.positionAt(end - 1)
    if (from !== null && last !== null && last >= from) {
      matches.push({ from, to: last + 1 })
    }
    offset = end
  }
  return matches
}

function buildFindDecorations(
  doc: PmNode,
  matches: readonly FindMatch[],
  activeIndex: number,
): DecorationSet {
  if (!matches.length) return DecorationSet.empty
  const max = doc.content.size
  const decos: Decoration[] = []
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i]
    if (!m || m.from < 0 || m.to > max || m.from >= m.to) continue
    decos.push(
      Decoration.inline(m.from, m.to, {
        class: i === activeIndex ? 'fixnote-find-match is-active' : 'fixnote-find-match',
      }),
    )
  }
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

const EMPTY_STATE: FindHighlightState = {
  query: '',
  caseSensitive: false,
  activeIndex: 0,
  matches: [],
  decorations: DecorationSet.empty,
}

export function setFindHighlight(editor: Editor, meta: FindHighlightMeta): FindHighlightState {
  const view = getEditorView(editor)
  if (!view) return EMPTY_STATE
  view.dispatch(editor.state.tr.setMeta(findHighlightKey, meta))
  return findHighlightKey.getState(editor.state) ?? EMPTY_STATE
}

export function getFindHighlightState(editor: Editor): FindHighlightState {
  if (!getEditorView(editor)) return EMPTY_STATE
  return findHighlightKey.getState(editor.state) ?? EMPTY_STATE
}

/** Scrolls the editor scroll container so the active match is comfortably visible. */
export function scrollToFindMatch(editor: Editor, match: FindMatch | undefined) {
  const view = getEditorView(editor)
  if (!match || !view) return
  try {
    const coords = view.coordsAtPos(match.from, 1)
    const scroller = findScrollParent(view.dom)
    const sr = scroller
      ? scroller.getBoundingClientRect()
      : { top: 0, bottom: window.innerHeight, height: window.innerHeight }
    // Keep clear of the floating find bar at the top and bottom edge.
    const visTop = Math.max(sr.top, 0) + 72
    const visBottom = Math.min(sr.bottom, window.innerHeight) - 72
    if (coords.top >= visTop && coords.bottom <= visBottom) return
    if (scroller) {
      const targetTop = scroller.scrollTop + (coords.top - sr.top) - sr.height * 0.35
      scroller.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' })
    } else {
      window.scrollTo({
        top: Math.max(0, window.scrollY + coords.top - window.innerHeight * 0.35),
        behavior: 'smooth',
      })
    }
  } catch {
    // Ignore transient position errors if the document just changed.
  }
}

export const FindHighlight = Extension.create({
  name: 'findHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin<FindHighlightState>({
        key: findHighlightKey,
        state: {
          init: () => EMPTY_STATE,
          apply: (tr, prev) => {
            const meta = tr.getMeta(findHighlightKey) as FindHighlightMeta | undefined
            if (meta) {
              if ('clear' in meta) return EMPTY_STATE
              if ('query' in meta) {
                if (!meta.query) return EMPTY_STATE
                const matches = findMatchesInDoc(tr.doc, meta.query, meta.caseSensitive)
                const activeIndex = matches.length
                  ? Math.max(0, Math.min(meta.activeIndex ?? 0, matches.length - 1))
                  : 0
                return {
                  query: meta.query,
                  caseSensitive: meta.caseSensitive,
                  activeIndex,
                  matches,
                  decorations: buildFindDecorations(tr.doc, matches, activeIndex),
                }
              }
              const activeIndex = prev.matches.length
                ? ((meta.activeIndex % prev.matches.length) + prev.matches.length) %
                  prev.matches.length
                : 0
              if (activeIndex === prev.activeIndex && !tr.docChanged) return prev
              return {
                ...prev,
                activeIndex,
                decorations: buildFindDecorations(tr.doc, prev.matches, activeIndex),
              }
            }
            if (!tr.docChanged || !prev.query) return prev
            const matches = findMatchesInDoc(tr.doc, prev.query, prev.caseSensitive)
            const activeIndex = matches.length ? Math.min(prev.activeIndex, matches.length - 1) : 0
            return {
              ...prev,
              activeIndex,
              matches,
              decorations: buildFindDecorations(tr.doc, matches, activeIndex),
            }
          },
        },
        props: {
          decorations: (state) =>
            findHighlightKey.getState(state)?.decorations ?? DecorationSet.empty,
        },
      }),
    ]
  },
})
