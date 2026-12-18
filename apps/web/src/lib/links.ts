import {
  cleanUrl,
  type ExtractedPageInfo,
  extractPageInfo,
  hasLinkPageText,
  type LinkPreview,
  type LinkPreviews,
  linkDescriptionOf,
  linkHost,
  linkUrlOf,
  type NotesRepo,
  normalizeUrl,
  type PageFetcher,
  updateLinkMarkdown,
} from '@fixnote/core'
import { useCallback } from 'react'
import { fetchPageViaServer, useAccount } from './account/account'
import { useLlm } from './assistant/llm'
import { useDb } from './db'
import { platform } from './platform'

/**
 * Who reads pages for link cards: the desktop app itself, or on the web our `unfurl` function
 * for a signed-in user. Null means "no cards now" (local-only mode or signed out on web);
 * nothing is recorded, so cards appear once allowed.
 */
export function linkFetcher(): PageFetcher | null {
  if (useLlm.getState().localOnly) return null
  if (platform.fetchPage) return platform.fetchPage
  if (useAccount.getState().phase !== 'ready') return null
  return async (url, opts) => {
    const page = await fetchPageViaServer(url, opts)
    if (!page) throw new Error('signed out')
    return page
  }
}

/** Loads (and caches) the preview of a link. */
export function useLoadPreview(): (url: string) => Promise<LinkPreview | null> {
  const { links } = useDb()
  return useCallback((url) => links.get(url, linkFetcher()), [links])
}

/**
 * Fetches rich page metadata + concise readable page info (`includeBody: true`) for bookmark
 * enrichment and semantic indexing. Returns null when offline, blocked, or in local-only mode.
 */
export async function fetchLinkPageInfo(url: string): Promise<ExtractedPageInfo | null> {
  const fetcher = linkFetcher()
  if (!fetcher) return null
  try {
    const page = await fetcher(url, { includeBody: true })
    return extractPageInfo(url, page)
  } catch {
    return null
  }
}

const enrichTokens = new Map<string, number>()

/**
 * Quietly fetches a saved link's title, description, and readable page text under the hood after
 * adding or editing a bookmark so both FTS5 and semantic search immediately understand what the
 * page is about — without blocking the UI or overwriting anything the user typed themselves.
 */
export function enrichLinkNoteInBackground(opts: {
  noteId: string
  url: string
  repo: NotesRepo
  links: LinkPreviews
  invalidate: () => Promise<unknown>
  pageTextLabel: string
  /** URL just changed: replace stale page text and untouched auto-filled fields. */
  urlChanged?: boolean
  /** Title before URL change, used to detect whether the user customized it. */
  previousTitle?: string
  /** Description before URL change, used to detect whether the user customized it. */
  previousDescription?: string
}): void {
  const fetcher = linkFetcher()
  if (!fetcher) return

  const token = (enrichTokens.get(opts.noteId) ?? 0) + 1
  enrichTokens.set(opts.noteId, token)

  void (async () => {
    try {
      const info = await fetchLinkPageInfo(opts.url)
      if (!info) return
      if (enrichTokens.get(opts.noteId) !== token) return

      // Warm the link_previews cache too so inline cards / web fallback reuse it without refetching.
      void opts.links.get(opts.url, fetcher).catch(() => undefined)

      const full = await opts.repo.getNote(opts.noteId)
      if (!full || full.readOnly) return
      if (enrichTokens.get(opts.noteId) !== token) return

      const currentUrl = linkUrlOf(full.content)
      if (!currentUrl || normalizeUrl(currentUrl) !== normalizeUrl(opts.url)) return

      const host = linkHost(currentUrl)
      const cleaned = cleanUrl(currentUrl)
      const currentTitle = full.title.trim()
      const currentDesc = linkDescriptionOf(full.content).trim()

      const titleIsGeneric =
        !currentTitle ||
        currentTitle.toLowerCase() === host.toLowerCase() ||
        currentTitle === currentUrl ||
        currentTitle === cleaned ||
        (Boolean(opts.urlChanged) &&
          Boolean(opts.previousTitle) &&
          currentTitle === opts.previousTitle?.trim())

      const descCanAutofill =
        !currentDesc ||
        (Boolean(opts.urlChanged) &&
          Boolean(opts.previousDescription) &&
          currentDesc === opts.previousDescription?.trim())

      const nextTitle =
        titleIsGeneric && info.preview.title?.trim() ? info.preview.title.trim() : currentTitle
      const nextDesc =
        descCanAutofill && info.preview.description?.trim()
          ? info.preview.description.trim()
          : currentDesc
      const shouldWritePageText =
        Boolean(info.pageText) && (Boolean(opts.urlChanged) || !hasLinkPageText(full.content))

      if (nextTitle === currentTitle && nextDesc === currentDesc && !shouldWritePageText) {
        return
      }

      const nextMd = updateLinkMarkdown(full.content, {
        title: nextTitle || host || currentUrl,
        url: currentUrl,
        description: nextDesc,
        ...(shouldWritePageText
          ? { pageText: info.pageText, pageTextLabel: opts.pageTextLabel }
          : {}),
      })
      if (nextMd === full.content) return

      await opts.repo.updateContent(opts.noteId, nextMd, { base: full.content })
      await opts.invalidate()
    } catch {
      // Best-effort background enrichment; never interrupt the user on transient fetch failures.
    } finally {
      if (enrichTokens.get(opts.noteId) === token) enrichTokens.delete(opts.noteId)
    }
  })()
}
