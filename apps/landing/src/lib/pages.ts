import { type CollectionEntry, getCollection } from 'astro:content'
import { RIVALS, type Rival } from '../data/apps'
import { FEATURE_SLUGS, type FeatureSlug } from '../data/features'
import { isLang, LANGS, type Lang, localePath } from '../i18n'
import { RU_FEATURE_SLUGS, RU_PAGES, RU_RIVALS } from '../ru/routes'

export type Feature = CollectionEntry<'features'>
export type Vs = CollectionEntry<'vs'>

/** The language and slug of a feature or comparison page, from its path `<lang>/<slug>`. */
function split(id: string): { lang: Lang; slug: string } {
  const [lang, slug] = id.split('/')
  if (!isLang(lang) || !slug) throw new Error(`Page outside a language folder: ${id}`)
  return { lang, slug }
}

/**
 * Every feature page of one language in the order of src/data/features.ts. A slug missing in a site
 * language, or a file with no slug in the list, fails the build: English and Spanish must stay in
 * step. Russian is partial on purpose — it returns only the pages that were written.
 */
export async function getFeatures(lang: Lang): Promise<{ slug: FeatureSlug; entry: Feature }[]> {
  const all = await getCollection('features')
  for (const l of LANGS) {
    const slugs = all.filter((e) => split(e.id).lang === l).map((e) => split(e.id).slug)
    const missing = FEATURE_SLUGS.filter((s) => !slugs.includes(s))
    const extra = slugs.filter((s) => !(FEATURE_SLUGS as string[]).includes(s))
    if (missing.length || extra.length)
      throw new Error(
        `Feature pages in ${l}: missing ${missing.join(', ')}; unknown ${extra.join(', ')}`,
      )
  }
  const slugs = FEATURE_SLUGS.filter((slug) => lang !== 'ru' || RU_FEATURE_SLUGS.includes(slug))
  return slugs.map((slug) => {
    const entry = all.find((e) => e.id === `${lang}/${slug}`)
    if (!entry) throw new Error(`No feature page ${lang}/${slug}`)
    return { slug, entry }
  })
}

/** Every comparison page of one language, in the order of src/data/apps.ts. Russian is partial. */
export async function getComparisons(lang: Lang): Promise<{ rival: Rival; entry: Vs }[]> {
  const all = await getCollection('vs')
  for (const l of LANGS) {
    const slugs = all.filter((e) => split(e.id).lang === l).map((e) => split(e.id).slug)
    const missing = RIVALS.filter((s) => !slugs.includes(s))
    if (missing.length) throw new Error(`Comparison pages in ${l}: missing ${missing.join(', ')}`)
  }
  return RIVALS.filter((rival) => lang !== 'ru' || RU_RIVALS.includes(rival)).map((rival) => {
    const entry = all.find((e) => e.id === `${lang}/${rival}`)
    if (!entry) throw new Error(`No comparison page ${lang}/${rival}`)
    return { rival, entry }
  })
}

/**
 * A link to a page in the page's own language. Russian exists only for src/ru/routes.ts, so every
 * other link from a Russian page goes to the English original rather than a 404.
 */
export const linkPath = (lang: Lang, path: string): string => {
  const clean = path.startsWith('/') ? path : `/${path}`
  if (lang !== 'ru') return localePath(lang, clean)

  // An anchor or query is not part of the page identity: '/#pricing' is the Russian home page with
  // that anchor, not a missing page. Looking it up whole sent the header links to English.
  const cut = clean.search(/[?#]/)
  const pathname = cut === -1 ? clean : clean.slice(0, cut)
  if (!RU_PAGES.has(pathname)) return clean
  return `${localePath('ru', pathname)}${cut === -1 ? '' : clean.slice(cut)}`
}

/**
 * The entries for a "more pages" list: the page's own language where it is written, otherwise the
 * English one. Russian keeps the same length of list as English instead of losing items to a
 * partial translation, and every link still resolves (linkPath sends the missing ones to English).
 */
export async function featuresFor(
  lang: Lang,
  exclude?: string,
): Promise<{ slug: FeatureSlug; entry: Feature }[]> {
  const all = await getCollection('features')
  return FEATURE_SLUGS.map((slug) => {
    const entry =
      all.find((e) => e.id === `${lang}/${slug}`) ?? all.find((e) => e.id === `en/${slug}`)
    if (!entry) throw new Error(`No feature page for ${slug}`)
    return { slug, entry }
  }).filter((x) => x.slug !== exclude)
}

export async function comparisonsFor(
  lang: Lang,
  exclude?: string,
): Promise<{ rival: Rival; entry: Vs }[]> {
  const all = await getCollection('vs')
  return RIVALS.map((rival) => {
    const entry =
      all.find((e) => e.id === `${lang}/${rival}`) ?? all.find((e) => e.id === `en/${rival}`)
    if (!entry) throw new Error(`No comparison page for ${rival}`)
    return { rival, entry }
  }).filter((x) => x.rival !== exclude)
}

export const featurePath = (lang: Lang, slug: string): string =>
  linkPath(lang, `/features/${slug}/`)
export const vsPath = (lang: Lang, rival: string): string => linkPath(lang, `/vs/${rival}/`)

/** "{name}" and "{price}" in a sentence from the i18n files. */
export const fill = (text: string, values: Record<string, string>): string =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? `{${key}}`)
