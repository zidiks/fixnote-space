import { RU_PAGES } from './routes'

/**
 * The pages that also exist in Russian, by their English path: `/` -> `/ru/`. Only these twins carry
 * a `ru` hreflang alternate, and the language menu offers Русский only on them.
 *
 * Derived from src/ru/routes.ts, so adding a Russian page is a single edit there.
 */
export const RU_TWINS: Record<string, string> = Object.fromEntries(
  [...RU_PAGES].map((path) => [path, path === '/' ? '/ru/' : `/ru${path}`]),
)

/** The English path of a Russian page, for its own hreflang and language links. */
export const EN_TWIN: Record<string, string> = Object.fromEntries(
  Object.entries(RU_TWINS).map(([en, ru]) => [ru, en]),
)
