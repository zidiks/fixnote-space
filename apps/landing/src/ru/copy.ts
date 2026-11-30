/**
 * The Russian mini-site's own copy: the chrome every Russian page shares (navigation, footer,
 * consent) plus the links it points at. The page texts live in src/pages/ru/*.astro, next to the
 * markup they belong to.
 *
 * Russian is not a site language (src/i18n/index.ts): these pages are written by hand, not
 * translated from en.ts, so nothing here has to match Dict key for key.
 */

/** Where Russian pages live. */
export const RU = {
  home: '/ru/',
  download: '/ru/download/',
  mcp: '/ru/features/mcp/',
  encryption: '/ru/features/encryption/',
  vsNotion: '/ru/vs/notion/',
  article: '/ru/blog/mcp-notes-claude-chatgpt/',
} as const

/** English pages the Russian ones point at where no Russian copy exists yet. */
export const EN = {
  download: '/download/',
  features: '/features/',
  setup: '/setup/',
  blog: '/blog/',
  releaseNotes: '/release-notes/',
  privacy: '/privacy/',
  terms: '/terms/',
  security: '/security/',
  es: '/es/',
} as const

export const APP_URL = 'https://app.fixnote.space/'

/** The stable links served by public/_redirects, exactly as on the English pages. */
export const DOWNLOADS = {
  windows: '/download/windows',
  macArm: '/download/mac-arm',
  macIntel: '/download/mac-intel',
} as const

export const CONTACT_EMAIL = 'info@fixnote.space'

export const chrome = {
  nav: {
    label: 'Основная навигация',
    home: 'Обзор',
    mcp: 'MCP для ИИ',
    encryption: 'Шифрование',
    notion: 'Против Notion',
    download: 'Скачать',
    language: 'Язык',
  },
  footer: {
    product: 'Продукт',
    help: 'Помощь',
    legal: 'Документы',
    legalNote:
      'Юридические документы пока только на английском — это стандартная практика для сервиса, который работает в 30+ странах.',
    rights: 'Заметки, зашифрованные на вашем устройстве.',
    links: {
      overview: 'Обзор',
      mcp: 'MCP для Claude и ChatGPT',
      encryption: 'Шифрование',
      notion: 'Fixnote или Notion',
      download: 'Скачать',
      setup: 'Установка',
      blog: 'Блог (EN)',
      releaseNotes: 'Что нового (EN)',
      privacy: 'Политика конфиденциальности (EN)',
      terms: 'Условия использования (EN)',
      security: 'Как устроена защита (EN)',
    },
    languages: 'Языки',
    langEn: 'English',
    langEs: 'Español',
    langRu: 'Русский',
  },
  consent: {
    text: 'Считать статистику посещений, чтобы понимать, какие страницы полезны?',
    allow: 'Разрешить',
    deny: 'Только необходимое',
    cookies: 'Cookies',
  },
  cta: {
    download: 'Скачать Fixnote',
    browser: 'Открыть в браузере',
    freeNote: 'Бесплатно, без аккаунта',
  },
} as const
