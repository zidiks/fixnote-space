// Synthetic 1-week AI agent workflow benchmark: "Without Fixnote" vs "With Fixnote MCP".
// Runs real Fixnote Local MCP (`createServer`) + Remote MCP specs over an in-memory SQLite DB
// and models multi-turn context accumulation (both uncached and with 90% prompt-cache discount).
//
// Usage:
//   pnpm --package=gpt-tokenizer dlx node apps/mcp/scripts/bench-agent-workflow.mjs
//   pnpm --package=gpt-tokenizer dlx node apps/mcp/scripts/bench-agent-workflow.mjs --json
//   node apps/mcp/scripts/bench-agent-workflow.mjs
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = dirname(fileURLToPath(import.meta.url))
const mcpRoot = join(here, '..')
const dir = mkdtempSync(join(tmpdir(), 'fixnote-agent-bench-'))
const outFile = join(dir, 'bench-agent-workflow-runner.mjs')

try {
  await build({
    entryPoints: [join(here, 'bench-agent-workflow-runner.ts')],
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
