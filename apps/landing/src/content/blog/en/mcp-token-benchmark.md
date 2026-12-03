---
title: 'How to cut AI agent token costs by up to 41% with a notes MCP'
metaTitle: 'How to save up to 41% on AI agent tokens with MCP | Fixnote'
description: 'Four everyday habits burn AI agent tokens across Codex, Cursor, Claude and ChatGPT. A 60-turn weekly benchmark (90% cache) shows how Fixnote MCP cuts cost by 23-41% and context by up to 52%.'
date: 2026-12-03
updated: 2026-12-03
translationKey: mcp-token-benchmark
author: vladimir
faq:
  - q: 'How much can a notes MCP server actually save on AI agent tokens?'
    a: 'Measured on December 3, 2026 with OpenAI’s o200k_base BPE tokenizer across a 10-session, 60-turn work week (with a 90% prompt-cache discount and a 1:4 input-to-output price ratio): 22.7% to 41.0% lower cached API cost and 27.3% to 52.1% less raw context on active and team projects.'
  - q: 'Which habits waste the most AI tokens when working without a notes MCP?'
    a: 'Four habits dominate: rewriting long plan files instead of surgical patches (-97.8% output tokens with edit_note), sending screenshots to vision instead of local OCR (-85.8% to -89.7%), keeping all team skills in a static AGENTS.md (-77.2%), and pasting whole folders or raw ChatGPT threads into new chats (-59.7% on turn one).'
  - q: 'When does connecting Fixnote MCP cost MORE than working without it?'
    a: 'On a tiny pet project with a short 400-token AGENTS.md and almost no notes (+33.7% cached cost over a week), or in a one-turn chat about a single 200-word note (178 tokens pasted manually vs 2,748 tokens via Local MCP).'
  - q: 'How many tokens does Fixnote MCP take at session startup?'
    a: '1,190 tokens for Local MCP in default read-only mode (8 tools), 2,278 tokens in Local write mode (17 tools), 1,152 tokens for Remote MCP in read-only mode (7 tools), and 1,969 tokens in Remote write mode (14 tools).'
---

If you work with Codex, Cursor, Claude, or ChatGPT every day, most of your token bill does not come from code or questions. It comes from context overhead: bloated `AGENTS.md` files loaded into every chat, pasting old decision notes or ChatGPT threads into new sessions, rewriting long roadmap files for one-line edits, and dragging screenshots into vision.

On December 3, 2026, we ran a reproducible 60-turn weekly benchmark (`o200k_base` BPE tokenizer, 90% prompt-cache discount, 1:4 input-to-output price ratio) comparing a normal workflow without Fixnote against using Fixnote MCP. On active and team projects, Fixnote MCP cuts **cached API cost by 23% to 41%** and **raw context by 27% to 52%**.

## Four habits that burn AI tokens — and how to cut them

| Everyday habit without Fixnote | What Fixnote MCP does instead | Measured savings (`o200k_base`) |
|---|---|---|
| Rewriting a 2,400-word plan file to update one paragraph | Surgical `edit_note` (`find`/`replace` patch) | **98 vs 4,457 output tokens (-97.8% output, -78.4% weighted cost)** |
| Dragging 1280×900 debugging or receipt screenshots into vision | Local Tesseract OCR returned inline in `get_note` | **160 vs 1,127 OpenAI / 1,558 Claude tokens (-85.8% / -89.7%)** |
| Keeping all 8 team skills in `AGENTS.md` on every chat | `list_skills` catalog + 1 `get_skill` only when needed | **966 vs 4,236 tokens (-77.2%)** |
| Pasting a 12-note folder or raw ChatGPT thread into a new chat | Passage-level `search_notes` (1st turn incl. startup tax) | **3,422 vs 8,492 tokens (-59.7%)** |

1. **Stop rewriting whole plan files.** Output tokens usually cost four times more than input tokens. Updating one paragraph in a 2,400-word roadmap via `edit_note` took 98 output tokens instead of 4,457, cutting weighted edit cost by **78.4%**.
2. **Stop sending screenshots to vision when you only need the text.** Fixnote runs Tesseract OCR locally on your computer and includes the extracted text right inside `get_note`. In a three-screenshot debugging session, peak context dropped by **44.4%** and cached cost dropped by **35.8%**.
3. **Stop stuffing every workflow rule into `AGENTS.md`.** Putting eight team skills into a static instruction file means paying for all eight even during a quick CSS tweak. With Fixnote Agent Skills, `AGENTS.md` holds one line and the agent loads only the matching skill on demand.
4. **Stop copy-pasting folders and ChatGPT threads into new chats.** `search_notes` returns only the best matching passages (~800–1,200 characters per note) instead of dumping whole documents. In our ChatGPT-to-Codex handoff session, raw input dropped by **36.8%** and cached cost by **24.3%**.

## Full 60-turn work week benchmark (with 90% prompt cache)

We simulated 10 weekly sessions (6 turns per session, 60 turns total): three quick bug fixes that never touch notes, three feature and roadmap sessions, two skill-based tasks, one debugging session with three screenshots, and one ChatGPT-to-Codex handoff.

| Weekly setup (10 sessions / 60 turns) | Raw input | Cached input | Output | Cost (90% cache) | Savings vs without Fixnote |
|---|---:|---:|---:|---:|---:|
| Without Fixnote (`AGENTS.md` + paste + vision) | 370,789 | 90,000 | 16,183 | 154,733 units | baseline |
| With Fixnote Local MCP (write, 17 tools) | 269,412 | 66,460 | 13,281 | 119,587 units | **-22.7%** (-27.3% raw ctx) |
| With Fixnote Remote MCP (write, 14 tools) | 250,872 | 61,826 | 13,281 | 114,951 units | **-25.7%** (-32.3% raw ctx) |
| With Fixnote Local MCP (read-only, 8 tools) | 204,132 | 50,142 | 13,281 | 103,267 units | **-33.3%** (-44.9% raw ctx) |

Fixnote keeps startup overhead small by filtering `tools/list` to your current access level (`read-only` by default): **1,190 tokens** locally (8 tools) and **1,152 tokens** remotely (7 tools), or **2,278 / 1,969 tokens** when write access is enabled.

## Where Fixnote MCP does NOT save tokens (break-even check)

We ran the same 60-turn week across four workspace sizes to see where MCP pays off and where manual copy-paste is still cheaper:

| Workspace profile | Raw context delta | Cached cost delta | Verdict |
|---|---:|---:|---|
| 1. Tiny pet project (400-token `AGENTS.md`, no pastes) | +85.9% | **+33.7%** | Cheaper without MCP |
| 2. Small solo app (3 skills, light notes) | +14.8% | **-0.9%** | Break-even |
| 3. Active product (8 skills, 35+ notes, screenshots) | -27.3% | **-22.7%** | Clear win |
| 4. Heavy team workspace (15 skills, large handoffs) | -52.1% | **-41.0%** | Major win |

The same holds for a single short 200-word note in a one-turn chat: pasting it manually takes **178 tokens**, while waking Local MCP, searching, and reading takes **2,748 tokens**.

## Honest limits of Fixnote today

- **Local MCP search is keyword-based today.** Fixnote's built-in assistant runs hybrid semantic + full-text search, while the local `fixnote-mcp` binary currently uses SQLite FTS5 with stemming and transliteration. Local vector search for `apps/mcp` is on our roadmap.
- **No native mobile app yet.** Phones use Fixnote in the browser; Local MCP is free on Windows and macOS without an account, and Remote MCP (`mcp.fixnote.space`) is part of Pro with end-to-end decryption on your own device.

Connect [Fixnote's MCP server](/features/mcp/) for free on desktop in read-only mode on a single folder, or follow the setup guide for [Claude, ChatGPT, Cursor and Codex](/blog/mcp-server-for-notes/).
