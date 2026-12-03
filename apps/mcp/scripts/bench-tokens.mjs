// Synthetic MCP token & context benchmark for Fixnote.
// Bundles and runs `bench-tokens-runner.ts` against the real local MCP server, remote MCP tool
// specs, and an in-memory SQLite database.
//
// Usage:
//   node apps/mcp/scripts/bench-tokens.mjs
//   pnpm --package=gpt-tokenizer dlx node apps/mcp/scripts/bench-tokens.mjs
//   pnpm --package=gpt-tokenizer dlx node apps/mcp/scripts/bench-tokens.mjs --json
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = dirname(fileURLToPath(import.meta.url))
const mcpRoot = join(here, '..')
const dir = mkdtempSync(join(tmpdir(), 'fixnote-mcp-bench-'))
const outFile = join(dir, 'bench-tokens-runner.mjs')

try {
  await build({
    entryPoints: [join(here, 'bench-tokens-runner.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outfile: outFile,
    absWorkingDir: mcpRoot,
    external: ['node:*', 'gpt-tokenizer'],
    banner: {
      js: "const __emit = process.emitWarning; process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : __emit.call(process, w, ...a));",
    },
    logLevel: 'warning',
  })

  execFileSync(process.execPath, [outFile, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: process.env,
  })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
