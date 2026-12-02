import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import sitemap from '@astrojs/sitemap'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'astro/config'
import { indexNow } from './indexnow.mjs'
import { llmsFull } from './llms.mjs'
import { ogCards } from './og.mjs'

/**
 * Cloudflare serves the nearest 404.html for a missing page, so /ru/… gets the Russian one. Astro
 * writes the translated 404 pages as /ru/404/index.html; move them to /ru/404.html.
 */
const localized404 = {
  name: 'localized-404',
  hooks: {
    'astro:build:done': ({ dir }) => {
      for (const lang of ['es', 'ru']) {
        const folder = fileURLToPath(new URL(`${lang}/404/`, dir))
        if (!existsSync(`${folder}index.html`)) continue
        renameSync(`${folder}index.html`, fileURLToPath(new URL(`${lang}/404.html`, dir)))
        rmdirSync(folder)
      }
    },
  },
}

/**
 * A page asked for without its trailing slash (/ru, /features/voice-notes) gets a permanent
 * redirect. Cloudflare's own trailing-slash handling answers 307, which search engines treat as
 * temporary; an exact rule in _redirects runs first and does not match the URL with the slash.
 * The rules go at the top of the file: Cloudflare counts every rule after the first splat or
 * placeholder (`/en/*`) as dynamic, and allows only 100 of those (2,000 static).
 */
const slashRedirects = {
  name: 'slash-redirects',
  hooks: {
    'astro:build:done': ({ dir }) => {
      const root = fileURLToPath(dir)
      const lines = []
      const walk = (folder) => {
        for (const name of readdirSync(folder)) {
          const p = join(folder, name)
          if (!statSync(p).isDirectory()) continue
          if (existsSync(join(p, 'index.html'))) {
            const path = `/${relative(root, p).split(sep).join('/')}`
            lines.push(`${path} ${path}/ 301`)
          }
          walk(p)
        }
      }
      walk(root)
      const file = join(root, '_redirects')
      const rest = readFileSync(file, 'utf8')
      writeFileSync(
        file,
        `# Pages without the trailing slash (slashRedirects in astro.config.mjs).\n${lines.sort().join('\n')}\n\n${rest}`,
      )
    },
  },
}

// Static site for fixnote.space: every page is prebuilt HTML with almost no JavaScript, so it
// renders fast (Core Web Vitals) and search engines read it as is. English is served at the
// root and Spanish under /es/.
export default defineConfig({
  site: 'https://fixnote.space',
  trailingSlash: 'always',
  build: {
    format: 'directory',
    // Externalize shared stylesheets so every page does not re-inline 100+ KB of CSS.
    inlineStylesheets: 'auto',
  },
  i18n: {
    defaultLocale: 'en',
    locales: ['en', 'es'],
    routing: { prefixDefaultLocale: false },
  },
  integrations: [
    sitemap({
      filter: (page) => !/\/404\/?$/.test(page) && !/\.css$/.test(page),
      i18n: {
        defaultLocale: 'en',
        locales: { en: 'en', es: 'es', ru: 'ru' },
      },
    }),
    localized404,
    slashRedirects,
    ogCards,
    llmsFull,
    // Last: it hashes the finished pages.
    indexNow,
  ],
  vite: { plugins: [tailwindcss()] },
})
