/**
 * What exists in Russian.
 *
 * Russian is a third language for the pages in this list and nothing else: the rest of the site has
 * no Russian copy, so links from a Russian page to /setup/, /security/, /privacy/ or to a feature
 * page that is not listed here point at the English original instead of a 404 (linkPath in
 * lib/pages.ts, featurePath and vsPath below).
 *
 * Adding a page is two steps: translate its content file (or its dict sections in ../i18n/ru) and
 * list its English path here.
 */
export const RU_FEATURE_SLUGS: readonly string[] = ['encryption', 'mcp']
export const RU_RIVALS: readonly string[] = ['notion']
export const RU_POSTS: readonly string[] = ['mcp-server-for-notes']

/** English paths that also exist under /ru/. */
export const RU_PAGES: ReadonlySet<string> = new Set([
  '/',
  '/download/',
  '/blog/',
  ...RU_FEATURE_SLUGS.map((slug) => `/features/${slug}/`),
  ...RU_RIVALS.map((rival) => `/vs/${rival}/`),
  ...RU_POSTS.map((slug) => `/blog/${slug}/`),
])
