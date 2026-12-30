// Injects PostHog chunk IDs into built web/desktop assets, uploads hidden source maps to
// PostHog EU (project 381138), and removes `.map` files from `apps/web/dist` so they are never
// shipped publicly or bundled into desktop installers.
//
// Env:
//   POSTHOG_CLI_TOKEN  Personal API key with Error Tracking Write scope (required to upload)
//   POSTHOG_CLI_ENV_ID PostHog project ID (defaults to 381138)
//   POSTHOG_CLI_HOST   PostHog host (defaults to https://eu.posthog.com)
//
// Usage:
//   node scripts/upload-sourcemaps.mjs [--if-configured] [--dir apps/web/dist]
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const args = process.argv.slice(2)
const ifConfigured = args.includes('--if-configured')
const dirFlag = args.indexOf('--dir')
const repoRoot = resolve(import.meta.dirname, '..')
const distDir = resolve(
  repoRoot,
  dirFlag >= 0 && args[dirFlag + 1] ? args[dirFlag + 1] : 'apps/web/dist',
)
const stashRoot = resolve(distDir, '..', '.sourcemaps')

function listMaps(dir, acc = []) {
  if (!existsSync(dir)) return acc
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) listMaps(full, acc)
    else if (entry.isFile() && entry.name.endsWith('.map')) acc.push(full)
  }
  return acc
}

function stashRemainingMaps() {
  const maps = listMaps(distDir)
  if (!maps.length) return 0
  rmSync(stashRoot, { recursive: true, force: true })
  for (const file of maps) {
    const dest = join(stashRoot, relative(distDir, file))
    mkdirSync(dirname(dest), { recursive: true })
    renameSync(file, dest)
  }
  return maps.length
}

const token = process.env.POSTHOG_CLI_TOKEN?.trim()
if (!token) {
  stashRemainingMaps()
  if (ifConfigured) process.exit(0)
  console.error('POSTHOG_CLI_TOKEN is required to upload source maps to PostHog.')
  process.exit(1)
}

const maps = listMaps(distDir)
if (!maps.length) {
  console.log('[sourcemaps] no .map files found in', distDir)
  process.exit(0)
}

const releasesPath = resolve(repoRoot, 'packages/i18n/src/releases.json')
const releases = JSON.parse(readFileSync(releasesPath, 'utf8'))
const version =
  process.env.POSTHOG_RELEASE_VERSION?.trim().replace(/^v/, '') || releases[0]?.version || '0.0.0'
const envId = process.env.POSTHOG_CLI_ENV_ID?.trim() || '381138'
const host = process.env.POSTHOG_CLI_HOST?.trim() || 'https://eu.posthog.com'
const project = process.env.TAURI_ENV_PLATFORM
  ? `fixnote-desktop-${process.env.TAURI_ENV_PLATFORM}`
  : 'fixnote-web'

const cliEnv = {
  ...process.env,
  POSTHOG_CLI_TOKEN: token,
  POSTHOG_CLI_ENV_ID: envId,
  POSTHOG_CLI_HOST: host,
}

function runCli(cliArgs) {
  const fullArgs = ['--yes', '@posthog/cli', ...cliArgs]
  const res =
    process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npx', ...fullArgs], {
          stdio: 'inherit',
          env: cliEnv,
        })
      : spawnSync('npx', fullArgs, { stdio: 'inherit', env: cliEnv })
  if (res.error) throw res.error
  if (res.status !== 0) {
    throw new Error(`@posthog/cli ${cliArgs.join(' ')} exited with code ${res.status}`)
  }
}

try {
  console.log(
    `[sourcemaps] injecting & uploading ${maps.length} map(s) for ${project}@${version} -> ${host} (project ${envId})`,
  )
  runCli([
    'sourcemap',
    'inject',
    '--directory',
    distDir,
    '--project',
    project,
    '--version',
    version,
  ])
  runCli(['sourcemap', 'upload', '--directory', distDir, '--delete-after'])
} finally {
  // Never leave `.map` files in `dist/` even if upload fails.
  const leftover = stashRemainingMaps()
  if (leftover > 0) {
    console.log(`[sourcemaps] stashed ${leftover} remaining .map file(s) outside dist`)
  }
}
