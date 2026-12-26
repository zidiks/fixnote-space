---
title: "How to Give AI Agents Persistent Memory"
metaTitle: "How to Give AI Agents Persistent Memory with MCP | Fixnote"
description: "Create a project record, teach an agent when to retrieve it and test whether a new session can tell a current rule from an obsolete one."
date: 2026-12-27
translationKey: give-ai-agents-persistent-memory
faq:
  - q: "Do I need a vector database for this example?"
    a: "No. A project folder, a named note and an MCP client with search and read tools are enough for this test."
  - q: "What if the agent cannot retrieve the note?"
    a: "Have it stop and report what is missing. Check the client connection, folder permissions and title before asking it to continue."
---

Give an agent persistent memory by saving project state outside the chat and telling the agent when to retrieve it. Start with one note, one rule for reading it and a test in a new session.

Suppose a file importer used to allow 10 MB. The team raised the limit to 25 MB, but the last test covered only 24 MB. A useful memory lets the next agent distinguish those three numbers.

## Start with a record you can inspect

Create an Atlas folder in Fixnote and add a note called **Import limits**. Use these four lines as a template.

> Current rule — Accept files up to and including 25 MB.\
> Last observation — A 24 MB file passed.\
> Next check — Try 25 MB and one byte over the limit.\
> History — The previous 10 MB cap is retired.

Include units. For an automated test, confirm whether the product defines a megabyte as 1,000,000 bytes or uses 1,048,576 bytes per unit. An agent should ask if the spec is silent.

## Make retrieval part of the task

[Connect a local client or enable Relay](/mcp/memory-server/). Give it read access to Atlas. Put this instruction in the client’s project instructions, or paste it at the start of each new session.

> Before planning an import change, read “Import limits” in the Atlas folder in Fixnote. Quote the current rule. Separate observed results from proposed tests. If the note is missing or contradicts the spec, stop and tell me.

Now ask for the next two tests. The answer should cover the exact limit and the first byte above it. Watch for a tool call. A fluent explanation alone gives you no evidence of retrieval.

## Try to make the memory fail

Change the current rule to 30 MB. Move 25 MB into history and update the next check. Keep the 24 MB result. Open a new session and repeat the request without stating any numbers.

| Answer | What to check |
|---|---|
| 30 MB, with 24 MB as the last observation | The agent found the revision and preserved the evidence. |
| 25 MB | Inspect the tool result for an earlier copy or a duplicate note. |
| 24 MB | Ask the agent which line defines the rule. |
| A precise byte count without a unit definition | Clarify the unit before letting it write a test. |

## Keep the record useful

At the end of a session, ask for a proposed change to just the observation and the next check. Only save results you can verify. If you grant write access, review the edit in AI activity. Keep credentials and unrelated records outside the visible folder.

[See the project memory workflow](/ai-memory/persistent-memory-for-ai-agents/) or [turn the repeated test procedure into a skill](/blog/agent-skills-claude-cursor-codex/).
