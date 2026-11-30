/**
 * The pages that also exist in Russian, by their English path — Russian is a hand-written mini-site
 * under /ru/ (src/pages/ru), not a third entry in Dict, so only these twins have a `ru` alternate.
 *
 * Base reads this map for every English and Spanish page: one line here is what makes hreflang
 * reciprocal, and the language menu only offers Русский where a Russian page actually exists.
 */
export const RU_TWINS: Record<string, string> = {
  '/': '/ru/',
  '/download/': '/ru/download/',
  '/features/mcp/': '/ru/features/mcp/',
  '/features/encryption/': '/ru/features/encryption/',
  '/vs/notion/': '/ru/vs/notion/',
}

/** The English path of a Russian page, for its own hreflang and language links. */
export const EN_TWIN: Record<string, string> = Object.fromEntries(
  Object.entries(RU_TWINS).map(([en, ru]) => [ru, en]),
)
