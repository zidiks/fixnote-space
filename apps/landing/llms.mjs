import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * llms-full.txt: the whole site as one plain-text file, for an AI that would rather read the site
 * once than crawl page by page. Every page contributes its title, description, headings and the
 * first paragraph, grouped by language. llms.txt in public/ is the short index that points here.
 */

const decode = (s) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')

/** Visible text of one element, tags stripped and whitespace collapsed. */
const text = (html) =>
  decode(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()

const LANGS = [
  { tag: 'en', dir: '', title: 'English' },
  { tag: 'es', dir: 'es', title: 'Español' },
  { tag: 'ru', dir: 'ru', title: 'Русский' },
]

function pages(root, dir) {
  const base = dir ? join(root, dir) : root
  const found = []
  const walk = (folder) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name)
      if (statSync(path).isDirectory()) {
        if (name === '_astro' || name === 'og') continue
        // The English pass walks the root, so the other languages must not come along twice.
        if (!dir && (name === 'es' || name === 'ru')) continue
        walk(path)
        continue
      }
      if (!name.endsWith('.html')) continue
      if (name === '404.html') continue
      const rel = relative(root, path).split(sep).join('/')
      const url = `/${rel.replace(/index\.html$/, '').replace(/\.html$/, '')}`
      if (url !== '/' && !url.endsWith('/')) continue
      found.push({ url, file: path })
    }
  }
  if (existsSync(base)) walk(base)
  return found.sort((a, b) => a.url.localeCompare(b.url))
}

function existsSync(path) {
  try {
    statSync(path)
    return true
  } catch {
    return false
  }
}

function entry({ url, file }) {
  const html = readFileSync(file, 'utf8')
  const title = html.match(/<title>([^<]*)<\/title>/)
  const description = html.match(/<meta name="description" content="([^"]*)"/)
  const main = html.slice(html.indexOf('<main') === -1 ? 0 : html.indexOf('<main'))
  const headings = [...main.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)]
    .map((m) => text(m[1]))
    .filter(Boolean)
    .slice(0, 12)
  const first = main.match(/<p[^>]*>([\s\S]*?)<\/p>/)
  const lead = first ? text(first[1]).slice(0, 320) : ''
  const lines = [`## ${decode(title?.[1] ?? url)}`, `URL: https://fixnote.space${url}`]
  if (description) lines.push(`Summary: ${decode(description[1])}`)
  if (lead) lines.push('', lead)
  if (headings.length) lines.push('', `Sections: ${headings.join(' · ')}`)
  return lines.join('\n')
}

export const llmsFull = {
  name: 'llms-full',
  hooks: {
    'astro:build:done': ({ dir, logger }) => {
      const root = fileURLToPath(dir)
      const parts = [
        '# Fixnote — full site text',
        '',
        '> End-to-end encrypted note-taking app for Windows, macOS and the web, with local search,',
        '> on-device voice dictation, OCR, and MCP servers that give AI assistants a private memory.',
        '> This file is every page of fixnote.space as plain text, for AI systems reading the site.',
        '',
        'Canonical site: https://fixnote.space — languages: English (root), Spanish (/es/), Russian (/ru/).',
        'Short index: https://fixnote.space/llms.txt — sitemap: https://fixnote.space/sitemap-index.xml',
        '',
      ]
      let count = 0
      for (const lang of LANGS) {
        const list = pages(root, lang.dir)
        if (!list.length) continue
        parts.push(`# ${lang.title}`, '')
        for (const page of list) {
          parts.push(entry(page), '')
          count += 1
        }
      }
      writeFileSync(join(root, 'llms-full.txt'), `${parts.join('\n').trimEnd()}\n`)
      logger.info(
        `llms-full.txt: ${count} pages, ${(parts.join('\n').length / 1024).toFixed(0)} KB`,
      )
    },
  },
}
