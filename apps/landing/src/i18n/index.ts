import { en } from './en'
import { es } from './es'
import type { Part, Tone } from './types'

export type { Part, Tone }

/** Site languages: English at the root, Spanish under /es/. */
export const LANGS = ['en', 'es'] as const
export type Lang = (typeof LANGS)[number]
export const DEFAULT_LANG: Lang = 'en'

/**
 * Russian is a hand-written mini-site under /ru/ (src/ru, src/pages/ru): six pages, its own chrome,
 * no entry in Dict. It is a language the head can advertise, not a site language, so it never has to
 * keep the whole dictionary in sync. Fold it into Lang if it ever grows into a full locale.
 */
export type AlternateLang = Lang | 'ru'
export type Alternates = Partial<Record<AlternateLang, string>>

/** Names in their own language, for the language switcher. */
export const LANG_NAMES: Record<AlternateLang, string> = {
  en: 'English',
  es: 'Español',
  ru: 'Русский',
}
export const HTML_LANG: Record<AlternateLang, string> = { en: 'en', es: 'es', ru: 'ru' }
export const OG_LOCALE: Record<Lang, string> = { en: 'en_US', es: 'es_ES' }
export const OG_LOCALE_RU = 'ru_RU'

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

const DICTS: Record<Lang, Dict> = { en, es }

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

export const isLang = (value: string | undefined): value is Lang => value === 'en' || value === 'es'
