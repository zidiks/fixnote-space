import type { Dict } from '..'
import { en } from '../en'
import { chrome } from './chrome'
import { landing } from './landing'
import { mock } from './mock'
import { pages } from './pages'
import { tables } from './tables'

/**
 * Russian copy for the six pages that exist so far (src/ru/routes.ts).
 *
 * The site is English-first: this file merges Russian strings over the English dictionary, so a page
 * that asks for a key nobody has translated yet renders the English sentence instead of failing the
 * build. The pieces live in ./chrome, ./landing and ./mock; a missing file or key shows up as Latin
 * text on the built /ru/ pages, which is how the gaps are found.
 *
 * Everything outside those six pages — /setup/, /security/, /privacy/, the other feature and
 * comparison pages, the blog index beyond one article — does not exist in Russian, and links to it
 * from a Russian page keep pointing at the English original (linkPath in lib/pages.ts).
 */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json }

/** Russian over English: arrays replace whole (their length is part of the copy), objects merge. */
function overlay(base: Json, extra: Json): Json {
  if (Array.isArray(base) || Array.isArray(extra)) return extra ?? base
  if (base && extra && typeof base === 'object' && typeof extra === 'object') {
    const out: { [key: string]: Json } = { ...(base as { [key: string]: Json }) }
    for (const [key, value] of Object.entries(extra as { [key: string]: Json })) {
      const current = out[key]
      out[key] = current === undefined ? value : overlay(current, value)
    }
    return out
  }
  return extra ?? base
}

export const ru = overlay(
  en as unknown as Json,
  {
    ...pages,
    ...landing,
    ...mock,
    ...tables,
    ...chrome,
  } as unknown as Json,
) as unknown as Dict
