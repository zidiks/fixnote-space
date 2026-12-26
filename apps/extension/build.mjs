/**
 * Builds the extension into dist/ (load it unpacked from there, or zip it for the stores):
 * each script is its own classic bundle (content scripts cannot be modules), then the static files
 * (manifest, options page, _locales) and the icons.
 *
 * VITE_SUPABASE_URL (from the repo's .env, like the web app) points the extension at our edge
 * function; VITE_WEB_URL at the web app where Connect is confirmed (http://localhost:5173 to try
 * it with `pnpm dev`); VITE_SITE_URL at the site that serves the social rules.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import sharp from 'sharp'
import { build } from 'vite'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '../..')
const releases = join(here, 'releases')
const pack = process.argv.includes('--package')
const version = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')).version
const inter = dirname(fileURLToPath(import.meta.resolve('@fontsource-variable/inter/index.css')))
const sidebar = readFileSync(join(root, 'apps/web/src/components/SidebarIcons.tsx'), 'utf8')

// These app components are static SVG. Inline the same paths at build time, without
// shipping React in the popup. Fail the build if a selected component becomes dynamic.
function sidebarIcon(name) {
  const component = sidebar.split(`export function ${name}(`)[1]?.split('export function ')[0]
  const svg = component
    ?.match(/<svg\b[\s\S]*?<\/svg>/)?.[0]
    .replace(' {...props}', '')
    .replaceAll('strokeLinecap', 'stroke-linecap')
    .replaceAll('strokeLinejoin', 'stroke-linejoin')
  if (!svg || svg.includes('{')) throw new Error(`Expected static SVG in SidebarIcons.${name}`)
  return svg
}

function env(name) {
  if (process.env[name]) return process.env[name]
  for (const file of ['.env', '.env.example']) {
    const path = join(root, file)
    if (!existsSync(path)) continue
    const line = readFileSync(path, 'utf8')
      .split(/\r?\n/)
      .find((l) => l.startsWith(`${name}=`))
    const value = line?.slice(name.length + 1).trim()
    if (value) return value
  }
  return undefined
}

const supabase = env('VITE_SUPABASE_URL') ?? 'https://nsteehqbmljuczxgkvae.supabase.co'
const site = env('VITE_SITE_URL') ?? 'https://fixnote.space'
const app = (env('VITE_WEB_URL') ?? 'https://app.fixnote.space').replace(/\/+$/, '')

if (
  pack &&
  (app !== 'https://app.fixnote.space' ||
    site !== 'https://fixnote.space' ||
    supabase !== 'https://nsteehqbmljuczxgkvae.supabase.co')
) {
  throw new Error(
    'Check VITE_WEB_URL, VITE_SITE_URL and VITE_SUPABASE_URL before packaging for stores.',
  )
}

function filesIn(dir) {
  const files = {}
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    files[path.slice(dir.length + 1).replaceAll('\\', '/')] = readFileSync(path)
  }
  return files
}

for (const platform of pack ? ['chromium', 'firefox', 'safari'] : ['chromium']) {
  const out = pack ? join(releases, platform) : join(here, 'dist')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })

  for (const name of ['background', 'social', 'options', 'popup']) {
    await build({
      configFile: false,
      logLevel: 'warn',
      define: {
        // Firefox exposes promise-based WebExtension methods on browser, not chrome.
        ...(platform === 'chromium' ? {} : { chrome: 'browser' }),
        __FUNCTIONS_URL__: JSON.stringify(`${supabase}/functions/v1/capture-extension`),
        __SITE_URL__: JSON.stringify(site),
        __APP_URL__: JSON.stringify(app),
      },
      build: {
        outDir: out,
        emptyOutDir: false,
        target: ['chrome123', 'firefox140', 'safari17.5'],
        lib: {
          entry: join(here, 'src', `${name}.ts`),
          // The service worker is a module (libsodium reads import.meta); content scripts and the
          // options page are classic scripts, one file each.
          formats: [name === 'background' ? 'es' : 'iife'],
          name: `fixnote_${name}`,
          fileName: () => `${name}.js`,
        },
      },
    })
  }

  cpSync(join(here, 'static'), out, { recursive: true })
  for (const file of ['popup.html', 'options.html']) {
    const path = join(out, file)
    const html = readFileSync(path, 'utf8').replace(/<!-- icon:(\w+) -->/g, (_, name) =>
      sidebarIcon(name),
    )
    writeFileSync(path, html)
  }
  cpSync(join(root, 'brand/fixnote-wordmark.svg'), join(out, 'wordmark.svg'))
  const fontCSS = readFileSync(join(inter, 'index.css'), 'utf8')
  for (const [, file] of fontCSS.matchAll(/url\(\.\/(files\/[\w-]+\.woff2)\)/g)) {
    cpSync(join(inter, file), join(out, 'fonts', file))
  }
  cpSync(join(inter, 'index.css'), join(out, 'fonts/inter.css'))
  cpSync(join(inter, 'LICENSE'), join(out, 'fonts/LICENSE.txt'))
  const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'))
  manifest.version = version
  // Pin the backend and site for this build. Retain the two X media hosts.
  manifest.host_permissions = [
    `${new URL(site).origin}/*`,
    `${new URL(supabase).origin}/*`,
    'https://pbs.twimg.com/*',
    'https://video.twimg.com/*',
  ]
  if (platform === 'chromium') manifest.minimum_chrome_version = '123'
  else {
    manifest.background = { scripts: ['background.js'], type: 'module', persistent: false }
    manifest.options_ui = { page: manifest.options_page, open_in_tab: true }
    delete manifest.options_page
  }
  if (platform === 'firefox') {
    manifest.browser_specific_settings = {
      gecko: {
        id: 'clipper@fixnote.space',
        strict_min_version: '140.0',
        data_collection_permissions: {
          required: [
            'authenticationInfo',
            'browsingActivity',
            'websiteContent',
            'personalCommunications',
            'websiteActivity',
          ],
        },
      },
      gecko_android: { strict_min_version: '142.0' },
    }
  }
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)

  // Supply actual native resolutions rather than renaming the same bitmap.
  mkdirSync(join(out, 'icons'), { recursive: true })
  for (const size of [16, 32, 48, 128]) {
    await sharp(join(root, 'apps/web/public/icon.svg'))
      .resize(size, size)
      .png()
      .toFile(join(out, 'icons', `icon-${size}.png`))
  }
  cpSync(join(root, 'apps/web/public/icon.svg'), join(out, 'icons', 'icon.svg'))
  console.log(`extension built in ${out} (confirms at ${app})`)
  if (pack)
    writeFileSync(join(releases, `fixnote-${platform}-${version}.zip`), zipSync(filesIn(out)))
}

if (pack) {
  // Minimal review sources: no .env, private application code, installed packages or build outputs.
  const files = {}
  for (const name of [
    'package.json',
    'pnpm-workspace.yaml',
    'pnpm-lock.yaml',
    'tsconfig.base.json',
    'apps/web/public/icon.svg',
    'brand/fixnote-wordmark.svg',
    'apps/web/src/components/SidebarIcons.tsx',
    'apps/extension/build.mjs',
    'packages/core/src/links/video.ts',
    'apps/extension/package.json',
    'apps/extension/tsconfig.json',
    'apps/landing/public/extension/sites.json',
  ]) {
    files[name] = readFileSync(join(root, name))
  }
  for (const folder of ['src', 'static']) {
    for (const [path, data] of Object.entries(filesIn(join(here, folder))))
      files[`apps/extension/${folder}/${path}`] = data
  }
  files['BUILD.txt'] = new TextEncoder().encode(
    'Node 22.20, Corepack, pnpm 10.33.0. No .env. From this directory:\ncorepack pnpm --filter @fixnote/extension install --frozen-lockfile\ncorepack pnpm --filter @fixnote/extension package\nCompare apps/extension/releases/firefox/ with the submitted archive.\n',
  )
  writeFileSync(join(releases, `fixnote-source-${version}.zip`), zipSync(files))
}
