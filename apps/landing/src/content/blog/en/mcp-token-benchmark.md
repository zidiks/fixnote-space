---
title: 'How many tokens does a notes MCP server actually save?'
metaTitle: 'Notes MCP token benchmark: real context savings | Fixnote'
description: 'We measured Fixnote MCP context overhead and a 60-turn weekly agent workflow with o200k_base: 1,152-token read-only startup, 23-41% lower cached cost, and where MCP costs more.'
date: 2026-12-03
updated: 2026-12-03
translationKey: mcp-token-benchmark
author: vladimir
faq:
  - q: 'How many tokens does Fixnote MCP take at session startup?'
    a: 'Measured on December 3, 2026 with o200k_base (GPT-4o, GPT-5, Codex): 1,190 tokens for Local MCP in default read-only mode (8 tools), 2,278 tokens in write mode (17 tools), 1,152 tokens for Remote MCP in read-only mode (7 tools), and 1,969 tokens in Remote write mode (14 tools).'
  - q: 'Does Fixnote MCP still save tokens when prompt caching is enabled?'
    a: 'Yes, once a workspace has enough notes or instructions. In our 10-session, 60-turn weekly benchmark with a 90% prompt-cache discount and a 1:4 input-to-output price ratio, Fixnote Local MCP cut cached cost by 22.7% in write mode and 33.3% in read-only mode, and up to 41.0% on a heavier 15-skill workspace.'
  - q: 'When does connecting a notes MCP server cost MORE tokens than copy-pasting?'
    a: 'On a tiny project with a short 400-token AGENTS.md and almost no notes (+33.7% cached cost over a week), or in a single-turn chat about one short 200-word note (178 tokens pasted manually vs 2,748 tokens with Local MCP startup overhead).'
  - q: 'How does Fixnote keep MCP responses small?'
    a: 'Fixnote filters tools/list by your current access level, returns plain Markdown instead of nested block JSON, returns passage-level search snippets instead of full notes, supports surgical edit_note patches instead of full rewrites, loads Agent Skills on demand, and includes local OCR text inline in get_note.'
---

You see big numbers on MCP landing pages ("up to 91% fewer tokens") and wonder what actually happens inside a real coding or writing session. On December 3, 2026, we ran two reproducible synthetic benchmarks against the real Fixnote Local and Remote MCP servers using the `o200k_base` BPE tokenizer (the same tokenizer used by GPT-4o, GPT-5, and Codex).

The short answer: in a realistic 10-session, 60-turn work week with a 90% prompt-cache discount, Fixnote MCP cuts raw input context by **27% to 52%** and cache-adjusted API cost by **23% to 41%** on an active project. On a tiny pet project or a single short note, manual copy-paste is still cheaper.

## What eats tokens when you connect an MCP server

Every MCP connection pays an upfront "context tax" before you type a single word: the JSON schemas in `tools/list` plus server `instructions`. Many OpenAPI-wrapped MCP servers dump dozens of verbose endpoints into that list and burn 12,000 to 21,000 tokens at startup.

Fixnote filters `tools/list` dynamically based on your `mcp.access` setting in Fixnote (off, read-only, write, or full). Read-only is the default, so write and delete schemas stay out of the model's context until you explicitly allow writing.

| Server & access level | Tools listed | Schemas (`o200k`) | Instructions | Total startup tokens |
|---|---:|---:|---:|---:|
| Fixnote Local MCP (read-only, default) | 8 | 908 | 282 | **1,190** |
| Fixnote Local MCP (write) | 17 | 1,996 | 282 | **2,278** |
| Fixnote Local MCP (full) | 19 | 2,190 | 282 | **2,472** |
| Fixnote Remote MCP (read-only, default) | 7 | 790 | 362 | **1,152** |
| Fixnote Remote MCP (write, max remote) | 14 | 1,607 | 362 | **1,969** |

Filtering `tools/list` by access level cuts Local MCP startup overhead by **51.9%** in read-only mode (and Remote MCP by **41.5%**). Server-side access checks still run on every `tools/call` as defense-in-depth.

## One work week: coding agent without Fixnote vs with Fixnote MCP

Isolated single-call benchmarks hide two things that dominate real bills: conversation history grows on every turn, and modern APIs apply roughly a 90% discount to cached prompt prefixes.

We modeled a 10-session work week (6 turns per session, 60 turns total) with a 90% prompt-cache discount on repeated turns and a 1:4 input-to-output price ratio. The baseline ("Without Fixnote") puts eight team workflow skills (~4,236 tokens) into a static `AGENTS.md`, pastes past architecture decisions or raw ChatGPT transcripts into new chats, rewrites a long roadmap file when checking off items, and sends three debugging screenshots directly to vision.

| Weekly setup (10 sessions / 60 turns) | Raw input | Cached input | Output | Cost (90% cache) | Savings |
|---|---:|---:|---:|---:|---:|
| Without Fixnote (`AGENTS.md` + paste + vision) | 370,789 | 90,000 | 16,183 | 154,733 units | baseline |
| With Fixnote Local MCP (write, 17 tools) | 269,412 | 66,460 | 13,281 | 119,587 units | **-22.7%** |
| With Fixnote Remote MCP (write, 14 tools) | 250,872 | 61,826 | 13,281 | 114,951 units | **-25.7%** |
| With Fixnote Local MCP (read-only, 8 tools) | 204,132 | 50,142 | 13,281 | 103,267 units | **-33.3%** |

Even in the three quick bug-fix sessions where the agent never touched a single note, Fixnote Local MCP still used **13.8% less cached cost** than the baseline because its startup schema (2,278 tokens in write mode, 1,190 in read-only) was smaller than carrying eight static skills in `AGENTS.md`.

## Five places where the savings come from

We also ran isolated task benchmarks on a 60-note synthetic library (English and Russian notes, eight Agent Skills, and a note with a local OCR receipt image):

| Task | Baseline | Fixnote MCP | Savings |
|---|---:|---:|---:|
| Read a long spec (Markdown vs block JSON) | 27,636 (block JSON) | 4,275 (`get_note`) | **-84.5%** |
| Search 60 notes vs paste 12-note folder (1st turn incl. tax) | 8,492 (folder paste) | 3,422 (tax + `search_notes`) | **-59.7%** |
| Edit one paragraph in a 2,400-word note (output tokens) | 4,457 (`update_note`) | 98 (`edit_note`) | **-97.8%** |
| Load one Agent Skill out of eight | 4,236 (all in prompt) | 966 (`list_skills` + `get_skill`) | **-77.2%** |
| Read a 1280×900 receipt screenshot (OCR vs Vision) | 1,127 OpenAI / 1,558 Claude | 160 (`get_note` inline OCR) | **-85.8% / -89.7%** |

The two biggest practical wins are surgical edits and local OCR:

- **`edit_note` saves output tokens**, which usually cost four times more than input tokens. Replacing one paragraph in a 2,400-word roadmap took 98 output tokens instead of 4,457, cutting weighted API cost for that edit by **78.4%**.
- **Inline OCR avoids vision calls.** Fixnote runs Tesseract locally on images and attaches extracted text right inside `get_note`. In our three-screenshot debugging session, peak context dropped by **44.4%** and cached cost dropped by **35.8%**.

## Where MCP does not save tokens (break-even check)

Any honest benchmark has to show where the tool loses. We ran the same 60-turn weekly simulation across four workspace sizes:

| Workspace profile | Raw input delta | Cached cost delta | Verdict |
|---|---:|---:|---|
| 1. Tiny pet project (400-token `AGENTS.md`, no pastes) | +85.9% | **+33.7%** | Cheaper without MCP |
| 2. Small solo app (3 skills, light notes) | +14.8% | **-0.9%** | Break-even |
| 3. Active product (8 skills, 35+ notes, screenshots) | -27.3% | **-22.7%** | Clear win |
| 4. Heavy team workspace (15 skills, large handoffs) | -52.1% | **-41.0%** | Major win |

The same holds for a one-off question about a single 200-word note: pasting it into chat takes **178 tokens**, while waking Local MCP, searching, and reading it takes **2,748 tokens**.

## Honest limits of our current setup

Two things are still worth noting:

- **Local MCP search is keyword-based today.** Fixnote's built-in assistant runs hybrid semantic + full-text search, while the local `fixnote-mcp` binary currently uses SQLite FTS5 with stemming and Cyrillic/Latin transliteration. If a query misses the exact wording, an agent may make two search calls instead of one. Adding local vector retrieval to `apps/mcp` is on our roadmap.
- **No native mobile app yet.** On phones, Fixnote runs as a web app in the browser; Local MCP runs on Windows and macOS desktop, and Remote MCP (`mcp.fixnote.space`) works with ChatGPT and `claude.ai` on Pro while keeping end-to-end decryption on your device.

You can connect [Fixnote's MCP server](/features/mcp/) for free on desktop (no account required) and start in read-only mode scoped to a single folder. For full setup steps, see [how to connect your notes to Claude, ChatGPT, Cursor and Codex](/blog/mcp-server-for-notes/).
