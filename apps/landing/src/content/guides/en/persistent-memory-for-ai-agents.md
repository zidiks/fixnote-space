---
label: "Agent memory"
title: "Persistent memory for AI agents"
metaTitle: "Persistent memory for AI agents via MCP | Fixnote"
description: "Give an agent a project record it can read in a new session. Keep current decisions, evidence and open questions in editable Fixnote notes."
intro: "An agent can pick up yesterday’s work if it knows where to look. Keep the current decision and the next check in a Fixnote note that survives the session."
example: "Project state · Atlas imports"
prompt: "Current limit · 25 MB per file, replacing 10 MB.\nEvidence · Import test passed at 24 MB.\nOpen question · What happens at exactly 25 MB?"
faq:
  - q: "Will every session use this automatically?"
    a: "The note persists. Retrieval depends on the client and the instructions you give it. Ask the agent to read the note at the start of each task."
  - q: "Can two agents update the same record?"
    a: "Clients with write access can edit a visible note. To avoid competing edits, choose one writer and review proposed changes before saving."
---

## Separate decisions from evidence

A 24 MB test tells you something useful about the importer. It says nothing about whether a 25 MB file should pass. When that difference is written down, a second agent can plan the missing test without repeating the first one.

Use a stable title such as “Atlas import limits”. Ask the agent to quote the current rule before it starts. When the rule changes, replace the current line and move the earlier decision to a dated history section.

## Give each task the right context

Keep product facts in the note. For a procedure you use on many projects, such as a boundary test checklist, [reuse one Agent Skill across clients](/blog/agent-skills-claude-cursor-codex/). Changing a limit then takes one edit to the project record.

## Decide who can change the record

Start with read-only access to the project folder. Ask the agent for a suggested update after a test run. Review the evidence yourself before allowing a change. For an unattended job, remember that remote requests require an open Fixnote device.

[Build a memory note and test recall in two sessions](/blog/give-ai-agents-persistent-memory/) or [choose an MCP connection](/mcp/memory-server/).
