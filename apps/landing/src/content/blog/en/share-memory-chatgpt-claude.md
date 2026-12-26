---
title: "How to Share Memory Between ChatGPT and Claude"
metaTitle: "How to Share Memory Between ChatGPT and Claude | Fixnote"
description: "Connect both web apps to a single Fixnote note over MCP. Test a handoff, change a date and check that Claude reads the new value in a fresh chat."
date: 2026-12-27
translationKey: share-memory-chatgpt-claude
faq:
  - q: "Can I do this if ChatGPT can only read?"
    a: "Yes. Ask it to draft the decision and save the text in Fixnote yourself. Read access is enough for the handoff."
  - q: "Can I use Claude Desktop instead?"
    a: "Yes. On the computer with your notes you can use local MCP for Claude Desktop. The ChatGPT web connection still requires Relay."
---

Give ChatGPT and Claude access to the same project note over MCP. Save one decision there, then ask each assistant to read it in a fresh conversation. This gives them a shared reference while their built-in memories stay separate.

Here is a test that catches a convincing but stale answer. You will need two chats and one note with a date that you change halfway through.

## 1. Make a note that can prove it was read

Create a folder in Fixnote called Atlas. Add a note titled **Atlas launch**.

> Public launch on 15 April. Private beta on 8 April. Only the public date belongs in the customer email.

Add a short, made-up reference code on a separate line. Choose it yourself and leave it out of both chats. It gives you something to check besides the date.

## 2. Connect both web apps

In Fixnote, go to **Settings → Fixnote MCP**. Set access to **Read only** and make just the Atlas folder visible. Enable Relay in Fixnote Pro and keep the desktop app or [Fixnote on the web](https://app.fixnote.space/) open.

Use `https://mcp.fixnote.space/mcp` as the server address in each app. Follow the [ChatGPT instructions for custom MCP servers](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) and [Claude’s connector instructions](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities). Sign in and review the Fixnote permissions for each connection. Check with your workspace admin if adding a connection is unavailable.

## 3. Hand the decision from ChatGPT to Claude

In ChatGPT, select the Fixnote connection and ask:

> Read “Atlas launch” in Fixnote. Quote the reference code. Draft a one-sentence email to customers using the public date.

Check the code against the note. Copy only the email into Claude, select Fixnote and ask:

> Find the launch decision for Atlas in Fixnote. Which sentence in the note supports the date in this email? Is there a date that should stay internal?

Claude should identify the public launch and keep the beta out of the email.

## 4. Change the answer without changing the prompt

In Fixnote, move the public launch to 17 April. Open a **new Claude chat**, supply the old email and repeat the same question. Look for a fresh Fixnote tool call, a correction to 17 April and an unchanged beta date.

If Claude repeats the old date, ask it to quote the note directly. Check for duplicate titles, a disconnected Relay device or a missing folder permission. When either client can write, check the saved note after each change. Text a client has already retrieved can remain in that conversation.

[See how shared memory works in Fixnote](/ai-memory/shared-memory-chatgpt-claude/) or [give Codex access to the same folder](/mcp/codex/).
