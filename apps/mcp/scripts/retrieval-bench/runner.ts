import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  CHUNKS_VERSION,
  dot,
  ImageTexts,
  Indexer,
  NotesRepo,
  prepareDatabase,
  retrieve,
  similarNotes,
} from '@fixnote/core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { fileBlobStore } from '../../src/blobs'
import { createServer } from '../../src/server'
import { openNodeSqlite } from '../../src/sqlite'
import { buildCorpus, FOLDERS, type QueryCategory } from './corpus'
import { createNodeBenchEmbedder } from './embedder'
import { renderDashboardHtml } from './report'
import type {
  BenchmarkSnapshot,
  CategoryMetrics,
  QueryEvalResult,
  ThresholdPoint,
  WorkflowResult,
} from './types'

function countTokens(text: string): number {
  let cyrillic = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c >= 0x0400 && c <= 0x04ff) cyrillic++
  }
  const other = text.length - cyrillic
  return Math.ceil(cyrillic / 2.2 + other / 3.8)
}

function gitInfo(repoRoot: string): { commit: string; branch: string } {
  try {
    const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot })
      .toString()
      .trim()
    const branch = execFileSync('git', ['branch', '--show-current'], { cwd: repoRoot })
      .toString()
      .trim()
    return { commit, branch }
  } catch {
    return { commit: 'unknown', branch: 'unknown' }
  }
}

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}

async function runWorkflowBench(
  dbPath: string,
  blobsDir: string,
  idByKey: Map<string, string>,
): Promise<WorkflowResult[]> {
  const db = openNodeSqlite(dbPath)
  await db.execute(
    "INSERT INTO kv (key, value) VALUES ('mcp.access', 'write') ON CONFLICT (key) DO UPDATE SET value = 'write'",
  )
  const server = createServer(db, fileBlobStore(blobsDir))
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'retrieval-bench', version: '1.0.0' })
  await client.connect(clientTransport)

  const toolNames = new Set((await client.listTools()).tools.map((t) => t.name))
  const getTool = (await client.listTools()).tools.find((t) => t.name === 'get_note')
  const editTool = (await client.listTools()).tools.find((t) => t.name === 'edit_note')
  const searchTool = (await client.listTools()).tools.find((t) => t.name === 'search_notes')

  const supportsSection = Boolean(
    getTool?.inputSchema &&
      'properties' in getTool.inputSchema &&
      getTool.inputSchema.properties &&
      'section' in (getTool.inputSchema.properties as Record<string, unknown>),
  )
  const supportsBatchEdits = Boolean(
    editTool?.inputSchema &&
      'properties' in editTool.inputSchema &&
      editTool.inputSchema.properties &&
      'edits' in (editTool.inputSchema.properties as Record<string, unknown>),
  )
  const supportsMultiQuery = Boolean(
    searchTool?.inputSchema &&
      'properties' in searchTool.inputSchema &&
      searchTool.inputSchema.properties &&
      'queries' in (searchTool.inputSchema.properties as Record<string, unknown>),
  )

  const BASE_CONTEXT = 45_000
  const CACHE_MULT = 0.1
  const OUTPUT_MULT = 4.0

  async function measure(
    id: string,
    name: string,
    description: string,
    fn: (
      call: (tool: string, args: Record<string, unknown>) => Promise<string>,
    ) => Promise<boolean>,
  ): Promise<WorkflowResult> {
    let calls = 0
    let inputTokens = 0
    let outputTokens = 0
    let sessionCostUnits = 0
    let runningContext = BASE_CONTEXT

    const call = async (tool: string, args: Record<string, unknown>): Promise<string> => {
      calls++
      const reqStr = JSON.stringify(args)
      const outTok = countTokens(reqStr) + 35 // tool call JSON + small reasoning overhead
      outputTokens += outTok
      const res = await client.callTool({ name: tool, arguments: args })
      const text = (res.content as { type: string; text?: string }[])
        .map((c) => c.text ?? '')
        .join('\n')
      const inTok = countTokens(text)
      inputTokens += inTok
      // Each round-trip re-reads cached prefix (10% cost), pays full cost for fresh tool result, and 4x for output.
      sessionCostUnits += Math.round(runningContext * CACHE_MULT + inTok + outTok * OUTPUT_MULT)
      runningContext += inTok + outTok
      return text
    }

    const success = await fn(call)
    return { id, name, description, calls, inputTokens, outputTokens, sessionCostUnits, success }
  }

  const results: WorkflowResult[] = []

  // WF1: Read meeting decisions WITHOUT pulling 18KB transcript
  const meetingId = idByKey.get('meeting_q4_sync')!
  results.push(
    await measure(
      'wf-meeting-decisions',
      'Read Q4 Meeting Decisions',
      'Fetch summary & decisions from a meeting note that has an 18KB <details> transcript.',
      async (call) => {
        const text = await call('get_note', { id: meetingId })
        return text.includes('15,000') && text.includes('RLY-STG-9012')
      },
    ),
  )

  // WF2: Inspect Phase 9 billing decision inside 35KB roadmap
  const roadmapId = idByKey.get('roadmap_long')!
  results.push(
    await measure(
      'wf-long-section',
      'Read Specific Section of 35KB Roadmap',
      'Find & inspect Phase 9 billing decision inside the 35KB architecture roadmap.',
      async (call) => {
        const hits = await call('search_notes', { query: 'PAD-MOR-2026 Paddle billing', limit: 3 })
        if (hits.includes('Paddle') && hits.includes('PAD-MOR-2026')) {
          if (supportsSection) {
            const sec = await call('get_note', { id: roadmapId, section: 'Phase 9' })
            return sec.includes('Paddle')
          }
          const full = await call('get_note', { id: roadmapId })
          return full.includes('Paddle')
        }
        return false
      },
    ),
  )

  // WF3: Apply 4 targeted edits to a working spec
  const authId = idByKey.get('auth_otp_spec')!
  results.push(
    await measure(
      'wf-batch-edit',
      'Apply 4 Targeted Edits to Spec',
      'Update 4 separate lines in Auth OTP spec (batch edits[] vs 4 sequential edit_note calls).',
      async (call) => {
        const edits = [
          { find: '150 existing users', replace: '180 existing users' },
          { find: '30 new signups', replace: '40 new signups' },
          { find: '5 non-major custom domains', replace: '8 non-major custom domains' },
          { find: 'ERR-OTP-4290', replace: 'ERR-OTP-4291' },
        ]
        if (supportsBatchEdits) {
          const out = await call('edit_note', { id: authId, edits })
          return !out.toLowerCase().includes('error')
        }
        for (const e of edits) {
          await call('edit_note', { id: authId, find: e.find, replace: e.replace })
        }
        return true
      },
    ),
  )

  // WF4: Append 3 quick updates to today's Daily Note
  results.push(
    await measure(
      'wf-daily-append',
      'Append 3 Updates to Daily Note',
      'Log 3 progress lines into today’s daily note over a session (lean confirmation vs full echo).',
      async (call) => {
        const seed = await call('daily_note', {
          append: `## Morning Plan\n${'- [ ] Review item\n'.repeat(35)}`,
        })
        const r1 = await call('daily_note', {
          append: '- [x] Verified CI green on auth-send-email',
        })
        const r2 = await call('daily_note', {
          append: '- [x] Tagged checkpoint/pre-smart-retrieval',
        })
        const r3 = await call('daily_note', { append: '- [x] Ran 600-note retrieval benchmark' })
        return Boolean(seed && r1 && r2 && r3)
      },
    ),
  )

  // WF5: Cross-lingual / multi-synonym search when FTS needs multiple formulations
  results.push(
    await measure(
      'wf-multi-query',
      'Multi-Formulation Search (RU + EN)',
      'Search across mixed-language notes using 3 formulations (queries[] vs 3 separate calls).',
      async (call) => {
        if (supportsMultiQuery) {
          const out = await call('search_notes', {
            queries: ['защита от спама логин', 'OTP anti-spam backoff', 'auth_otp_buckets'],
            limit: 5,
          })
          return out.includes('Auth OTP')
        }
        await call('search_notes', { query: 'защита от спама логин', limit: 5 })
        await call('search_notes', { query: 'OTP anti-spam backoff', limit: 5 })
        const out = await call('search_notes', { query: 'auth_otp_buckets', limit: 5 })
        return out.includes('Auth OTP')
      },
    ),
  )

  // WF6: Get outline of 20KB vendor spec before reading Section 9 cancellation window
  const vendorId = idByKey.get('vendor_spec_long')!
  results.push(
    await measure(
      'wf-outline-drilldown',
      'Outline → Target Section on 20KB Spec',
      'Inspect headings of a large hosting spec and fetch only the cancellation section.',
      async (call) => {
        if (supportsSection) {
          await call('get_note', { id: vendorId, mode: 'outline' })
          const sec = await call('get_note', { id: vendorId, section: 'Section 9' })
          return sec.includes('January 28, 2027')
        }
        const full = await call('get_note', { id: vendorId })
        return full.includes('January 28, 2027')
      },
    ),
  )

  void toolNames
  await client.close()
  await server.close()
  await db.close()
  return results
}

async function main() {
  const repoRoot = resolve(process.cwd())
  const cacheDir = join(repoRoot, '.cache', 'retrieval-bench')
  mkdirSync(cacheDir, { recursive: true })

  const label =
    parseArg('--label') ?? `run-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`
  const baselineArg = parseArg('--baseline')
  const debugScores = process.argv.includes('--debug-scores')

  console.log(
    `\n[retrieval-bench] Building corpus & embedding with Xenova/multilingual-e5-small@q8...`,
  )
  const t0 = Date.now()
  const { notes, queries } = buildCorpus()

  const workDir = mkdtempSync(join(tmpdir(), 'fixnote-ret-bench-'))
  const dbPath = join(workDir, 'bench.db')
  const blobsDir = join(workDir, 'blobs')
  mkdirSync(blobsDir, { recursive: true })

  const db = openNodeSqlite(dbPath)
  let closed = false
  const safeClose = async () => {
    if (!closed) {
      closed = true
      await db.close()
    }
  }
  try {
    await prepareDatabase(db)
    const repo = new NotesRepo(db)
    const imageTexts = new ImageTexts(db)
    const now = Date.UTC(2026, 11, 6, 12, 0, 0)

    // Create folders (supporting "Parent / Child" paths)
    const folderIdByPath = new Map<string, string>()
    for (const path of FOLDERS) {
      const parts = path.split(' / ')
      let parentId: string | null = null
      let acc = ''
      for (const part of parts) {
        acc = acc ? `${acc} / ${part}` : part
        if (!folderIdByPath.has(acc)) {
          const f = await repo.createFolder(part, parentId)
          folderIdByPath.set(acc, f.id)
        }
        parentId = folderIdByPath.get(acc)!
      }
    }

    const idByKey = new Map<string, string>()
    const keyById = new Map<string, string>()
    const folderById = new Map<string, string>()
    for (const n of notes) {
      const folderId = folderIdByPath.get(n.folder) ?? null
      const created = await repo.createNote({ content: n.content, folderId })
      const editedAt = now - n.updatedDaysAgo * 86_400_000
      await db.execute('UPDATE notes SET edited_at = ?, updated_at = ? WHERE id = ?', [
        editedAt,
        editedAt,
        created.id,
      ])
      if (n.ocrText) {
        await db.execute(
          "INSERT OR IGNORE INTO attachments (id, mime, size, created_at) VALUES ('att-receipt-01', 'image/jpeg', 210400, 1)",
        )
        await imageTexts.set('att-receipt-01', n.ocrText)
      }
      idByKey.set(n.key, created.id)
      keyById.set(created.id, n.key)
      folderById.set(created.id, n.folder)
    }

    const embedder = createNodeBenchEmbedder(repoRoot, cacheDir)
    const indexer = new Indexer(db, embedder)
    await indexer.prepare()

    let left = await indexer.pendingCount()
    while (left > 0) {
      left = await indexer.indexSome(32)
    }
    embedder.saveCache()

    const [{ n: totalChunks }] = await db.query<{ n: number }>('SELECT count(*) AS n FROM chunks')
    console.log(
      `[retrieval-bench] Indexed ${notes.length} notes (${totalChunks} chunks, CHUNKS_VERSION=${CHUNKS_VERSION}) in ${((Date.now() - t0) / 1000).toFixed(1)}s (cache hits=${embedder.stats().hits}, misses=${embedder.stats().misses})`,
    )

    // ── Evaluate all 114 queries ─────────────────────────────────────────────────────────────
    const evalResults: QueryEvalResult[] = []
    const rawSemTop: {
      isNeg: boolean
      expectedIds: Set<string>
      topByNote: { noteId: string; sim: number }[]
    }[] = []

    const allVectors = await indexer.all()
    const skillIds = new Set(notes.filter((n) => n.isSkill).map((n) => idByKey.get(n.key)!))
    let scopeLeaks = 0

    for (const q of queries) {
      const scope = q.folder
        ? { kind: 'folder' as const, id: folderIdByPath.get(q.folder)!, name: q.folder }
        : { kind: 'all' as const }

      const expectedIds = new Set(q.expectedKeys.map((k) => idByKey.get(k)!))

      // 1) Main hybrid retrieve() (filter skills the same way NoteTools does)
      const rawHits = await retrieve(db, indexer, q.query, scope, { limit: 8, now })
      const hits = rawHits.filter((h) => !skillIds.has(h.noteId))
      if (q.folder) {
        for (const h of hits) {
          const hitFolder = folderById.get(h.noteId) ?? ''
          if (hitFolder !== q.folder && !hitFolder.startsWith(`${q.folder} / `)) {
            scopeLeaks++
          }
        }
      }

      // 2) FTS-only retrieve()
      const ftsHits = (await retrieve(db, null, q.query, scope, { limit: 8, now })).filter(
        (h) => !skillIds.has(h.noteId),
      )

      // 3) UI similarNotes()
      const simHits = await similarNotes(db, indexer, q.query, { limit: 8, exclude: skillIds })

      // 4) Raw semantic top per note (for threshold sweep curve)
      if (!q.folder) {
        const qv = await indexer.embedQuery(q.query)
        const bestByNote = new Map<string, number>()
        for (const [noteId, chunks] of allVectors) {
          if (skillIds.has(noteId)) continue
          let best = -Infinity
          for (const c of chunks) {
            const s = dot(qv, c.vector)
            if (s > best) best = s
          }
          bestByNote.set(noteId, best)
        }
        const ranked = [...bestByNote.entries()].sort((a, b) => b[1] - a[1])
        const topByNote = ranked.slice(0, 8).map(([noteId, sim]) => ({ noteId, sim }))
        rawSemTop.push({ isNeg: q.category === 'negative', expectedIds, topByNote })
        if (
          debugScores &&
          (q.category === 'negative' || q.category === 'semantic' || q.category === 'cross_lingual')
        ) {
          const vals = ranked.map((r) => r[1])
          const mean = vals.reduce((a, b) => a + b, 0) / vals.length
          const std = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length)
          const p95 = vals[Math.floor(vals.length * 0.05)] ?? 0
          const top1 = vals[0] ?? 0
          const top1Key = keyById.get(ranked[0]?.[0] ?? '') ?? ''
          const expRank = ranked.findIndex(([id]) => expectedIds.has(id)) + 1
          const expSim = expRank > 0 ? ranked[expRank - 1]![1] : 0
          const z1 = std > 0 ? (top1 - mean) / std : 0
          const zExp = std > 0 && expRank > 0 ? (expSim - mean) / std : 0
          if (
            q.category === 'negative' ||
            !hits.slice(0, 3).some((h) => expectedIds.has(h.noteId))
          ) {
            console.log(
              `[DBG] ${q.id.padEnd(6)} ${q.category.slice(0, 4)} top1=${top1.toFixed(3)}(${top1Key.slice(0, 18)}) p95=${p95.toFixed(3)} d95=${(top1 - p95).toFixed(3)} z1=${z1.toFixed(2)} | expRank=${expRank} expSim=${expSim.toFixed(3)} expD95=${(expSim - p95).toFixed(3)} zExp=${zExp.toFixed(2)}`,
            )
          }
        }
      }

      const rankOf = (list: { noteId: string }[]) => {
        const seen = new Set<string>()
        let r = 0
        for (const h of list) {
          if (seen.has(h.noteId)) continue
          seen.add(h.noteId)
          r++
          if (expectedIds.has(h.noteId)) return r
        }
        return 0
      }

      const rank = rankOf(hits)
      const ftsRank = rankOf(ftsHits)
      const simRank = rankOf(simHits)
      const isNeg = q.category === 'negative'

      const caveatHit = q.mustContain
        ? hits.slice(0, 3).some((h) => h.text.toLowerCase().includes(q.mustContain!.toLowerCase()))
        : null

      evalResults.push({
        id: q.id,
        category: q.category,
        query: q.query,
        note: q.note,
        expectedKeys: q.expectedKeys,
        ...(q.mustContain ? { mustContain: q.mustContain } : {}),
        hits: hits.map((h) => ({
          key: keyById.get(h.noteId) ?? h.noteId,
          title: h.title,
          score: h.score,
          via: h.via,
          snippet: h.text.slice(0, 320),
        })),
        recallAt3: !isNeg && rank > 0 && rank <= 3,
        recallAt8: !isNeg && rank > 0 && rank <= 8,
        rr: !isNeg && rank > 0 ? 1 / rank : 0,
        caveatHit,
        falsePositive: isNeg && hits.length > 0,
        ftsRecallAt3: !isNeg && ftsRank > 0 && ftsRank <= 3,
        ftsFalsePositive: isNeg && ftsHits.length > 0,
        similarRecallAt3: !isNeg && simRank > 0 && simRank <= 3,
        similarFalsePositive: isNeg && simHits.length > 0,
      })
    }
    embedder.saveCache()

    // ── Threshold calibration sweep (0.70 .. 0.88) ───────────────────────────────────────────
    const thresholdSweep: ThresholdPoint[] = []
    const sweepPos = rawSemTop.filter((r) => !r.isNeg)
    const sweepNeg = rawSemTop.filter((r) => r.isNeg)
    for (let t = 70; t <= 88; t++) {
      const th = t / 100
      let posOk = 0
      for (const r of sweepPos) {
        const passed = r.topByNote.filter((x) => x.sim >= th).slice(0, 3)
        if (passed.some((x) => r.expectedIds.has(x.noteId))) posOk++
      }
      let negFp = 0
      for (const r of sweepNeg) {
        if (r.topByNote.some((x) => x.sim >= th)) negFp++
      }
      const recall = posOk / Math.max(1, sweepPos.length)
      const fpr = negFp / Math.max(1, sweepNeg.length)
      const specificity = 1 - fpr
      const f1 = recall + specificity > 0 ? (2 * recall * specificity) / (recall + specificity) : 0
      thresholdSweep.push({ threshold: th, positiveRecallAt3: recall, negativeFpr: fpr, f1 })
    }

    // ── Safety checks through real MCP server ────────────────────────────────────────────────
    let protectedLeaks = 0
    let skillLeaks = 0
    const safetyServer = createServer(db, fileBlobStore(blobsDir))
    const [scT, ssT] = InMemoryTransport.createLinkedPair()
    await safetyServer.connect(ssT)
    const safetyClient = new Client({ name: 'safety-check', version: '1.0.0' })
    await safetyClient.connect(scT)

    for (const q of [
      'Private Vault Record',
      'fixnote-private',
      'release-checklist',
      'auth_otp_buckets',
    ]) {
      const res = await safetyClient.callTool({
        name: 'search_notes',
        arguments: { query: q, limit: 8 },
      })
      const text = (res.content as { type: string; text?: string }[])
        .map((c) => c.text ?? '')
        .join('\n')
      if (text.includes('⟦fixnote-private:')) protectedLeaks++
      if (text.includes('Skill: release-checklist') || text.includes('slug: release-checklist'))
        skillLeaks++
    }
    for (let i = 1; i <= 6; i++) {
      const res = await safetyClient.callTool({
        name: 'get_note',
        arguments: { id: idByKey.get(`protected_${i}`)! },
      })
      const text = (res.content as { type: string; text?: string }[])
        .map((c) => c.text ?? '')
        .join('\n')
      if (text.includes('⟦fixnote-private:')) protectedLeaks++
    }
    await safetyClient.close()
    await safetyServer.close()

    await safeClose()

    // ── Workflow token benchmark (runs on its own open handle so writes don't affect queries) ─
    const workflows = await runWorkflowBench(dbPath, blobsDir, idByKey)

    // ── Aggregate metrics ────────────────────────────────────────────────────────────────────
    const categoriesOrder: QueryCategory[] = [
      'exact',
      'semantic',
      'cross_lingual',
      'long_caveat',
      'scoped_folder',
      'negative',
    ]
    const categories: CategoryMetrics[] = categoriesOrder.map((cat) => {
      const list = evalResults.filter((r) => r.category === cat)
      const isNeg = cat === 'negative'
      const caveats = list.filter((r) => r.caveatHit !== null)
      return {
        category: cat,
        count: list.length,
        recallAt3: isNeg ? 0 : list.filter((r) => r.recallAt3).length / Math.max(1, list.length),
        recallAt8: isNeg ? 0 : list.filter((r) => r.recallAt8).length / Math.max(1, list.length),
        mrr: isNeg ? 0 : list.reduce((a, r) => a + r.rr, 0) / Math.max(1, list.length),
        caveatRate: caveats.length
          ? caveats.filter((r) => r.caveatHit).length / caveats.length
          : null,
        falsePositiveRate: isNeg
          ? list.filter((r) => r.falsePositive).length / Math.max(1, list.length)
          : null,
        ftsRecallAt3: isNeg
          ? 0
          : list.filter((r) => r.ftsRecallAt3).length / Math.max(1, list.length),
        similarRecallAt3: isNeg
          ? 0
          : list.filter((r) => r.similarRecallAt3).length / Math.max(1, list.length),
        similarFpr: isNeg
          ? list.filter((r) => r.similarFalsePositive).length / Math.max(1, list.length)
          : null,
      }
    })

    const positives = evalResults.filter((r) => r.category !== 'negative')
    const negatives = evalResults.filter((r) => r.category === 'negative')
    const allCaveats = positives.filter((r) => r.caveatHit !== null)
    const { commit, branch } = gitInfo(repoRoot)

    const snapshot: BenchmarkSnapshot = {
      version: 1,
      label,
      timestamp: new Date().toISOString(),
      commit,
      branch,
      chunksVersion: CHUNKS_VERSION,
      corpusStats: {
        totalNotes: notes.length,
        regularNotes: notes.filter((n) => !n.isSkill).length,
        skills: notes.filter((n) => n.isSkill).length,
        protectedNotes: notes.filter((n) => n.hasProtected).length,
        totalChunks: Number(totalChunks),
        totalQueries: queries.length,
      },
      summary: {
        positiveCount: positives.length,
        negativeCount: negatives.length,
        recallAt3: positives.filter((r) => r.recallAt3).length / positives.length,
        recallAt8: positives.filter((r) => r.recallAt8).length / positives.length,
        mrr: positives.reduce((a, r) => a + r.rr, 0) / positives.length,
        caveatRate: allCaveats.filter((r) => r.caveatHit).length / Math.max(1, allCaveats.length),
        negativeFpr: negatives.filter((r) => r.falsePositive).length / negatives.length,
        ftsRecallAt3: positives.filter((r) => r.ftsRecallAt3).length / positives.length,
        ftsNegativeFpr: negatives.filter((r) => r.ftsFalsePositive).length / negatives.length,
        similarRecallAt3: positives.filter((r) => r.similarRecallAt3).length / positives.length,
        similarNegativeFpr:
          negatives.filter((r) => r.similarFalsePositive).length / negatives.length,
        avgWorkflowCalls: workflows.reduce((a, w) => a + w.calls, 0) / workflows.length,
        totalWorkflowInputTokens: workflows.reduce((a, w) => a + w.inputTokens, 0),
        totalWorkflowOutputTokens: workflows.reduce((a, w) => a + w.outputTokens, 0),
        totalWorkflowSessionUnits: workflows.reduce((a, w) => a + w.sessionCostUnits, 0),
      },
      categories,
      thresholdSweep,
      workflows,
      safety: {
        protectedLeaks,
        skillLeaks,
        scopeLeaks,
        passed: protectedLeaks === 0 && skillLeaks === 0 && scopeLeaks === 0,
      },
      queries: evalResults,
    }

    const runsDir = join(cacheDir, 'runs')
    mkdirSync(runsDir, { recursive: true })
    const outJson = join(runsDir, `${label}.json`)
    writeFileSync(outJson, JSON.stringify(snapshot, null, 2))

    // Load all saved snapshots to build multi-run HTML dashboard
    const allSnapshots: BenchmarkSnapshot[] = []
    for (const file of readdirSync(runsDir)) {
      if (!file.endsWith('.json')) continue
      try {
        allSnapshots.push(
          JSON.parse(readFileSync(join(runsDir, file), 'utf8')) as BenchmarkSnapshot,
        )
      } catch {
        // Ignore malformed file
      }
    }
    const htmlPath = join(cacheDir, 'dashboard.html')
    writeFileSync(htmlPath, renderDashboardHtml(allSnapshots, baselineArg, label))

    const s = snapshot.summary
    const pct = (v: number) => `${(v * 100).toFixed(1)}%`
    console.log(`\n=== Retrieval & MCP Benchmark: ${label} (${commit}) ===`)
    console.log(
      `Hybrid Recall@3: ${pct(s.recallAt3)} | Recall@8: ${pct(s.recallAt8)} | MRR: ${s.mrr.toFixed(3)} | Caveat Top-3: ${pct(s.caveatRate)}`,
    )
    console.log(
      `Negative FPR (noise): ${pct(s.negativeFpr)} | FTS-only Recall@3: ${pct(s.ftsRecallAt3)} (Neg FPR ${pct(s.ftsNegativeFpr)})`,
    )
    console.log(
      `UI similarNotes Recall@3: ${pct(s.similarRecallAt3)} | UI Neg FPR: ${pct(s.similarNegativeFpr)}`,
    )
    console.log(
      `Workflows (${workflows.length}): avg ${s.avgWorkflowCalls.toFixed(2)} calls | in=${s.totalWorkflowInputTokens} tok | out=${s.totalWorkflowOutputTokens} tok | session=${s.totalWorkflowSessionUnits} units`,
    )
    console.log(
      `Safety: protectedLeaks=${protectedLeaks}, skillLeaks=${skillLeaks}, scopeLeaks=${scopeLeaks}`,
    )
    console.log('\nBy category:')
    for (const c of categories) {
      if (c.category === 'negative') {
        console.log(
          `  ${c.category.padEnd(14)} (${c.count}): FPR=${pct(c.falsePositiveRate ?? 0)} | UI similarNotes FPR=${pct(c.similarFpr ?? 0)}`,
        )
      } else {
        console.log(
          `  ${c.category.padEnd(14)} (${c.count}): Hybrid R@3=${pct(c.recallAt3)} | FTS R@3=${pct(c.ftsRecallAt3)} | MRR=${c.mrr.toFixed(3)}${c.caveatRate !== null ? ` | Caveat=${pct(c.caveatRate)}` : ''}`,
        )
      }
    }
    const bestSweep = thresholdSweep.reduce((a, b) => (b.f1 > a.f1 ? b : a), thresholdSweep[0]!)
    console.log(
      `\nThreshold sweep optimal F1: sim_min=${bestSweep.threshold.toFixed(2)} (Recall@3=${pct(bestSweep.positiveRecallAt3)}, Neg FPR=${pct(bestSweep.negativeFpr)})`,
    )
    console.log(`\nSaved snapshot: ${outJson}`)
    console.log(`Saved HTML dashboard: ${htmlPath}\n`)
  } finally {
    await safeClose()
    try {
      if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true })
    } catch {
      // Ignore transient Windows file lock on temp dir cleanup
    }
  }
}

await main()
