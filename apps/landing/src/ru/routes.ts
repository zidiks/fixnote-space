import { GUIDE_PATHS } from '../data/guides'

/**
 * What exists in Russian.
 *
 * Russian is a third language for these pages, written one by one: the dict sections live in
 * ../i18n/ru, the content pages in content/{features,vs,blog}/ru. A page left out of this list has no
 * Russian copy, so links from a Russian page go to the English original instead of a 404 (linkPath in
 * lib/pages.ts). Today every page of the site is translated, so the fallback never fires — it is the
 * safety net for the next page added in English only.
 *
 * Blog posts are not listed: they carry a `translationKey`, which is what pairs the languages for
 * hreflang, and their links come from postPath.
 */
export const RU_FEATURE_SLUGS: readonly string[] = [
  'ask-your-notes',
  'ai-edits',
  'tidy-up',
  'mcp',
  'voice-notes',
  'call-summaries',
  'telegram',
  'import-export',
  'search',
  'text-in-images',
  'daily-notes',
  'folders',
  'checklists-and-tables',
  'sync',
  'shared-notes',
  'share-links',
  'encryption',
  'offline',
]
export const RU_RIVALS: readonly string[] = [
  'notion',
  'obsidian',
  'evernote',
  'apple-notes',
  'joplin',
]

/** English paths that also exist under /ru/. */
export const RU_PAGES: ReadonlySet<string> = new Set([
  '/',
  '/download/',
  '/features/',
  '/security/',
  '/spec/',
  '/setup/',
  '/privacy/',
  '/terms/',
  '/faq/',
  '/release-notes/',
  '/windows/',
  '/blog/',
  '/skills/',
  '/tools/skill-linter/',
  '/authors/vladimir/',
  ...Object.values(GUIDE_PATHS),
  ...RU_FEATURE_SLUGS.map((slug) => `/features/${slug}/`),
  ...RU_RIVALS.map((rival) => `/vs/${rival}/`),
])
