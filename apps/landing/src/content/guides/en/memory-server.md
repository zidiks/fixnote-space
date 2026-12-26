---
label: "MCP memory server"
title: "An MCP memory server for your own notes"
metaTitle: "MCP memory server for local and remote AI | Fixnote"
description: "Compare local stdio and remote MCP in Fixnote. Connect notes to desktop agents or web assistants, choose visible folders and test read access."
intro: "The Fixnote MCP server lets a client search and read project notes on demand. Pick the connection based on where the client runs and keep the first test small."
example: "Read-only connection test"
prompt: "Search Fixnote for “Atlas release”. Return the title and the first line. If you have no access, tell me which request failed."
faq:
  - q: "Does the remote endpoint keep serving notes when I close Fixnote?"
    a: "No. At least one connected device must have Fixnote open with Relay enabled."
  - q: "Is a memory server a model?"
    a: "No. The server provides tools for finding and reading records. The model in the connected client interprets the returned text."
---

## A desktop client on the same computer

Choose **local MCP (stdio)** for Claude Desktop, Cursor or [Codex](/mcp/codex/). The client launches a process that reads the local Fixnote database. Local MCP is included in Free and the Fixnote window can be closed. The AI client may still need an internet connection.

Use the client button in **Settings → Fixnote MCP**. For a compatible client without a button, use **Copy settings** and follow its instructions for local servers.

## A web client on another device

For [ChatGPT or Claude on the web](/ai-memory/shared-memory-chatgpt-claude/), enable **Relay** in Fixnote Pro and authorize the remote connection. The endpoint is `https://mcp.fixnote.space/mcp`. Keep Fixnote open on a connected device. Requests and replies pass through Relay and can include note text.

## Check the boundary

Choose **Read only** and select one test folder. Put two harmless notes with different titles on opposite sides of that boundary. The client should find only the one inside. If it finds both, review visible notes and nested folders before using real project data.

Writing is optional. Review changes in AI activity. Remote clients cannot delete notes. [See the complete MCP permissions](/features/mcp/) or [plan what your agents should remember](/ai-memory/).
