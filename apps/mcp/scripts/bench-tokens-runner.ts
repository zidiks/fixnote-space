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

// ── Tokenizer (exact BPE via `gpt-tokenizer` when available, honest fallback otherwise) ──────

interface Tokenizer {
  readonly name: string
  readonly exact: boolean
  count(text: string): number
  countCl100k?(text: string): number
}

interface GptTokenizerModule {
  encode: (text: string) => number[]
}

function loadTokenizer(): Tokenizer {
  const req = createRequire(import.meta.url)
  const candidates: string[] = ['gpt-tokenizer']
  const pathEntries = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  for (const entry of pathEntries) {
    if (entry.toLowerCase().includes('dlx') || entry.toLowerCase().includes('gpt-tokenizer')) {
      candidates.push(resolve(entry, '..', 'gpt-tokenizer'))
    }
  }
  for (const modPath of candidates) {
    try {
      const o200k = req(modPath) as GptTokenizerModule
      let cl100k: GptTokenizerModule | null = null
      try {
        cl100k = req(
          modPath === 'gpt-tokenizer'
            ? 'gpt-tokenizer/encoding/cl100k_base'
            : join(modPath, 'encoding', 'cl100k_base'),
        ) as GptTokenizerModule
      } catch {
        cl100k = null
      }
      return {
        name: 'gpt-tokenizer (o200k_base: GPT-4o / GPT-5 / Codex)',
        exact: true,
        count: (text) => o200k.encode(text).length,
        ...(cl100k ? { countCl100k: (text: string) => cl100k.encode(text).length } : {}),
      }
    } catch {
      // Try next candidate
    }
  }

  // Fallback heuristic calibrated separately for Cyrillic (~2.2 chars/tok) vs Latin/JSON (~3.8 chars/tok).
  return {
    name: 'heuristic fallback (pass via pnpm --package=gpt-tokenizer dlx for exact BPE)',
    exact: false,
    count(text) {
      let cyrillic = 0
      for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i)
        if (code >= 0x0400 && code <= 0x04ff) cyrillic++
      }
      const other = text.length - cyrillic
      return Math.ceil(cyrillic / 2.2 + other / 3.8)
    },
  }
}

// ── Authentic Notion REST API v1 Block JSON serializer (for apples-to-apples format comparison) ──

interface NotionRichText {
  type: 'text'
  text: { content: string; link: null }
  annotations: {
    bold: boolean
    italic: boolean
    strikethrough: boolean
    underline: boolean
    code: boolean
    color: 'default'
  }
  plain_text: string
  href: null
}

function richText(content: string): NotionRichText[] {
  return [
    {
      type: 'text',
      text: { content, link: null },
      annotations: {
        bold: false,
        italic: false,
        strikethrough: false,
        underline: false,
        code: false,
        color: 'default',
      },
      plain_text: content,
      href: null,
    },
  ]
}

/**
 * Converts Markdown into the exact JSON envelope returned by Notion REST API v1
 * (`GET /v1/blocks/{page_id}/children`) so Markdown vs Block-JSON comparisons use identical data.
 */
function markdownToNotionBlocksJson(pageId: string, markdown: string): string {
  const user = { object: 'user', id: '00000000-0000-4000-8000-000000000001' }
  const created = '2026-11-18T10:15:00.000Z'
  const edited = '2026-12-01T14:42:00.000Z'
  const lines = markdown.split('\n').filter((l) => l.trim().length > 0)
  const results = lines.map((raw, idx) => {
    const id = `10000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`
    const base = {
      object: 'block',
      id,
      parent: { type: 'page_id', page_id: pageId },
      created_time: created,
      last_edited_time: edited,
      created_by: user,
      last_edited_by: user,
      has_children: false,
      archived: false,
      in_trash: false,
    }
    if (raw.startsWith('# ')) {
      return {
        ...base,
        type: 'heading_1',
        heading_1: { rich_text: richText(raw.slice(2)), is_toggleable: false, color: 'default' },
      }
    }
    if (raw.startsWith('## ')) {
      return {
        ...base,
        type: 'heading_2',
        heading_2: { rich_text: richText(raw.slice(3)), is_toggleable: false, color: 'default' },
      }
    }
    if (raw.startsWith('### ')) {
      return {
        ...base,
        type: 'heading_3',
        heading_3: { rich_text: richText(raw.slice(4)), is_toggleable: false, color: 'default' },
      }
    }
    if (raw.startsWith('- [ ] ') || raw.startsWith('- [x] ')) {
      return {
        ...base,
        type: 'to_do',
        to_do: {
          rich_text: richText(raw.slice(6)),
          checked: raw.startsWith('- [x] '),
          color: 'default',
        },
      }
    }
    if (raw.startsWith('- ')) {
      return {
        ...base,
        type: 'bulleted_list_item',
        bulleted_list_item: { rich_text: richText(raw.slice(2)), color: 'default' },
      }
    }
    return {
      ...base,
      type: 'paragraph',
      paragraph: { rich_text: richText(raw), color: 'default' },
    }
  })
  return JSON.stringify({
    object: 'list',
    results,
    next_cursor: null,
    has_more: false,
    type: 'block',
    block: {},
    request_id: '2f8c4a10-6b3e-4d9c-9f02-000000000099',
  })
}

// ── Synthetic deterministic corpus (60 notes, 8 Agent Skills, 1 OCR image note) ─────────────

function makeParagraph(seed: number, topic: string): string {
  const sentences = [
    `In iteration ${seed}, the team reviewed ${topic} across desktop (Windows WebView2, macOS WKWebView) and web clients.`,
    `Measured latency stayed within budget after moving background indexing out of the editor transaction loop.`,
    `Every write goes through NotesRepo so dirty flags and local revisions stay monotonic before encrypted sync runs.`,
    `We documented the rollback path and verified that offline edits merge cleanly once connectivity returns.`,
    `Команда зафиксировала компромиссы по ${topic}: ключи шифрования остаются на устройстве, сервер хранит только шифротекст.`,
  ]
  return sentences.join(' ')
}

function buildLongArchitectureSpec(): string {
  const sections: string[] = [
    '# Sync Architecture, Conflict Resolution & E2EE Recovery Spec',
    '',
    '## Overview',
    'Fixnote stores all personal notes locally in SQLite and encrypts every payload on the device before uploading ciphertext to Supabase. Keys derive from a 12-word recovery phrase that never leaves the client.',
    '',
    '## Sync Conflict Resolution Decision',
    'When two devices edit the same lines offline, sync never silently overwrites either copy. The server version remains in the primary note, while the divergent local text is saved into the local sync_conflicts table and surfaced in ConflictBanner for side-by-side comparison and settleConflict resolution.',
    'Daily notes for the same calendar date are merged deterministically via mergeDailyNotes so every device converges without duplicate day entries.',
    '',
    '## E2EE Recovery Phrase Policy',
    'Viewing the 12-word recovery phrase in Settings requires confirming a one-time verification code sent to the account email. Unbinding a device wipes local notes, FTS indexes, embeddings, and derived OCR caches while keeping device UI preferences.',
    '',
  ]

  const topics = [
    'delta sync batching and cursor pagination',
    'Realtime sync_pulses without leaking sealed blobs',
    'Yjs shared folder layout projection and role checks',
    'attachment blob encryption and storage cleanup windows',
    'FTS5 stemming and cross-script transliteration',
    'Protected Fragments redaction before AI and MCP',
    'Remote MCP Durable Object hibernation and rate limiting',
    'on-device Whisper and GigaAM pause segmentation',
    'Tesseract OCR caching and PDF page extraction',
    'MSIX excluded directories and desktop tray lifecycle',
    'tanStack query optimistic cache updates on save',
    'virtualized note lists and deferred opening',
  ]
  for (let i = 0; i < topics.length; i++) {
    const topic = topics[i] as string
    sections.push(`## ${i + 1}. ${topic}`)
    sections.push('')
    sections.push(makeParagraph(i + 1, topic))
    sections.push('')
    sections.push(`- [x] Verify unit and integration coverage for ${topic}`)
    sections.push(`- [x] Confirm zero plaintext leakage in server logs for ${topic}`)
    sections.push(`- [ ] Re-measure p95 latency on installed WebView2 after next release`)
    sections.push('')
    sections.push(makeParagraph(i + 101, `${topic} edge cases`))
    sections.push('')
  }
  return sections.join('\n')
}

function buildLongEditableDoc(): string {
  const parts: string[] = [
    '# Q4 Product Roadmap & Release Notes Draft',
    '',
    'This document tracks the full engineering, design, and marketing deliverables for Q4.',
    '',
  ]
  for (let i = 1; i <= 26; i++) {
    parts.push(`## Milestone ${i}: Workstream ${i}`)
    parts.push('')
    if (i === 14) {
      parts.push(
        'Target launch window for Remote MCP directory submission is December 10, 2026. Current status: waiting for final OAuth consent copy review and rate-limit stress test.',
      )
    } else {
      parts.push(makeParagraph(i, `Q4 workstream ${i} deliverables and acceptance criteria`))
    }
    parts.push('')
    parts.push(`- Owner: Core Platform Squad ${((i - 1) % 3) + 1}`)
    parts.push(`- Verification: pnpm check, landing build, and desktop smoke suite`)
    parts.push('')
  }
  return parts.join('\n')
}

function buildSkillMarkdown(index: number, slug: string, name: string, summary: string): string {
  const lines = [
    '---',
    `name: ${name}`,
    `slug: ${slug}`,
    `description: "${summary}"`,
    'version: 1',
    'scope: global',
    'fixnote: skill',
    '---',
    '',
    `# ${name}`,
    '',
    summary,
    '',
    '## Checklist & Rules',
    '',
  ]
  for (let step = 1; step <= 8; step++) {
    lines.push(
      `${step}. Step ${step} for ${name}: verify inputs, check invariants against the codebase, record exact command outputs, and avoid unverified claims (rule #${index}.${step}).`,
    )
  }
  lines.push('')
  lines.push('## Output Format')
  lines.push('')
  lines.push(makeParagraph(index * 10, `${name} reporting format and edge cases`))
  return lines.join('\n')
}

// ── Helpers ─────────────────────────────────────────────────────────────────────────────────

function pctSaved(baseline: number, optimized: number): number {
  if (baseline <= 0) return 0
  return Math.round(((baseline - optimized) / baseline) * 1000) / 10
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

// ── Main benchmark ──────────────────────────────────────────────────────────────────────────

async function run() {
  const jsonMode = process.argv.includes('--json')
  const tok = loadTokenizer()

  const tmpDir = mkdtempSync(join(tmpdir(), 'fixnote-bench-blobs-'))
  const db = openNodeSqlite(':memory:')

  try {
    await prepareDatabase(db)
    const repo = new NotesRepo(db)

    // Create 5 folders and 60 realistic notes.
    const fEng = await repo.createFolder('Engineering')
    const fProd = await repo.createFolder('Product')
    const fMeet = await repo.createFolder('Meetings')
    const fMkt = await repo.createFolder('Marketing')
    const fPers = await repo.createFolder('Personal')

    const specNote = await repo.createNote({
      content: buildLongArchitectureSpec(),
      folderId: fEng.id,
    })
    const editableDoc = await repo.createNote({
      content: buildLongEditableDoc(),
      folderId: fProd.id,
    })

    // Add 11 more notes in Engineering (12 total in Engineering folder).
    const engNotes: string[] = [specNote.content]
    for (let i = 1; i <= 11; i++) {
      const content = [
        `# Engineering Note ${i}: Subsystem ${i}`,
        '',
        makeParagraph(i, `subsystem ${i} implementation notes`),
        '',
        makeParagraph(i + 50, `telemetry and error handling for subsystem ${i}`),
        '',
        makeParagraph(i + 90, `sync queue and SQLite WAL behavior ${i}`),
      ].join('\n')
      await repo.createNote({ content, folderId: fEng.id })
      engNotes.push(content)
    }

    // Add 45 more notes across Product, Meetings, Marketing, Personal (total 58 regular notes + 2 special = 60).
    const allRegularNotes: string[] = [...engNotes, editableDoc.content]
    const otherFolders = [fProd.id, fMeet.id, fMkt.id, fPers.id]
    const otherTopics = [
      'weekly sprint retrospective',
      'customer interview notes',
      'landing page copy audit',
      'macOS code signing and notarization',
      'billing webhook idempotency',
      'onboarding flow friction log',
      'voice dictation pause tuning',
      'browser extension capture rules',
      'Spanish localization glossary',
    ]
    for (let i = 0; i < 45; i++) {
      const folderId = otherFolders[i % otherFolders.length] as string
      const topic = otherTopics[i % otherTopics.length] as string
      const content = [
        `# Note ${i + 1}: ${topic}`,
        '',
        makeParagraph(i + 200, topic),
        '',
        makeParagraph(i + 300, `${topic} follow-up tasks`),
        '',
        `- [ ] Follow up on ${topic} item #${i + 1}`,
      ].join('\n')
      await repo.createNote({ content, folderId })
      allRegularNotes.push(content)
    }

    // Note #59: Short 200-word note (for honest single-turn edge case).
    const shortNoteContent = [
      '# Coffee Roasters to Try in Lisbon',
      '',
      'Collected recommendations from friends before the spring trip. Keep this list short and check opening hours on Sundays.',
      '',
      '- Fabrica Coffee Roasters (Rua das Portas de Santo Antao): washed Ethiopian filter and light espresso roast, opens 08:30.',
      '- Comoba (Rua de Sao Paulo): good matcha and batch brew, laptops allowed only at the back table before noon.',
      '- Copenhagen Coffee Lab (Principe Real): reliable cardamom buns and dark-roast oat flat white for early mornings.',
      '- Buna Specialty Coffee (Santos): tiny bar, rotating Nordic roasters, cashless only, closes at 17:00.',
      '- Hello Kristof (Rua do Poco dos Negros): magazines, quiet weekday mornings, great pour-over.',
      '',
      'Budget reminder: grab two 250g whole-bean bags on the last morning for home.',
    ].join('\n')
    const shortNote = await repo.createNote({ content: shortNoteContent, folderId: fPers.id })

    // Note #60: Note with a receipt/screenshot image + local OCR text.
    await db.execute(
      "INSERT INTO attachments (id, mime, size, created_at) VALUES ('rcpt01', 'image/png', 184320, 1)",
    )
    const ocrNote = await repo.createNote({
      content:
        '# Cloud Invoice Screenshot\n\nSaved receipt from November infrastructure billing.\n\n![Invoice screenshot](attachment:rcpt01)',
      folderId: fPers.id,
    })
    await new ImageTexts(db).set(
      'rcpt01',
      'Cloudflare Inc. Invoice #INV-2026-1142\nDate: 2026-11-28\nWorkers Paid Plan: $5.00\nR2 Storage: $0.45\nTotal Paid: $5.45 USD',
    )

    // Create 8 realistic Agent Skills (isolated from regular notes).
    const skillDefs: readonly [string, string, string][] = [
      [
        'fixnote-release-checklist',
        'Fixnote Release Checklist',
        'Step-by-step release verification for Windows pnpm, cargo fmt, Supabase, Relay, Desktop build.',
      ],
      [
        'fixnote-content',
        'Fixnote Content',
        'Writes, edits, and fact-checks Fixnote social posts and blog articles across EN, ES, and RU.',
      ],
      [
        'sql-migration-review',
        'SQL Migration Review',
        'Audits Supabase Postgres migrations for RLS policies, lock safety, and OAuth client restrictions.',
      ],
      [
        'i18n-locale-sync',
        'i18n Locale Sync',
        'Checks en/es/ru key parity, placeholders, and natural phrasing across app and landing locales.',
      ],
      [
        'security-privacy-audit',
        'Security & Privacy Audit',
        'Verifies E2EE boundaries, Protected Fragments redaction, and local-only network isolation.',
      ],
      [
        'incident-postmortem',
        'Incident Postmortem',
        'Structures blameless engineering postmortems with timeline, root cause, and concrete action items.',
      ],
      [
        'seo-geo-check',
        'SEO & GEO Check',
        'Validates title lengths, meta descriptions, JSON-LD schema, hreflang pairs, and AI citation blocks.',
      ],
      [
        'pr-review-checklist',
        'PR Review Checklist',
        'Reviews TypeScript strictness, NotesRepo dirty-flag usage, and TanStack Query invalidation.',
      ],
    ]
    const allSkillsMarkdown: string[] = []
    for (let i = 0; i < skillDefs.length; i++) {
      const [slug, name, summary] = skillDefs[i] as [string, string, string]
      const md = buildSkillMarkdown(i + 1, slug, name, summary)
      allSkillsMarkdown.push(md)
      await repo.createNote({ content: md })
    }

    // Connect real MCP Client <-> real Fixnote Local MCP Server over InMemoryTransport.
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    const blobs = fileBlobStore(join(tmpDir, 'blobs'))
    const server = createServer(db, blobs)
    await server.connect(serverSide)
    const client = new Client({ name: 'bench-client', version: '1.0.0' })
    await client.connect(clientSide)

    // ── 1. Startup Context Tax (`initialize` instructions + `tools/list`) ───────────────────
    const localInstructions = client.getInstructions() ?? ''
    // Default access is read-only (8 tools).
    const localReadList = await client.listTools()
    const localReadToolsJson = JSON.stringify(localReadList.tools)
    const localReadOnlyTok = tok.count(localReadToolsJson) + tok.count(localInstructions)

    // Measure full (19 tools) and write (17 tools).
    await db.execute("INSERT INTO kv (key, value) VALUES ('mcp.access', 'full')")
    const localFullList = await client.listTools()
    const localFullToolsJson = JSON.stringify(localFullList.tools)
    const localFullStartupTok = tok.count(localFullToolsJson) + tok.count(localInstructions)

    await db.execute("UPDATE kv SET value = 'write' WHERE key = 'mcp.access'")
    const localList = await client.listTools()
    const localToolsJson = JSON.stringify(localList.tools)
    const localStartupTok = tok.count(localToolsJson) + tok.count(localInstructions)

    const remoteTools = remoteToolList('write')
    const remoteToolsJson = JSON.stringify(remoteTools)
    const remoteStartupTok = tok.count(remoteToolsJson) + tok.count(REMOTE_INSTRUCTIONS)

    const remoteReadTools = remoteToolList('read')
    const remoteReadToolsJson = JSON.stringify(remoteReadTools)
    const remoteReadOnlyTok = tok.count(remoteReadToolsJson) + tok.count(REMOTE_INSTRUCTIONS)

    // ── 2. Scenario A: Read 1 long spec (Markdown vs Notion REST API v1 Block JSON) ─────────
    const getSpecRes = await client.callTool({ name: 'get_note', arguments: { id: specNote.id } })
    const fixnoteSpecText = textOfToolResult(getSpecRes)
    const notionSpecJson = markdownToNotionBlocksJson(specNote.id, specNote.content)
    const specMarkdownTok = tok.count(fixnoteSpecText)
    const specNotionJsonTok = tok.count(notionSpecJson)

    // ── 3. Scenario B: Search & Answer across 60 notes ──────────────────────────────────────
    const searchRes = await client.callTool({
      name: 'search_notes',
      arguments: { query: 'sync conflicts E2EE recovery phrase', limit: 8 },
    })
    const searchText = textOfToolResult(searchRes)
    const searchOnlyTok = tok.count(searchText)
    const searchPlusGetTok = searchOnlyTok + specMarkdownTok

    // Baselines for Scenario B:
    const pasteEngFolderTok = tok.count(engNotes.join('\n\n---\n\n'))
    const pasteWholeLibraryTok = tok.count(allRegularNotes.join('\n\n---\n\n'))
    const top8FullNotes = engNotes.slice(0, 8)
    const naiveTop8MarkdownTok = tok.count(top8FullNotes.join('\n\n---\n\n'))
    const naiveTop8NotionJsonTok = tok.count(
      top8FullNotes.map((md, idx) => markdownToNotionBlocksJson(`page-${idx}`, md)).join('\n'),
    )
    // 5 real queries across 5 different topics in 1 session:
    const sessionQueries = [
      'sync conflicts E2EE recovery phrase',
      'billing webhook idempotency',
      'macOS code signing notarization',
      'voice dictation pause tuning',
      'landing page copy audit',
    ]
    let fiveQuerySearchTok = 0
    for (const q of sessionQueries) {
      const r = await client.callTool({ name: 'search_notes', arguments: { query: q, limit: 8 } })
      fiveQuerySearchTok += tok.count(textOfToolResult(r))
    }
    const fiveQuerySessionLocalTok = localStartupTok + fiveQuerySearchTok

    // ── 4. Scenario C: Surgical edit of 1 paragraph in ~2,400-word note ─────────────────────
    const getEditableRes = await client.callTool({
      name: 'get_note',
      arguments: { id: editableDoc.id },
    })
    const editableNoteText = textOfToolResult(getEditableRes)
    const readEditableTok = tok.count(editableNoteText)

    const oldPassage =
      'Target launch window for Remote MCP directory submission is December 10, 2026. Current status: waiting for final OAuth consent copy review and rate-limit stress test.'
    const newPassage =
      'Target launch window for Remote MCP directory submission is December 15, 2026. Current status: OAuth consent copy approved; stress test passed at 50 req/s.'

    // Execute real edit_note via MCP to verify it succeeds cleanly.
    const editArgs = { id: editableDoc.id, find: oldPassage, replace: newPassage }
    const editRes = await client.callTool({ name: 'edit_note', arguments: editArgs })
    const editResText = textOfToolResult(editRes)
    if (editRes.isError) throw new Error(`edit_note failed: ${editResText}`)

    const fullRewrittenContent = editableDoc.content.replace(oldPassage, newPassage)
    const updateArgs = { id: editableDoc.id, content: fullRewrittenContent }

    // Model output tokens = tool call arguments JSON; input tokens = read note + tool response.
    const editOutTok = tok.count(JSON.stringify(editArgs))
    const updateOutTok = tok.count(JSON.stringify(updateArgs))
    const editInTok = readEditableTok + tok.count(editResText)
    const updateInTok =
      readEditableTok + tok.count('Updated "Q4 Product Roadmap & Release Notes Draft".')
    // Weighted API cost units assuming standard 1:4 input:output price ratio (e.g., $2.50 in / $10 out).
    const editWeightedCost = editInTok + editOutTok * 4
    const updateWeightedCost = updateInTok + updateOutTok * 4

    // ── 5. Scenario D: Agent Skills (8 skills, 1 needed) ────────────────────────────────────
    const listSkillsRes = await client.callTool({ name: 'list_skills', arguments: {} })
    const getSkillRes = await client.callTool({
      name: 'get_skill',
      arguments: { slug: 'fixnote-release-checklist' },
    })
    const skillsStaticPromptTok = tok.count(allSkillsMarkdown.join('\n\n---\n\n'))
    const skillsMcpOnDemandTok =
      tok.count(textOfToolResult(listSkillsRes)) + tok.count(textOfToolResult(getSkillRes))

    // ── 6. Scenario E: Screenshot/receipt note (inline OCR vs Vision image tokens) ──────────
    const getOcrRes = await client.callTool({ name: 'get_note', arguments: { id: ocrNote.id } })
    const ocrNoteText = textOfToolResult(getOcrRes)
    const ocrInlineTok = tok.count(ocrNoteText)
    // Standard vision token formulas for a single 1280x900 screenshot:
    // OpenAI high-detail: 85 base + 170 * 6 tiles (512x512 grid over scaled 1280x900) = 1,105 tokens
    // Anthropic Claude: ceil((1280 * 900) / 750) = 1,536 tokens
    const visionOpenAiTok = 1105 + tok.count(ocrNote.content)
    const visionClaudeTok = 1536 + tok.count(ocrNote.content)

    // ── 7. Scenario F: Honest edge case (1-turn question on 1 short 200-word note) ──────────
    const shortSearchRes = await client.callTool({
      name: 'search_notes',
      arguments: { query: 'Lisbon coffee roasters', limit: 3 },
    })
    const shortGetRes = await client.callTool({
      name: 'get_note',
      arguments: { id: shortNote.id },
    })
    const shortPasteTok = tok.count(shortNoteContent)
    const shortMcpOneTurnTok =
      localStartupTok +
      tok.count(textOfToolResult(shortSearchRes)) +
      tok.count(textOfToolResult(shortGetRes))

    const report = {
      generatedAt: new Date().toISOString().slice(0, 10),
      tokenizer: tok.name,
      exactBpe: tok.exact,
      corpus: {
        regularNotes: 60,
        agentSkills: skillDefs.length,
        engineeringFolderNotes: engNotes.length,
      },
      startupContextTax: {
        localFull: {
          tools: localFullList.tools.length,
          schemasTokens: tok.count(localFullToolsJson),
          instructionsTokens: tok.count(localInstructions),
          totalTokens: localFullStartupTok,
        },
        localWrite: {
          tools: localList.tools.length,
          schemasTokens: tok.count(localToolsJson),
          instructionsTokens: tok.count(localInstructions),
          totalTokens: localStartupTok,
        },
        localReadOnly: {
          tools: localReadList.tools.length,
          schemasTokens: tok.count(localReadToolsJson),
          instructionsTokens: tok.count(localInstructions),
          totalTokens: localReadOnlyTok,
          savedVsFullPct: pctSaved(localFullStartupTok, localReadOnlyTok),
        },
        remoteWrite: {
          tools: remoteTools.length,
          schemasTokens: tok.count(remoteToolsJson),
          instructionsTokens: tok.count(REMOTE_INSTRUCTIONS),
          totalTokens: remoteStartupTok,
        },
        remoteReadOnly: {
          tools: remoteReadTools.length,
          schemasTokens: tok.count(remoteReadToolsJson),
          instructionsTokens: tok.count(REMOTE_INSTRUCTIONS),
          totalTokens: remoteReadOnlyTok,
          savedVsWritePct: pctSaved(remoteStartupTok, remoteReadOnlyTok),
        },
      },
      scenarios: {
        readLongSpec: {
          notionBlockJsonTokens: specNotionJsonTok,
          fixnoteMarkdownTokens: specMarkdownTok,
          savedPct: pctSaved(specNotionJsonTok, specMarkdownTok),
        },
        searchAcross60Notes: {
          pasteEngineeringFolderTokens: pasteEngFolderTok,
          pasteWholeLibraryTokens: pasteWholeLibraryTok,
          naiveTop8MarkdownTokens: naiveTop8MarkdownTok,
          naiveTop8NotionJsonTokens: naiveTop8NotionJsonTok,
          fixnoteSearchSnippetsTokens: searchOnlyTok,
          fixnoteSearchPlusGetNoteTokens: searchPlusGetTok,
          oneTurnWithLocalTaxTokens: localStartupTok + searchOnlyTok,
          oneTurnWithRemoteTaxTokens: remoteStartupTok + searchOnlyTok,
          fiveQuerySessionLocalTokens: fiveQuerySessionLocalTok,
          savedSearchOnlyVsFolderPct: pctSaved(pasteEngFolderTok, searchOnlyTok),
          savedOneTurnLocalVsFolderPct: pctSaved(
            pasteEngFolderTok,
            localStartupTok + searchOnlyTok,
          ),
          savedSearchPlusGetVsFolderPct: pctSaved(pasteEngFolderTok, searchPlusGetTok),
          savedFiveQuerySessionVsLibraryPct: pctSaved(
            pasteWholeLibraryTok,
            fiveQuerySessionLocalTok,
          ),
          savedSearchOnlyVsTop8NotionJsonPct: pctSaved(naiveTop8NotionJsonTok, searchOnlyTok),
        },
        surgicalEditLongNote: {
          updateNoteOutputTokens: updateOutTok,
          editNoteOutputTokens: editOutTok,
          outputSavedPct: pctSaved(updateOutTok, editOutTok),
          updateNoteWeightedCostUnits: updateWeightedCost,
          editNoteWeightedCostUnits: editWeightedCost,
          weightedCostSavedPct: pctSaved(updateWeightedCost, editWeightedCost),
        },
        agentSkillsProgressiveDisclosure: {
          staticAll8SkillsTokens: skillsStaticPromptTok,
          mcpListPlus1SkillTokens: skillsMcpOnDemandTok,
          savedPct: pctSaved(skillsStaticPromptTok, skillsMcpOnDemandTok),
        },
        screenshotWithLocalOcr: {
          visionOpenAiHighDetailTokens: visionOpenAiTok,
          visionClaudeTokens: visionClaudeTok,
          fixnoteInlineOcrTokens: ocrInlineTok,
          savedVsOpenAiVisionPct: pctSaved(visionOpenAiTok, ocrInlineTok),
          savedVsClaudeVisionPct: pctSaved(visionClaudeTok, ocrInlineTok),
        },
        honestEdgeCaseShortNote1Turn: {
          manualCopyPasteTokens: shortPasteTok,
          fixnoteMcp1TurnWithTaxTokens: shortMcpOneTurnTok,
          deltaPct: pctSaved(shortPasteTok, shortMcpOneTurnTok),
        },
      },
    }

    if (jsonMode) {
      console.log(JSON.stringify(report, null, 2))
      return
    }

    // Pretty terminal report
    console.log('\n=== Fixnote MCP Synthetic Token Benchmark ===')
    console.log(`Date:      ${report.generatedAt}`)
    console.log(`Tokenizer: ${report.tokenizer}`)
    console.log(
      `Corpus:    ${report.corpus.regularNotes} notes (EN+RU), ${report.corpus.agentSkills} Agent Skills, 1 OCR image note\n`,
    )

    console.log('1. Startup Context Tax (tools/list + instructions)')
    console.table([
      {
        Server: 'Fixnote Local MCP (full)',
        Tools: report.startupContextTax.localFull.tools,
        Schemas: report.startupContextTax.localFull.schemasTokens,
        Instructions: report.startupContextTax.localFull.instructionsTokens,
        'Total (o200k)': report.startupContextTax.localFull.totalTokens,
        Delta: 'baseline',
      },
      {
        Server: 'Fixnote Local MCP (write)',
        Tools: report.startupContextTax.localWrite.tools,
        Schemas: report.startupContextTax.localWrite.schemasTokens,
        Instructions: report.startupContextTax.localWrite.instructionsTokens,
        'Total (o200k)': report.startupContextTax.localWrite.totalTokens,
        Delta: fmtPct(
          pctSaved(
            report.startupContextTax.localFull.totalTokens,
            report.startupContextTax.localWrite.totalTokens,
          ),
        ),
      },
      {
        Server: 'Fixnote Local MCP (read-only, default)',
        Tools: report.startupContextTax.localReadOnly.tools,
        Schemas: report.startupContextTax.localReadOnly.schemasTokens,
        Instructions: report.startupContextTax.localReadOnly.instructionsTokens,
        'Total (o200k)': report.startupContextTax.localReadOnly.totalTokens,
        Delta: fmtPct(report.startupContextTax.localReadOnly.savedVsFullPct),
      },
      {
        Server: 'Fixnote Remote MCP (write)',
        Tools: report.startupContextTax.remoteWrite.tools,
        Schemas: report.startupContextTax.remoteWrite.schemasTokens,
        Instructions: report.startupContextTax.remoteWrite.instructionsTokens,
        'Total (o200k)': report.startupContextTax.remoteWrite.totalTokens,
        Delta: fmtPct(
          pctSaved(
            report.startupContextTax.localFull.totalTokens,
            report.startupContextTax.remoteWrite.totalTokens,
          ),
        ),
      },
      {
        Server: 'Fixnote Remote MCP (read-only, default)',
        Tools: report.startupContextTax.remoteReadOnly.tools,
        Schemas: report.startupContextTax.remoteReadOnly.schemasTokens,
        Instructions: report.startupContextTax.remoteReadOnly.instructionsTokens,
        'Total (o200k)': report.startupContextTax.remoteReadOnly.totalTokens,
        Delta: fmtPct(report.startupContextTax.remoteReadOnly.savedVsWritePct),
      },
    ])

    console.log('\n2. Task-Level Scenarios (tokens in o200k_base)')
    console.table([
      {
        Scenario: 'A. Read 1 long spec (Markdown vs Notion Block JSON)',
        Baseline: `${specNotionJsonTok} (Notion JSON)`,
        'Fixnote MCP': `${specMarkdownTok} (get_note)`,
        Savings: fmtPct(report.scenarios.readLongSpec.savedPct),
      },
      {
        Scenario: 'B1. Search 60 notes vs paste 12-note folder (marginal)',
        Baseline: `${pasteEngFolderTok} (folder paste)`,
        'Fixnote MCP': `${searchOnlyTok} (search_notes)`,
        Savings: fmtPct(report.scenarios.searchAcross60Notes.savedSearchOnlyVsFolderPct),
      },
      {
        Scenario: 'B2. Same 1st query INCLUDING full Local MCP startup tax',
        Baseline: `${pasteEngFolderTok} (folder paste)`,
        'Fixnote MCP': `${localStartupTok + searchOnlyTok} (tax + search)`,
        Savings: fmtPct(report.scenarios.searchAcross60Notes.savedOneTurnLocalVsFolderPct),
      },
      {
        Scenario: 'B3. 5-query session across 5 folders vs paste 60 notes',
        Baseline: `${pasteWholeLibraryTok} (60 notes)`,
        'Fixnote MCP': `${fiveQuerySessionLocalTok} (tax + 5× search)`,
        Savings: fmtPct(report.scenarios.searchAcross60Notes.savedFiveQuerySessionVsLibraryPct),
      },
      {
        Scenario: 'B4. Search snippets vs top-8 notes in Notion Block JSON',
        Baseline: `${naiveTop8NotionJsonTok} (8× Block JSON)`,
        'Fixnote MCP': `${searchOnlyTok} (search_notes)`,
        Savings: fmtPct(report.scenarios.searchAcross60Notes.savedSearchOnlyVsTop8NotionJsonPct),
      },
      {
        Scenario: 'C1. Edit 1 paragraph in 2.4k-word note (OUTPUT tokens)',
        Baseline: `${updateOutTok} (update_note)`,
        'Fixnote MCP': `${editOutTok} (edit_note)`,
        Savings: fmtPct(report.scenarios.surgicalEditLongNote.outputSavedPct),
      },
      {
        Scenario: 'C2. Edit 1 paragraph (weighted 1:4 in:out API cost)',
        Baseline: `${updateWeightedCost} units`,
        'Fixnote MCP': `${editWeightedCost} units`,
        Savings: fmtPct(report.scenarios.surgicalEditLongNote.weightedCostSavedPct),
      },
      {
        Scenario: 'D. Agent Skills (8 skills total, 1 needed for task)',
        Baseline: `${skillsStaticPromptTok} (all in prompt)`,
        'Fixnote MCP': `${skillsMcpOnDemandTok} (list + 1 get)`,
        Savings: fmtPct(report.scenarios.agentSkillsProgressiveDisclosure.savedPct),
      },
      {
        Scenario: 'E1. Receipt screenshot (inline OCR vs OpenAI Vision)',
        Baseline: `${visionOpenAiTok} (1280×900 img)`,
        'Fixnote MCP': `${ocrInlineTok} (get_note OCR)`,
        Savings: fmtPct(report.scenarios.screenshotWithLocalOcr.savedVsOpenAiVisionPct),
      },
      {
        Scenario: 'E2. Receipt screenshot (inline OCR vs Claude Vision)',
        Baseline: `${visionClaudeTok} (1280×900 img)`,
        'Fixnote MCP': `${ocrInlineTok} (get_note OCR)`,
        Savings: fmtPct(report.scenarios.screenshotWithLocalOcr.savedVsClaudeVisionPct),
      },
      {
        Scenario: 'F. Honest edge case: 1-turn chat on 1 short 200-word note',
        Baseline: `${shortPasteTok} (manual paste)`,
        'Fixnote MCP': `${shortMcpOneTurnTok} (tax+search+get)`,
        Savings: fmtPct(report.scenarios.honestEdgeCaseShortNote1Turn.deltaPct),
      },
    ])
  } finally {
    await db.close()
    rmSync(tmpDir, { recursive: true, force: true })
  }
}

await run()
