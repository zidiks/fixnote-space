---
label: "AI memory"
title: "AI memory you can read and edit"
metaTitle: "AI memory for ChatGPT, Claude and Codex | Fixnote"
description: "Keep project decisions in private notes. Choose what ChatGPT, Claude and Codex can read through MCP and correct a decision in one place."
intro: "Write down a decision once. Ask ChatGPT to save it in Fixnote, Claude to draft the announcement and Codex to check the implementation against the same note."
example: "Project note · Atlas export"
prompt: "Decision · Export CSV in UTF-8 by default.\nReason · Customer names must keep their accents.\nCheck · Open the export and look for “Muñoz”."
faq:
  - q: "Does Fixnote automatically remember every chat?"
    a: "No. You decide what to save. A connected assistant needs to fetch the note for its contents to enter a new conversation."
  - q: "Can I try this without a subscription?"
    a: "Yes. The desktop app includes local MCP for Claude Desktop, Cursor and Codex. Connecting from ChatGPT or claude.ai through Relay requires Fixnote Pro."
---

## What should go into memory?

Keep the part you would want a colleague to know tomorrow. For Atlas, that is the encoding decision and the name that broke in the old export. The twenty messages that led to it can stay in the chat.

Put the note in a project folder. Under **Settings → Fixnote MCP → Visible notes**, select that folder and start with read-only access. Save the first decision yourself. If you want an assistant to save the next one, allow writing and check the result in Fixnote.

## Pick up the work in another tool

- **Planning in a browser.** [Share a note between ChatGPT and Claude](/ai-memory/shared-memory-chatgpt-claude/) so the release announcement describes the agreed behavior.
- **Working in the repository.** [Connect Codex](/mcp/codex/) and ask which test covers the example name.
- **Returning next week.** Keep [persistent memory for your agents](/ai-memory/persistent-memory-for-ai-agents/) by marking the current decision and retiring stale instructions.

## What happens when the decision changes?

Edit the note, then ask the assistant to fetch it again. A chat that already saw an older version may still contain that text. Removing access prevents future reads through Fixnote. Anything already sent to a model is subject to that provider’s terms.

[Choose between local MCP and Relay](/mcp/memory-server/) before connecting a folder.
