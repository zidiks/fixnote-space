import type { Lang } from '../i18n'

/**
 * People who write the blog. A post names one in `author:`; posts without it are by
 * DEFAULT_AUTHOR. The byline shows the name and role, and search engines get the article's author
 * as a schema.org Person. Only an author with a `bio` gets a page (/authors/<id>/); without one a
 * page would be empty. Only real people, and only what they agreed to show.
 */
export interface Author {
  name: Record<Lang, string>
  /** What they do at Fixnote, e.g. "Co-founder of Fixnote". */
  role: Record<Lang, string>
  /** The page's <title>, when the byline alone is too thin for a search result. */
  metaTitle?: Record<Lang, string>
  /** The <meta name="description">, when `bio` is too long for a search result. */
  metaDescription?: Record<Lang, string>
  /** Two or three sentences: who they are and why they write about notes and privacy. */
  bio?: Record<Lang, string>
  /** A square photo in public/authors/, e.g. "/authors/name.jpg". */
  photo?: string
  /** Their own profiles elsewhere (LinkedIn, X, Habr...), for `sameAs`. */
  links?: readonly string[]
}

export const AUTHORS: Record<string, Author> = {
  vladimir: {
    name: { en: 'Vladimir', es: 'Vladimir', ru: 'Владимир' },
    role: { en: 'co-founder of Fixnote', es: 'cofundador de Fixnote', ru: 'соучредитель Fixnote' },
    metaTitle: {
      en: 'Vladimir Mironov, co-founder of Fixnote',
      es: 'Vladimir Mironov, cofundador de Fixnote',
      ru: 'Владимир Миронов, соучредитель Fixnote',
    },
    metaDescription: {
      en: 'Co-founder of Fixnote. Writes about local-first notes, end-to-end encryption, and giving AI assistants scoped access without handing over your keys.',
      es: 'Cofundador de Fixnote. Escribe sobre notas locales, cifrado de extremo a extremo y acceso controlado de la IA sin entregar tus claves.',
      ru: 'Соучредитель Fixnote. Пишет о заметках, которые живут на устройстве, о сквозном шифровании и о доступе ИИ к заметкам без передачи ключей.',
    },
    bio: {
      en: 'Co-founder of Fixnote. Writes about local-first notes, end-to-end encryption, and giving AI assistants scoped access to personal knowledge without handing over your keys.',
      es: 'Cofundador de Fixnote. Escribe sobre notas locales primero, cifrado de extremo a extremo y cómo dar a los asistentes de IA acceso controlado al conocimiento personal sin entregar tus claves.',
      ru: 'Соучредитель Fixnote. Пишет о заметках, которые живут на устройстве, о сквозном шифровании и о том, как дать ИИ доступ к личным знаниям, не отдавая ему ключи.',
    },
    links: ['https://www.linkedin.com/in/vladimir-mironov-b0152a1b9'],
  },
}

export const DEFAULT_AUTHOR: string | null = 'vladimir'

/** Authors with a page of their own. */
export const AUTHOR_PAGES = Object.entries(AUTHORS).filter(
  (e): e is [string, Author & { bio: Record<Lang, string> }] => Boolean(e[1].bio),
)

export function authorOf(id: string | undefined): { id: string; author: Author } | null {
  const key = id ?? DEFAULT_AUTHOR
  if (!key) return null
  const author = AUTHORS[key]
  if (!author) throw new Error(`Unknown blog author: ${key} (src/data/authors.ts)`)
  return { id: key, author }
}
