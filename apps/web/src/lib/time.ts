const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
]

// Constructing Intl formatters for every visible card dominated list renders in the CPU profile.
// Only the most recently used interface language is retained; a language change rebuilds them.
let cached:
  | {
      lang: string | undefined
      relative: Intl.RelativeTimeFormat
      time: Intl.DateTimeFormat
      date: Intl.DateTimeFormat
      year: Intl.DateTimeFormat
      monthLong: Intl.DateTimeFormat
    }
  | undefined
function formatters(lang: string | undefined) {
  if (!cached || cached.lang !== lang)
    cached = {
      lang,
      relative: new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }),
      time: new Intl.DateTimeFormat(lang, { timeStyle: 'short' }),
      date: new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short' }),
      year: new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' }),
      monthLong: new Intl.DateTimeFormat(lang, { month: 'long' }),
    }
  return cached
}

/** "5 minutes ago" style, in the interface language. */
export function formatRelative(ts: number, lang: string | undefined, now = Date.now()): string {
  const rtf = formatters(lang).relative
  const diff = Math.round((ts - now) / 1000)
  for (const [unit, seconds] of UNITS) {
    if (Math.abs(diff) >= seconds) return rtf.format(Math.round(diff / seconds), unit)
  }
  return rtf.format(0, 'second')
}

const COMPACT_UNITS: Record<
  'en' | 'ru' | 'es',
  {
    now: string
    minute: string
    hour: string
    day: string
    week: string
    month: string
    year: string
  }
> = {
  en: { now: 'now', minute: 'm', hour: 'h', day: 'd', week: 'w', month: 'mo', year: 'y' },
  ru: { now: 'сейчас', minute: 'мин', hour: 'ч', day: 'д', week: 'нед', month: 'мес', year: 'г' },
  es: { now: 'ahora', minute: 'min', hour: 'h', day: 'd', week: 'sem', month: 'mes', year: 'a' },
}

/** Ultra-compact relative timestamp for tight headers: `18h` / `18 ч` / `2 нед` / `now`. */
export function formatRelativeCompact(
  ts: number,
  lang: string | undefined,
  now = Date.now(),
): string {
  const base = lang?.toLowerCase().slice(0, 2)
  const dict =
    base === 'ru' ? COMPACT_UNITS.ru : base === 'es' ? COMPACT_UNITS.es : COMPACT_UNITS.en
  const spaced = base === 'ru' || base === 'es'
  const abs = Math.abs(Math.round((ts - now) / 1000))
  for (const [unit, seconds] of UNITS) {
    if (abs >= seconds) {
      const value = Math.round(abs / seconds)
      const suffix = dict[unit as keyof typeof dict]
      return spaced ? `${value} ${suffix}` : `${value}${suffix}`
    }
  }
  return dict.now
}

/** Short date for cards: time today, day and month this year, full date otherwise. */
export function formatCardDate(ts: number, lang: string | undefined, now = new Date()): string {
  const d = new Date(ts)
  const sameYear = d.getFullYear() === now.getFullYear()
  const sameDay = sameYear && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  const f = formatters(lang)
  if (sameDay) return f.time.format(d)
  return (sameYear ? f.date : f.year).format(d)
}

/** Capitalized localized month name using the cached Intl formatter (0 allocations per section). */
export function formatMonthLong(year: number, month: number, lang: string | undefined): string {
  const name = formatters(lang).monthLong.format(new Date(year, month, 1))
  return name.charAt(0).toLocaleUpperCase(lang) + name.slice(1)
}

export function startOfDay(d = new Date()): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** Where a note falls in the list, by when it last changed (as in Apple Notes). */
export type DateGroup =
  | { kind: 'today' | 'yesterday' | 'week' | 'month' }
  | { kind: 'monthOf'; year: number; month: number }
  | { kind: 'year'; year: number }

/**
 * Today, yesterday, the previous 7 days, the previous 30 days, then each earlier month of this
 * year, then each earlier year. Calendar days in local time.
 */
export function dateGroup(ts: number, now = new Date()): DateGroup {
  const d = new Date(ts)
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000)
  if (days <= 0) return { kind: 'today' }
  if (days === 1) return { kind: 'yesterday' }
  if (days <= 7) return { kind: 'week' }
  if (days <= 30) return { kind: 'month' }
  if (d.getFullYear() === now.getFullYear()) {
    return { kind: 'monthOf', year: d.getFullYear(), month: d.getMonth() }
  }
  return { kind: 'year', year: d.getFullYear() }
}

export const dateGroupKey = (g: DateGroup): string =>
  g.kind === 'monthOf' ? `${g.year}-${g.month}` : g.kind === 'year' ? String(g.year) : g.kind
