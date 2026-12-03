---
title: 'Why "91% fewer tokens" on Notion MCP is misleading — and what MCP actually saves'
metaTitle: 'Notion MCP "91% fewer tokens" vs real weekly savings | Fixnote'
description: 'Notion claims up to 91% fewer tokens by comparing against its own legacy block JSON. We benchmarked a real 60-turn week without Fixnote vs with Fixnote MCP: 23-41% lower cached cost and up to 52% less context.'
date: 2026-12-03
updated: 2026-12-03
translationKey: mcp-token-benchmark
author: vladimir
faq:
  - q: 'Where does Notion’s "up to 91% fewer tokens" claim actually come from?'
    a: 'Notion’s legacy REST API and early OpenAPI MCP wrappers returned pages as deeply nested block JSON with IDs, timestamps, and metadata on every paragraph. Returning Markdown instead of raw block JSON cuts single-read payloads by ~85-91%, which is an improvement over Notion’s own old API, not over how developers normally work with coding agents.'
  - q: 'How much does Fixnote MCP actually save compared to working without it?'
    a: 'Measured on December 3, 2026 with OpenAI’s o200k_base BPE tokenizer across a 10-session, 60-turn work week (with a 90% prompt-cache discount and a 1:4 input-to-output price ratio): 22.7% to 41.0% lower cached API cost and 27.3% to 52.1% less raw context on active and team projects.'
  - q: 'When does connecting Fixnote MCP cost MORE than working without it?'
    a: 'On a tiny pet project with a short 400-token AGENTS.md and almost no notes (+33.7% cached cost over a week), or in a one-turn chat about a single 200-word note (178 tokens pasted manually vs 2,748 tokens via Local MCP).'
  - q: 'How many tokens does Fixnote MCP take at session startup?'
    a: '1,190 tokens for Local MCP in default read-only mode (8 tools), 2,278 tokens in Local write mode (17 tools), 1,152 tokens for Remote MCP in read-only mode (7 tools), and 1,969 tokens in Remote write mode (14 tools).'
---

Notion's MCP landing page promises "up to 91% fewer tokens." That number sounds huge until you check what it compares against: **Notion's own legacy block-JSON API**, where every paragraph arrives wrapped in block IDs, user IDs, timestamps, and formatting objects. Switching from bloated JSON to Markdown saves ~85–91% on a single page read, which only proves how heavy Notion's old API was.

If you actually use Codex, Cursor, Claude, or ChatGPT without a notes MCP today, you are not pasting raw Notion JSON into chat. You are keeping rules in `AGENTS.md`, pasting project notes or transcripts into new threads, rewriting plan files, and dragging screenshots into vision.

On December 3, 2026, we ran a reproducible 60-turn weekly benchmark (`o200k_base` BPE tokenizer, 90% prompt-cache discount, 1:4 input-to-output price ratio) comparing **working without Fixnote vs working with Fixnote MCP**. The real savings on active projects: **23% to 41% lower cached API cost** and **27% to 52% less raw context**.

## 1. Why "91% fewer tokens" does not reflect a real work week

Single-call JSON-vs-Markdown benchmarks leave out three things that decide your real token bill:

1. **You are not feeding raw block JSON to your agent.** Converting one 1,600-word spec from Notion-style block JSON (27,636 tokens) to plain Fixnote Markdown (4,275 tokens) really is **-84.5%** (and **-97.0%** for snippet search vs eight JSON pages). That is a format fix, not a real-world workflow comparison.
2. **Every MCP server charges a startup tax.** Before your first message, the model loads `tools/list` and server `instructions`. Early OpenAPI wrappers burned 12,000–21,000 tokens at startup. Fixnote filters `tools/list` by your current access level (`read-only` by default), keeping startup overhead at **1,190 tokens** locally (8 tools) and **1,152 tokens** remotely (7 tools), or **2,278 / 1,969 tokens** with write access enabled.
3. **Prompt caching changes the math.** Modern APIs discount repeated prompt prefixes by ~90%, while output tokens cost roughly four times more than input tokens. A fair benchmark has to model a full multi-turn week with caching on.

## 2. Real savings: coding agent without Fixnote vs with Fixnote MCP

We simulated a 10-session work week (6 turns per session, 60 turns total) covering three quick bug fixes that never touch notes, three feature/roadmap sessions, two skill-based tasks, one debugging session with three screenshots, and one ChatGPT-to-Codex handoff.

**Without Fixnote:** eight team workflow instructions (~4,236 tokens) live in a static `AGENTS.md` loaded into every chat; past decisions and raw ChatGPT transcripts are pasted manually; updating a long roadmap rewrites the file; three 1280×900 debugging screenshots go straight to vision.

**With Fixnote MCP:** `AGENTS.md` holds one line pointing to `list_skills`; the agent pulls only matching note passages via `search_notes`, loads one skill on demand via `get_skill`, updates checklist items with `edit_note`, and reads local OCR text inline inside `get_note`.

| Weekly setup (10 sessions / 60 turns) | Raw input | Cached input | Output | Cost (90% cache) | Savings vs without Fixnote |
|---|---:|---:|---:|---:|---:|
| Without Fixnote (`AGENTS.md` + paste + vision) | 370,789 | 90,000 | 16,183 | 154,733 units | baseline |
| With Fixnote Local MCP (write, 17 tools) | 269,412 | 66,460 | 13,281 | 119,587 units | **-22.7%** (-27.3% raw ctx) |
| With Fixnote Remote MCP (write, 14 tools) | 250,872 | 61,826 | 13,281 | 114,951 units | **-25.7%** (-32.3% raw ctx) |
| With Fixnote Local MCP (read-only, 8 tools) | 204,132 | 50,142 | 13,281 | 103,267 units | **-33.3%** (-44.9% raw ctx) |

## 3. Where the 23%–41% savings actually come from

Four everyday habits waste tokens when you work without Fixnote MCP:

| Everyday habit without Fixnote | What Fixnote MCP does instead | Measured difference (`o200k_base`) |
|---|---|---|
| Rewriting a 2,400-word plan file to update one paragraph | Surgical `edit_note` (`find`/`replace` patch) | **98 vs 4,457 output tokens (-97.8% output, -78.4% weighted cost)** |
| Sending 1280×900 debugging/receipt screenshots to vision | Local Tesseract OCR returned inline in `get_note` | **160 vs 1,127 OpenAI / 1,558 Claude tokens (-85.8% / -89.7%)** |
| Keeping all 8 team skills in `AGENTS.md` on every chat | `list_skills` catalog + 1 `get_skill` only when needed | **966 vs 4,236 tokens (-77.2%)** |
| Pasting a 12-note folder or raw ChatGPT transcript into a new chat | Passage-level `search_notes` (1st turn incl. startup tax) | **3,422 vs 8,492 tokens (-59.7%)** |

In the three-screenshot debugging session alone, peak context dropped by **44.4%** and cached cost dropped by **35.8%**. In the ChatGPT-to-Codex handoff, raw input dropped by **36.8%** and cached cost by **24.3%**.

## 4. Where Fixnote MCP does NOT save tokens (break-even check)

We ran the same 60-turn week across four workspace sizes to find the exact break-even point:

| Workspace profile | Raw context delta | Cached cost delta | Verdict |
|---|---:|---:|---|
| 1. Tiny pet project (400-token `AGENTS.md`, no pastes) | +85.9% | **+33.7%** | Cheaper without MCP |
| 2. Small solo app (3 skills, light notes) | +14.8% | **-0.9%** | Break-even |
| 3. Active product (8 skills, 35+ notes, screenshots) | -27.3% | **-22.7%** | Clear win |
| 4. Heavy team workspace (15 skills, large handoffs) | -52.1% | **-41.0%** | Major win |

The same applies to a single short 200-word note in a one-turn chat: pasting it manually takes **178 tokens**, while waking Local MCP, searching, and reading takes **2,748 tokens**.

## Honest limits of Fixnote today

- **Local MCP search is keyword-based today.** Fixnote's built-in assistant runs hybrid semantic + full-text search, while the local `fixnote-mcp` binary currently uses SQLite FTS5 with stemming and transliteration. If wording differs, an agent may run two searches instead of one; local vector search for `apps/mcp` is on our roadmap.
- **No native mobile app yet.** Phones use Fixnote in the browser; Local MCP is free on Windows and macOS without an account, and Remote MCP (`mcp.fixnote.space`) is part of Pro with end-to-end decryption on your own device.

Connect [Fixnote's MCP server](/features/mcp/) for free on desktop in read-only mode on a single folder, or follow the setup guide for [Claude, ChatGPT, Cursor and Codex](/blog/mcp-server-for-notes/).
