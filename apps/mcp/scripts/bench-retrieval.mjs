// 600-note multilingual Retrieval, Anti-Hallucination & MCP Workflow Benchmark + HTML Dashboard.
//
// Usage:
//   node apps/mcp/scripts/bench-retrieval.mjs --label baseline
//   node apps/mcp/scripts/bench-retrieval.mjs --label after-v2 --baseline baseline
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = dirname(fileURLToPath(import.meta.url))
const mcpRoot = join(here, '..')
const dir = mkdtempSync(join(tmpdir(), 'fixnote-ret-bench-build-'))
const outFile = join(dir, 'runner.mjs')

try {
  await build({
    entryPoints: [join(here, 'retrieval-bench', 'runner.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outfile: outFile,
    absWorkingDir: mcpRoot,
    external: ['node:*'],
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
