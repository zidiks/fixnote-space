import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { ImageTexts, NotesRepo, prepareDatabase } from '@fixnote/core'
import { REMOTE_INSTRUCTIONS, remoteToolList } from '@fixnote/core/remote-mcp'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { fileBlobStore } from '../src/blobs'
import { createServer } from '../src/server'
import { openNodeSqlite } from '../src/sqlite'

// ── Exact BPE Tokenizer (`gpt-tokenizer` o200k_base when provided via dlx, calibrated fallback) ──

interface Tokenizer {
  readonly name: string
  readonly exact: boolean
  count(text: string): number
}

interface GptTokenizerModule {
  encode: (text: string) => number[]
}

function loadTokenizer(): Tokenizer {
  const req = createRequire(import.meta.url)
  const candidates: string[] = ['gpt-tokenizer']
  for (const entry of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    if (entry.toLowerCase().includes('dlx') || entry.toLowerCase().includes('gpt-tokenizer')) {
      candidates.push(resolve(entry, '..', 'gpt-tokenizer'))
    }
  }
  for (const modPath of candidates) {
    try {
      const o200k = req(modPath) as GptTokenizerModule
      return {
        name: 'gpt-tokenizer (o200k_base: GPT-4o / GPT-5 / Codex)',
        exact: true,
        count: (text) => o200k.encode(text).length,
      }
    } catch {
      // Try next candidate
    }
  }
  return {
    name: 'heuristic fallback (run via pnpm --package=gpt-tokenizer dlx for exact BPE)',
    exact: false,
    count(text) {
      let cyrillic = 0
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i)
        if (c >= 0x0400 && c <= 0x04ff) cyrillic++
      }
      return Math.ceil(cyrillic / 2.2 + (text.length - cyrillic) / 3.8)
    },
  }
}

// ── Multi-turn Session Cost Simulator (Uncached + 90% Prompt Cache + 1:4 Input:Output Ratio) ──

/**
 * Models an N-turn agent session honestly:
 * - Every turn re-sends the static prefix + all previous turns' messages/tool results.
 * - Uncached input = sum of full prompt size on every turn.
 * - Cached input (realistic OpenAI/Anthropic prompt caching) = new tokens on turn t billed at 1.0x,
 *   already-seen prefix from turns < t billed at 0.1x (90% cache discount).
 * - Output tokens billed at 4.0x input price (typical GPT-4o/GPT-5/Claude/Codex ratio).
 */
interface SessionSpec {
  readonly id: string
  readonly label: string
  readonly turns: number
  readonly staticPrefixTokens: number
  /** Extra input tokens injected at specific turns (0-indexed turn -> tokens). */
  readonly injectedInputByTurn: Record<number, number>
  /** Extra output tokens generated at specific turns (0-indexed turn -> tokens). */
  readonly extraOutputByTurn?: Record<number, number>
}

interface SessionMetrics {
  readonly peakContextTokens: number
  readonly rawInputTokens: number
  readonly cachedEffectiveInputTokens: number
  readonly outputTokens: number
  readonly costUnitsNoCache: number
  readonly costUnitsWithCache: number
}

const BASE_USER_TURN_TOKENS = 120
const BASE_ASSISTANT_TURN_TOKENS = 220
const CACHE_READ_MULTIPLIER = 0.1
const OUTPUT_PRICE_MULTIPLIER = 4

function simulateSession(spec: SessionSpec): SessionMetrics {
  let prevContext = 0
  let rawInput = 0
  let cachedEffectiveInput = 0
  let totalOutput = 0

  for (let t = 0; t < spec.turns; t++) {
    const newInputThisTurn =
      (t === 0 ? spec.staticPrefixTokens : 0) +
      BASE_USER_TURN_TOKENS +
      (spec.injectedInputByTurn[t] ?? 0)
    const promptSize = prevContext + newInputThisTurn

    rawInput += promptSize
    cachedEffectiveInput += prevContext * CACHE_READ_MULTIPLIER + newInputThisTurn

    const outThisTurn = BASE_ASSISTANT_TURN_TOKENS + (spec.extraOutputByTurn?.[t] ?? 0)
    totalOutput += outThisTurn
    prevContext = promptSize + outThisTurn
  }

  return {
    peakContextTokens: Math.round(prevContext),
    rawInputTokens: Math.round(rawInput),
    cachedEffectiveInputTokens: Math.round(cachedEffectiveInput),
    outputTokens: Math.round(totalOutput),
    costUnitsNoCache: Math.round(rawInput + totalOutput * OUTPUT_PRICE_MULTIPLIER),
    costUnitsWithCache: Math.round(cachedEffectiveInput + totalOutput * OUTPUT_PRICE_MULTIPLIER),
  }
}

function sumMetrics(list: readonly SessionMetrics[]): SessionMetrics {
  return list.reduce(
    (acc, m) => ({
      peakContextTokens: Math.max(acc.peakContextTokens, m.peakContextTokens),
      rawInputTokens: acc.rawInputTokens + m.rawInputTokens,
      cachedEffectiveInputTokens: acc.cachedEffectiveInputTokens + m.cachedEffectiveInputTokens,
      outputTokens: acc.outputTokens + m.outputTokens,
      costUnitsNoCache: acc.costUnitsNoCache + m.costUnitsNoCache,
      costUnitsWithCache: acc.costUnitsWithCache + m.costUnitsWithCache,
    }),
    {
      peakContextTokens: 0,
      rawInputTokens: 0,
      cachedEffectiveInputTokens: 0,
      outputTokens: 0,
      costUnitsNoCache: 0,
      costUnitsWithCache: 0,
    },
  )
}

function pctSaved(baseline: number, candidate: number): number {
  if (baseline <= 0) return 0
  return Math.round(((baseline - candidate) / baseline) * 1000) / 10
}

function fmtPct(pct: number): string {
  return pct >= 0 ? `-${pct.toFixed(1)}%` : `+${Math.abs(pct).toFixed(1)}%`
}

function textOfToolResult(result: { content?: unknown }): string {
  const blocks = Array.isArray(result.content) ? result.content : []
  return blocks
    .map((b) =>
      typeof b === 'object' && b !== null && 'text' in b && typeof b.text === 'string'
        ? b.text
        : '',
    )
    .join('\n')
}

// ── Synthetic Workspace Data (Project notes, roadmap, skills, OCR screenshots) ──────────────

function makeBlock(seed: number, topic: string): string {
  return [
    `Decision log #${seed} (${topic}): reviewed desktop WebView2 and macOS WKWebView behavior, kept domain logic inside packages/core, and verified NotesRepo dirty tracking before encrypted sync.`,
    `Measured trade-offs: avoided server-side plaintext indexing, preserved offline-first reads, and added deterministic rollback coverage in unit tests.`,
    `Заметка по ${topic}: ключи шифрования не покидают устройство, изменения агента пишутся в AuditLog с откатом.`,
  ].join(' ')
}

function buildRoadmapNote(): string {
  const lines = [
    '# Product Roadmap & Active Backlog',
    '',
    'Tracks engineering, sync, MCP, and release items across sessions so every AI client shares one source of truth.',
    '',
  ]
  for (let i = 1; i <= 24; i++) {
    lines.push(`## Item ${i}: Workstream ${i}`)
    if (i === 11) {
      lines.push(
        '- [ ] Hide write/delete tools from MCP tools/list in read-only mode to cut startup context tax in half.',
      )
      lines.push(
        '- [ ] Verify Remote MCP directory submission checklist and OAuth consent wording before launch.',
      )
    } else {
      lines.push(`- [x] Shipped milestone ${i} with unit coverage and desktop verification.`)
      lines.push(makeBlock(i, `roadmap workstream ${i}`))
    }
    lines.push('')
  }
  return lines.join('\n')
}

function buildSkillMd(index: number, slug: string, name: string, desc: string): string {
  const lines = [
    '---',
    `name: ${name}`,
    `slug: ${slug}`,
    `description: "${desc}"`,
    'version: 1',
    'scope: global',
    'fixnote: skill',
    '---',
    '',
    `# ${name}`,
    '',
    desc,
    '',
    '## Required Procedure',
  ]
  for (let s = 1; s <= 7; s++) {
    lines.push(
      `${s}. Rule ${index}.${s} for ${name}: verify code invariants directly, run automated checks before concluding, quote exact file paths, and state known limitations honestly.`,
    )
  }
  lines.push('')
  lines.push(makeBlock(index * 10, `${name} edge cases`))
  return lines.join('\n')
}

// ── Main Benchmark ──────────────────────────────────────────────────────────────────────────

async function run() {
  const jsonMode = process.argv.includes('--json')
  const tok = loadTokenizer()
  const tmpDir = mkdtempSync(join(tmpdir(), 'fixnote-agent-blobs-'))
  const db = openNodeSqlite(':memory:')

  try {
    await prepareDatabase(db)
    const repo = new NotesRepo(db)

    const fEng = await repo.createFolder('Engineering')
    const fMeet = await repo.createFolder('Meetings')
    const fOps = await repo.createFolder('Operations')

    // 1. Roadmap note (long living plan shared across sessions).
    const roadmap = await repo.createNote({ content: buildRoadmapNote(), folderId: fEng.id })

    // 2. Architecture & decision notes (12 notes in Engineering).
    const decisionTopics = [
      'sync conflict resolution and mergeDailyNotes',
      'E2EE 12-word recovery phrase and key wrapping',
      'Remote MCP Cloudflare Durable Object relay',
      'Protected Fragments masking before AI and MCP',
      'Yjs shared folder layout and member roles',
      'FTS5 stemming and RU/EN/ES transliteration',
      'Whisper and GigaAM local voice segmentation',
      'Tesseract offline OCR and PDF extraction',
      'MSIX excluded directories and auto-update rules',
      'TanStack Query cache updates on editor save',
      'virtualized lists and deferred note opening',
      'Suby and ListoPays billing webhook settlement',
    ]
    const decisionContents: string[] = []
    for (let i = 0; i < decisionTopics.length; i++) {
      const topic = decisionTopics[i] as string
      const md = [
        `# Architecture Decision: ${topic}`,
        '',
        makeBlock(i + 1, topic),
        '',
        makeBlock(i + 50, `${topic} rollback and edge cases`),
        '',
        `- [x] Verified ${topic} in local tests`,
        `- [ ] Monitor production metrics after next release`,
      ].join('\n')
      decisionContents.push(md)
      await repo.createNote({ content: md, folderId: fEng.id })
    }

    // 3. Meeting notes & brainstorm handoffs (10 notes in Meetings).
    const meetingContents: string[] = []
    for (let i = 1; i <= 10; i++) {
      const md = [
        `# Call Summary ${i}: Weekly Sync & Release Review`,
        '',
        `Participants: Vladimir, Maxim. Topic: sprint ${i} priorities, MCP positioning, and billing edge cases.`,
        '',
        makeBlock(i + 100, `sprint ${i} action items`),
        '',
        makeBlock(i + 200, `customer feedback batch ${i}`),
      ].join('\n')
      meetingContents.push(md)
      await repo.createNote({ content: md, folderId: fMeet.id })
    }

    // 4. Brainstorm handoff note (ChatGPT -> Codex).
    const handoffNote = await repo.createNote({
      content: [
        '# ChatGPT Brainstorm: MCP Read-Only Tool Filtering',
        '',
        'Decided architecture for cutting MCP startup context tax in read-only mode:',
        '- Filter `tools/list` on the server based on `mcp.access` (`read` returns only read-only tools; `write` adds non-destructive writes; `full` adds delete tools).',
        '- Emit `notifications/tools/list_changed` when `mcp.access` changes in Settings.',
        '- Keep server-side enforcement in `ToolGate.need()` as defense-in-depth.',
        '',
        makeBlock(301, 'MCP read-only filtering rollout'),
      ].join('\n'),
      folderId: fEng.id,
    })
    // Full raw ChatGPT conversation transcript a user would otherwise copy-paste into Codex:
    const rawChatGptTranscript = [
      handoffNote.content,
      '',
      '--- Earlier brainstorming turns (raw copy-paste from ChatGPT) ---',
      ...Array.from(
        { length: 12 },
        (_, idx) =>
          `Turn ${idx + 1}: ${makeBlock(400 + idx, 'MCP schema trade-offs and OAuth consent UX')}`,
      ),
    ].join('\n\n')

    // 5. Debugging / billing note with 3 screenshots + local OCR text.
    for (const [id, text] of [
      [
        'shot01',
        'Error: 429 Too Many Requests on POST /mcp\nClient: Codex CLI\nRate limit: 20 mutations / 10 min\nRequest-Id: req_9a8f12',
      ],
      [
        'shot02',
        'Cloudflare Workers Analytics\nRequests: 14,820 | Errors: 0.02% | p95 CPU: 3.4ms | Hibernated WS: 412',
      ],
      [
        'shot03',
        'Supabase Edge Function Logs (llm-proxy)\n2026-12-02 18:42:11 cached_tokens=4820 prompt_tokens=5120 completion_tokens=310 status=200',
      ],
    ] as const) {
      await db.execute('INSERT INTO attachments (id, mime, size, created_at) VALUES (?, ?, ?, ?)', [
        id,
        'image/png',
        210_000,
        1,
      ])
      await new ImageTexts(db).set(id, text)
    }
    const debugShotNote = await repo.createNote({
      content: [
        '# Production Debugging Screenshots (Dec 2)',
        '',
        'Captured three screenshots from Cloudflare, Supabase, and Codex CLI during stress testing.',
        '',
        '![Rate limit screenshot](attachment:shot01)',
        '![Workers metrics](attachment:shot02)',
        '![Edge function logs](attachment:shot03)',
      ].join('\n'),
      folderId: fOps.id,
    })

    // 6. Create 8 reusable Agent Skills.
    const skillDefs: readonly [string, string, string][] = [
      [
        'fixnote-release-checklist',
        'Fixnote Release Checklist',
        'Release verification for Windows pnpm, cargo fmt, Supabase, Relay, and Desktop build.',
      ],
      [
        'fixnote-content',
        'Fixnote Content',
        'Writes, edits, and fact-checks social posts and blog articles across EN, ES, and RU.',
      ],
      [
        'sql-migration-review',
        'SQL Migration Review',
        'Audits Supabase Postgres migrations for RLS policies, lock safety, and OAuth restrictions.',
      ],
      [
        'i18n-locale-sync',
        'i18n Locale Sync',
        'Checks en/es/ru key parity, placeholders, and phrasing across app and landing.',
      ],
      [
        'security-privacy-audit',
        'Security & Privacy Audit',
        'Verifies E2EE boundaries, Protected Fragments redaction, and local-only isolation.',
      ],
      [
        'incident-postmortem',
        'Incident Postmortem',
        'Structures blameless engineering postmortems with timeline, root cause, and follow-ups.',
      ],
      [
        'seo-geo-check',
        'SEO & GEO Check',
        'Validates title lengths, meta descriptions, JSON-LD schema, hreflang, and AI citation blocks.',
      ],
      [
        'pr-review-checklist',
        'PR Review Checklist',
        'Reviews TypeScript strictness, NotesRepo dirty-flag usage, and TanStack Query invalidation.',
      ],
    ]
    const allSkillsMd: string[] = []
    for (let i = 0; i < skillDefs.length; i++) {
      const [slug, name, desc] = skillDefs[i] as [string, string, string]
      const md = buildSkillMd(i + 1, slug, name, desc)
      allSkillsMd.push(md)
      await repo.createNote({ content: md })
    }

    // Connect real Fixnote Local MCP server over InMemoryTransport.
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    const server = createServer(db, fileBlobStore(join(tmpDir, 'blobs')))
    await server.connect(serverSide)
    const client = new Client({ name: 'codex-bench', version: '1.0.0' })
    await client.connect(clientSide)

    // Measure exact static prefixes directly from live read-only (default) and write modes:
    const localInstructions = client.getInstructions() ?? ''
    const localReadFilteredTok =
      tok.count(JSON.stringify((await client.listTools()).tools)) + tok.count(localInstructions)

    await db.execute("INSERT INTO kv (key, value) VALUES ('mcp.access', 'write')")
    const localList = await client.listTools()
    const localMcpStartupTok =
      tok.count(JSON.stringify(localList.tools)) + tok.count(localInstructions)
    const remoteMcpStartupTok =
      tok.count(JSON.stringify(remoteToolList('write'))) + tok.count(REMOTE_INSTRUCTIONS)

    const baseSystemPromptTok = 600 // Coding agent's own base system prompt (same for both sides)
    const monolithicAgentsMdTok = tok.count(allSkillsMd.join('\n\n---\n\n'))
    const pointerAgentsMdTok = tok.count(
      '## Fixnote Skills\nBefore starting a task, call Fixnote MCP `list_skills` and load any relevant skill with `get_skill`.',
    )

    // Measure real MCP tool responses for the weekly sessions:
    const searchFeature1 = textOfToolResult(
      await client.callTool({
        name: 'search_notes',
        arguments: { query: 'sync conflict resolution E2EE recovery', limit: 6 },
      }),
    )
    const searchFeature2 = textOfToolResult(
      await client.callTool({
        name: 'search_notes',
        arguments: { query: 'Remote MCP Durable Object Protected Fragments', limit: 6 },
      }),
    )
    const searchRoadmap = textOfToolResult(
      await client.callTool({
        name: 'search_notes',
        arguments: { query: 'read-only tools/list OAuth consent', limit: 6 },
      }),
    )
    const getRoadmapText = textOfToolResult(
      await client.callTool({ name: 'get_note', arguments: { id: roadmap.id } }),
    )
    const getHandoffText = textOfToolResult(
      await client.callTool({ name: 'get_note', arguments: { id: handoffNote.id } }),
    )
    const getDebugShotText = textOfToolResult(
      await client.callTool({ name: 'get_note', arguments: { id: debugShotNote.id } }),
    )
    const listSkillsText = textOfToolResult(
      await client.callTool({ name: 'list_skills', arguments: {} }),
    )
    const getReleaseSkillText = textOfToolResult(
      await client.callTool({
        name: 'get_skill',
        arguments: { slug: 'fixnote-release-checklist' },
      }),
    )
    const getSqlSkillText = textOfToolResult(
      await client.callTool({ name: 'get_skill', arguments: { slug: 'sql-migration-review' } }),
    )

    // Real surgical edit vs full rewrite of roadmap:
    const oldItem =
      '- [ ] Hide write/delete tools from MCP tools/list in read-only mode to cut startup context tax in half.'
    const newItem =
      '- [x] Hide write/delete tools from MCP tools/list in read-only mode to cut startup context tax in half. (shipped)'
    const editArgs = { id: roadmap.id, find: oldItem, replace: newItem }
    const editRes = await client.callTool({ name: 'edit_note', arguments: editArgs })
    if (editRes.isError) throw new Error(`edit_note failed: ${textOfToolResult(editRes)}`)
    const editOutTok = tok.count(JSON.stringify(editArgs))
    const fullRewriteOutTok = tok.count(roadmap.content.replace(oldItem, newItem))

    // Baseline pastes ("Without Fixnote"):
    const paste4DecisionsTok = tok.count(decisionContents.slice(0, 4).join('\n\n---\n\n'))
    const pasteRoadmapPlusMeetingsTok = tok.count(
      [roadmap.content, ...meetingContents.slice(0, 2)].join('\n\n---\n\n'),
    )
    const pasteChatGptTranscriptTok = tok.count(rawChatGptTranscript)
    // 3 screenshots (1280x900): OpenAI high-detail = 1,105 tok each; Claude = 1,536 tok each.
    const threeScreenshotsOpenAiTok = 3 * 1105 + tok.count(debugShotNote.content)

    // ── Build the 10-Session Weekly Workflow ("Without Fixnote" vs "With Fixnote Local MCP") ──
    const withoutStatic = baseSystemPromptTok + monolithicAgentsMdTok
    const withLocalStatic = baseSystemPromptTok + pointerAgentsMdTok + localMcpStartupTok
    const withRemoteStatic = baseSystemPromptTok + pointerAgentsMdTok + remoteMcpStartupTok
    const withFilteredStatic = baseSystemPromptTok + pointerAgentsMdTok + localReadFilteredTok

    interface WeeklyPair {
      readonly id: string
      readonly label: string
      readonly without: SessionSpec
      readonly withLocal: SessionSpec
    }

    const pairs: WeeklyPair[] = [
      // Sessions 1-3: Quick coding fixes (no notes or skills needed — honest stress test of MCP tax!)
      ...[1, 2, 3].map((n) => ({
        id: `S${n}`,
        label: `Quick UI/bug fix #${n} (no notes/skills needed)`,
        without: {
          id: `S${n}`,
          label: `Quick fix #${n}`,
          turns: 6,
          staticPrefixTokens: withoutStatic,
          injectedInputByTurn: {},
        },
        withLocal: {
          id: `S${n}`,
          label: `Quick fix #${n}`,
          turns: 6,
          staticPrefixTokens: withLocalStatic,
          injectedInputByTurn: {},
        },
      })),

      // Session 4: Feature work needing past architecture decisions
      {
        id: 'S4',
        label: 'Feature work: sync & E2EE decisions',
        without: {
          id: 'S4',
          label: 'Feature sync/E2EE',
          turns: 6,
          staticPrefixTokens: withoutStatic,
          injectedInputByTurn: { 0: paste4DecisionsTok },
        },
        withLocal: {
          id: 'S4',
          label: 'Feature sync/E2EE',
          turns: 6,
          staticPrefixTokens: withLocalStatic,
          injectedInputByTurn: { 0: tok.count(searchFeature1) },
        },
      },

      // Session 5: Feature work needing MCP + Protected Fragments decisions
      {
        id: 'S5',
        label: 'Feature work: relay & Protected Fragments',
        without: {
          id: 'S5',
          label: 'Feature relay/privacy',
          turns: 6,
          staticPrefixTokens: withoutStatic,
          injectedInputByTurn: { 0: paste4DecisionsTok },
        },
        withLocal: {
          id: 'S5',
          label: 'Feature relay/privacy',
          turns: 6,
          staticPrefixTokens: withLocalStatic,
          injectedInputByTurn: { 0: tok.count(searchFeature2) },
        },
      },

      // Session 6: Roadmap planning + checking off completed task (edit_note vs full rewrite!)
      {
        id: 'S6',
        label: 'Roadmap check-in + mark task done',
        without: {
          id: 'S6',
          label: 'Roadmap update',
          turns: 6,
          staticPrefixTokens: withoutStatic,
          injectedInputByTurn: { 0: pasteRoadmapPlusMeetingsTok },
          extraOutputByTurn: { 4: fullRewriteOutTok },
        },
        withLocal: {
          id: 'S6',
          label: 'Roadmap update',
          turns: 6,
          staticPrefixTokens: withLocalStatic,
          injectedInputByTurn: {
            0: tok.count(searchRoadmap),
            3: tok.count(getRoadmapText),
          },
          extraOutputByTurn: { 4: editOutTok },
        },
      },

      // Session 7: Release task using 1 Skill (Release Checklist)
      {
        id: 'S7',
        label: 'Release verification (uses 1 of 8 skills)',
        without: {
          id: 'S7',
          label: 'Release skill',
          turns: 6,
          staticPrefixTokens: withoutStatic,
          injectedInputByTurn: { 0: tok.count(meetingContents[0] as string) },
        },
        withLocal: {
          id: 'S7',
          label: 'Release skill',
          turns: 6,
          staticPrefixTokens: withLocalStatic,
          injectedInputByTurn: {
            0: tok.count(listSkillsText) + tok.count(getReleaseSkillText),
          },
        },
      },

      // Session 8: SQL Migration review using 1 Skill
      {
        id: 'S8',
        label: 'SQL migration audit (uses 1 of 8 skills)',
        without: {
          id: 'S8',
          label: 'SQL skill',
          turns: 6,
          staticPrefixTokens: withoutStatic,
          injectedInputByTurn: { 0: tok.count(decisionContents[1] as string) },
        },
        withLocal: {
          id: 'S8',
          label: 'SQL skill',
          turns: 6,
          staticPrefixTokens: withLocalStatic,
          injectedInputByTurn: {
            0: tok.count(listSkillsText) + tok.count(getSqlSkillText),
          },
        },
      },

      // Session 9: Production debugging with 3 screenshots (Vision vs local OCR inline)
      {
        id: 'S9',
        label: 'Debug with 3 screenshots (Vision vs local OCR)',
        without: {
          id: 'S9',
          label: '3 screenshots',
          turns: 6,
          staticPrefixTokens: withoutStatic,
          injectedInputByTurn: { 0: threeScreenshotsOpenAiTok },
        },
        withLocal: {
          id: 'S9',
          label: '3 screenshots',
          turns: 6,
          staticPrefixTokens: withLocalStatic,
          injectedInputByTurn: { 0: tok.count(getDebugShotText) },
        },
      },

      // Session 10: Cross-tool handoff (ChatGPT brainstorm -> Codex implementation)
      {
        id: 'S10',
        label: 'Handoff ChatGPT -> Codex (raw transcript vs note)',
        without: {
          id: 'S10',
          label: 'Tool handoff',
          turns: 6,
          staticPrefixTokens: withoutStatic,
          injectedInputByTurn: { 0: pasteChatGptTranscriptTok },
        },
        withLocal: {
          id: 'S10',
          label: 'Tool handoff',
          turns: 6,
          staticPrefixTokens: withLocalStatic,
          injectedInputByTurn: { 0: tok.count(getHandoffText) },
        },
      },
    ]

    const sessionRows = pairs.map((p) => {
      const mOut = simulateSession(p.without)
      const mIn = simulateSession(p.withLocal)
      return {
        id: p.id,
        label: p.label,
        without: mOut,
        withLocal: mIn,
        peakSavedPct: pctSaved(mOut.peakContextTokens, mIn.peakContextTokens),
        rawInputSavedPct: pctSaved(mOut.rawInputTokens, mIn.rawInputTokens),
        cachedCostSavedPct: pctSaved(mOut.costUnitsWithCache, mIn.costUnitsWithCache),
      }
    })

    const weekWithout = sumMetrics(sessionRows.map((r) => r.without))
    const weekWithLocal = sumMetrics(sessionRows.map((r) => r.withLocal))
    const weekWithRemote = sumMetrics(
      pairs.map((p) => simulateSession({ ...p.withLocal, staticPrefixTokens: withRemoteStatic })),
    )
    const weekWithReadFiltered = sumMetrics(
      pairs.map((p) => simulateSession({ ...p.withLocal, staticPrefixTokens: withFilteredStatic })),
    )

    // ── Break-even Sensitivity: 4 Developer Profiles (honest comparison across project sizes) ──
    const profiles = [
      {
        profile: '1. Tiny pet project (short 400-tok AGENTS.md, 0 pastes)',
        withoutStaticTok: baseSystemPromptTok + 400,
        pastePerContextSessionTok: 0,
        skillsInPromptCount: 0,
      },
      {
        profile: '2. Small solo app (3 skills in AGENTS.md, small pastes)',
        withoutStaticTok: baseSystemPromptTok + Math.round((monolithicAgentsMdTok * 3) / 8),
        pastePerContextSessionTok: Math.round(paste4DecisionsTok * 0.5),
        skillsInPromptCount: 3,
      },
      {
        profile: '3. Active product (this benchmark: 8 skills, 35+ notes)',
        withoutStaticTok: withoutStatic,
        pastePerContextSessionTok: paste4DecisionsTok,
        skillsInPromptCount: 8,
      },
      {
        profile: '4. Heavy team workspace (15 skills, large docs/handoffs)',
        withoutStaticTok: baseSystemPromptTok + Math.round((monolithicAgentsMdTok * 15) / 8),
        pastePerContextSessionTok: Math.round(paste4DecisionsTok * 1.8),
        skillsInPromptCount: 15,
      },
    ].map((prof) => {
      // Simulate 10 sessions (3 quick, 4 context-heavy, 2 skill, 1 handoff/screenshot)
      const wOut = sumMetrics(
        pairs.map((p, idx) =>
          simulateSession({
            ...p.without,
            staticPrefixTokens: prof.withoutStaticTok,
            injectedInputByTurn:
              idx < 3
                ? {}
                : prof.pastePerContextSessionTok === 0
                  ? { 0: 300 }
                  : idx === 3 || idx === 4
                    ? { 0: prof.pastePerContextSessionTok }
                    : p.without.injectedInputByTurn,
            extraOutputByTurn:
              prof.pastePerContextSessionTok === 0 ? undefined : p.without.extraOutputByTurn,
          }),
        ),
      )
      const wIn = sumMetrics(
        pairs.map((p, idx) =>
          simulateSession({
            ...p.withLocal,
            injectedInputByTurn:
              prof.pastePerContextSessionTok === 0 && idx >= 3
                ? { 0: 250 }
                : p.withLocal.injectedInputByTurn,
            extraOutputByTurn:
              prof.pastePerContextSessionTok === 0 ? undefined : p.withLocal.extraOutputByTurn,
          }),
        ),
      )
      return {
        profile: prof.profile,
        withoutCostCached: wOut.costUnitsWithCache,
        withFixnoteCostCached: wIn.costUnitsWithCache,
        cachedCostSavedPct: pctSaved(wOut.costUnitsWithCache, wIn.costUnitsWithCache),
        rawInputSavedPct: pctSaved(wOut.rawInputTokens, wIn.rawInputTokens),
      }
    })

    const report = {
      generatedAt: new Date().toISOString().slice(0, 10),
      tokenizer: tok.name,
      exactBpe: tok.exact,
      assumptions: {
        sessionsPerWeek: pairs.length,
        turnsPerSession: 6,
        cacheReadDiscountPct: 90,
        outputToInputPriceRatio: OUTPUT_PRICE_MULTIPLIER,
        monolithicAgentsMdTokens: monolithicAgentsMdTok,
        fixnoteLocalStartupTokens: localMcpStartupTok,
        fixnoteRemoteStartupTokens: remoteMcpStartupTok,
        fixnoteReadFilteredStartupTokens: localReadFilteredTok,
      },
      weeklySummary: {
        withoutFixnote: weekWithout,
        withFixnoteLocal: weekWithLocal,
        withFixnoteRemote: weekWithRemote,
        withFixnoteReadFilteredProjected: weekWithReadFiltered,
        savingsLocal: {
          rawInputPct: pctSaved(weekWithout.rawInputTokens, weekWithLocal.rawInputTokens),
          cachedEffectiveInputPct: pctSaved(
            weekWithout.cachedEffectiveInputTokens,
            weekWithLocal.cachedEffectiveInputTokens,
          ),
          outputPct: pctSaved(weekWithout.outputTokens, weekWithLocal.outputTokens),
          costNoCachePct: pctSaved(weekWithout.costUnitsNoCache, weekWithLocal.costUnitsNoCache),
          costWithCachePct: pctSaved(
            weekWithout.costUnitsWithCache,
            weekWithLocal.costUnitsWithCache,
          ),
        },
        savingsRemote: {
          rawInputPct: pctSaved(weekWithout.rawInputTokens, weekWithRemote.rawInputTokens),
          costWithCachePct: pctSaved(
            weekWithout.costUnitsWithCache,
            weekWithRemote.costUnitsWithCache,
          ),
        },
      },
      sessions: sessionRows,
      breakEvenProfiles: profiles,
    }

    if (jsonMode) {
      console.log(JSON.stringify(report, null, 2))
      return
    }

    console.log('\n=== AI Agent Workflow Benchmark: Without Fixnote vs With Fixnote MCP ===')
    console.log(`Date:      ${report.generatedAt}`)
    console.log(`Tokenizer: ${report.tokenizer}`)
    console.log(
      `Model:     10 sessions/week × 6 turns (60 turns total), 90% prompt-cache discount on repeated turns, 1:4 in:out price ratio\n`,
    )

    console.log('1. Per-Session Breakdown (Without Fixnote vs With Fixnote Local MCP)')
    console.table(
      sessionRows.map((r) => ({
        Session: `${r.id}. ${r.label}`,
        'Peak ctx (No FN)': r.without.peakContextTokens,
        'Peak ctx (FN)': r.withLocal.peakContextTokens,
        'Peak Δ': fmtPct(r.peakSavedPct),
        'Raw in Δ': fmtPct(r.rawInputSavedPct),
        'Cached cost Δ': fmtPct(r.cachedCostSavedPct),
      })),
    )

    console.log('\n2. Full Week Totals (10 sessions / 60 turns)')
    console.table([
      {
        Setup: 'Without Fixnote (AGENTS.md + manual paste + vision)',
        'Raw input': weekWithout.rawInputTokens,
        'Cached input': weekWithout.cachedEffectiveInputTokens,
        Output: weekWithout.outputTokens,
        'Cost (no cache)': weekWithout.costUnitsNoCache,
        'Cost (90% cache)': weekWithout.costUnitsWithCache,
        'Savings (cached)': 'baseline',
      },
      {
        Setup: 'With Fixnote Local MCP (write, 17 tools)',
        'Raw input': weekWithLocal.rawInputTokens,
        'Cached input': weekWithLocal.cachedEffectiveInputTokens,
        Output: weekWithLocal.outputTokens,
        'Cost (no cache)': weekWithLocal.costUnitsNoCache,
        'Cost (90% cache)': weekWithLocal.costUnitsWithCache,
        'Savings (cached)': fmtPct(
          pctSaved(weekWithout.costUnitsWithCache, weekWithLocal.costUnitsWithCache),
        ),
      },
      {
        Setup: 'With Fixnote Remote MCP (write, 14 tools)',
        'Raw input': weekWithRemote.rawInputTokens,
        'Cached input': weekWithRemote.cachedEffectiveInputTokens,
        Output: weekWithRemote.outputTokens,
        'Cost (no cache)': weekWithRemote.costUnitsNoCache,
        'Cost (90% cache)': weekWithRemote.costUnitsWithCache,
        'Savings (cached)': fmtPct(
          pctSaved(weekWithout.costUnitsWithCache, weekWithRemote.costUnitsWithCache),
        ),
      },
      {
        Setup: 'With Fixnote Local MCP (read-only default, 8 tools)',
        'Raw input': weekWithReadFiltered.rawInputTokens,
        'Cached input': weekWithReadFiltered.cachedEffectiveInputTokens,
        Output: weekWithReadFiltered.outputTokens,
        'Cost (no cache)': weekWithReadFiltered.costUnitsNoCache,
        'Cost (90% cache)': weekWithReadFiltered.costUnitsWithCache,
        'Savings (cached)': fmtPct(
          pctSaved(weekWithout.costUnitsWithCache, weekWithReadFiltered.costUnitsWithCache),
        ),
      },
    ])

    console.log('\n3. Honest Break-Even Check (When Fixnote MCP saves tokens vs when it does NOT)')
    console.table(
      profiles.map((p) => ({
        Profile: p.profile,
        'Without FN (cached cost)': p.withoutCostCached,
        'With FN Local (cached cost)': p.withFixnoteCostCached,
        'Raw input Δ': fmtPct(p.rawInputSavedPct),
        'Cached cost Δ': fmtPct(p.cachedCostSavedPct),
      })),
    )
  } finally {
    await db.close()
    rmSync(tmpDir, { recursive: true, force: true })
  }
}

await run()
