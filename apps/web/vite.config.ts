import { existsSync, readFileSync } from 'node:fs'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// Hosted builds (Cloudflare) have no .env: use the public values of .env.example unless the
// environment sets them. Variables set by the host still win.
const root = new URL('../../', import.meta.url)
if (!existsSync(new URL('.env', root))) {
  for (const line of readFileSync(new URL('.env.example', root), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^(VITE_\w+)=(.*)$/)
    if (m?.[1] && m[2] && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim()
  }
}

// The same build is served in the browser and loaded by Tauri (apps/desktop).
// TAURI_ENV_* variables are set by the Tauri CLI when it runs this config.
const tauriPlatform = process.env.TAURI_ENV_PLATFORM
const tauriDebug = !!process.env.TAURI_ENV_DEBUG

/**
 * The hosted web app loads the 26 MB ONNX runtime from a CDN (see packages/platform-web/src/ort.ts):
 * Cloudflare serves files up to 25 MiB. onnxruntime-web still references its own copy as a
 * fallback that is never used once the paths are set, so the web build leaves the file out.
 */
function dropBundledOrt(): Plugin {
  return {
    name: 'fixnote:drop-bundled-ort',
    apply: 'build',
    generateBundle(_, bundle) {
      if (tauriPlatform) return
      for (const name of Object.keys(bundle)) {
        if (/ort-wasm-simd-threaded\.asyncify-[\w-]+\.wasm$/.test(name)) delete bundle[name]
      }
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    babel({
      include: /[\\/](?:apps[\\/]web|packages[\\/](?:ui|i18n))[\\/]src[\\/].*\.[jt]sx?(?:\?|$)/,
      presets: [reactCompilerPreset()],
      // Babel's filename globs do not match Windows backslashes. Explicit parser overrides also
      // cover source-only workspace packages before Vite strips their TypeScript.
      overrides: [
        { include: /\.ts(?:\?|$)/, parserOpts: { plugins: ['typescript'] } },
        { include: /\.[jt]sx(?:\?|$)/, parserOpts: { plugins: ['typescript', 'jsx'] } },
      ],
    }),
    tailwindcss(),
    dropBundledOrt(),
  ],
  envDir: '../..',
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  // sqlite-wasm locates its .wasm via import.meta.url; pre-bundling would break that.
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es', plugins: () => [dropBundledOrt()] },
  build: {
    // WebView2 (Windows) and WKWebView (macOS 11+ / Safari 15+).
    target: tauriPlatform === 'windows' ? 'chrome110' : ['es2022', 'safari15'],
    minify: tauriDebug ? false : 'oxc',
    sourcemap: tauriDebug,
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Keep shared runtime modules (`react`, Vite's preload helper) out of lazy vendor
          // chunks so the entry never eagerly loads `vendor-pdf` or `vendor-editor` at startup.
          includeDependenciesRecursively: false,
          groups: [
            { name: 'vendor-editor', test: /node_modules[\\/](?:@tiptap|prosemirror)/ },
            { name: 'vendor-yjs', test: /node_modules[\\/](?:yjs|lib0)[\\/]/ },
            { name: 'vendor-supabase', test: /node_modules[\\/]@supabase[\\/]/ },
            { name: 'vendor-pdf', test: /node_modules[\\/]pdfjs-dist[\\/](?!.*\?url)/ },
          ],
        },
      },
    },
  },
})
