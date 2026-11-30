import { en } from './en'
import { es } from './es'
import { ru } from './ru'
import type { Part, Tone } from './types'

export type { Part, Tone }

/**
 * Site languages: every page exists in these, English at the root and Spanish under /es/. They are
 * what hreflang alternates and the sitemap are built from.
 */
export const LANGS = ['en', 'es'] as const
/** Every language a page can be rendered in. Russian is written so far only for src/ru/routes.ts. */
export const PAGE_LANGS = ['en', 'es', 'ru'] as const
export type SiteLang = (typeof LANGS)[number]
export type Lang = (typeof PAGE_LANGS)[number]
export const DEFAULT_LANG: SiteLang = 'en'

export type AlternateLang = Lang
export type Alternates = Partial<Record<AlternateLang, string>>

/** Names in their own language, for the language switcher. */
export const LANG_NAMES: Record<AlternateLang, string> = {
  en: 'English',
  es: 'Español',
  ru: 'Русский',
}
export const HTML_LANG: Record<AlternateLang, string> = { en: 'en', es: 'es', ru: 'ru' }
export const OG_LOCALE: Record<Lang, string> = { en: 'en_US', es: 'es_ES', ru: 'ru_RU' }

export const APP_URL = 'https://app.fixnote.space/'

/** Where privacy questions and account deletion requests go: only the privacy policy names it. */
export const PRIVACY_EMAIL = 'privacy@fixnote.space'

/** Everything else: questions, help, feedback. */
export const CONTACT_EMAIL = 'info@fixnote.space'

/** Stable links on this site; public/_redirects sends them to the latest release's files. */
export const DOWNLOADS = {
  windows: '/download/windows',
  macArm: '/download/mac-arm',
  macIntel: '/download/mac-intel',
} as const

/**
 * The English copy's shape with every text widened to string: es must match it key for key,
 * so a missing translation fails the build.
 */
type Widen<T> = T extends Tone
  ? Tone
  : T extends string
    ? string
    : T extends readonly (infer U)[]
      ? [U] extends [string]
        ? string[]
        : [U] extends [Part]
          ? Part[]
          : Widen<U>[]
      : T extends object
        ? { [K in keyof T]: Widen<T[K]> }
        : T
export type Dict = Widen<typeof en>

/**
 * Russian is a full Dict like the others, but written on top of the English one: src/i18n/ru holds
 * only the strings that exist in Russian, and anything missing keeps the English text. The build
 * fails nothing; the untranslated leaks are caught by scanning the built /ru/ pages.
 */
const DICTS: Record<Lang, Dict> = { en, es, ru }

export const t = (lang: Lang): Dict => DICTS[lang]

/** A site path in the given language: English at the root, Spanish under /es/. */
export function localePath(lang: Lang, path = '/'): string {
  const clean = path.startsWith('/') ? path : `/${path}`
  return lang === DEFAULT_LANG ? clean : `/${lang}${clean}`
}

/** The language of a URL path and the path without its language prefix. */
export function splitPath(pathname: string): { lang: Lang; path: string } {
  const match = pathname.match(/^\/(ru|es)(\/.*)?$/)
  if (match) return { lang: match[1] as Lang, path: match[2] || '/' }
  return { lang: DEFAULT_LANG, path: pathname || '/' }
}

export const isLang = (value: string | undefined): value is Lang =>
  value === 'en' || value === 'es' || value === 'ru'

/** True when every page exists in this language (English and Spanish for now). */
export const isSiteLang = (value: string | undefined): value is SiteLang =>
  value === 'en' || value === 'es'
