---
title: "How to Use the Same Agent Skills Across Claude, Cursor and Codex"
metaTitle: "Use the Same Agent Skills in Claude, Cursor and Codex"
description: "Import one SKILL.md into Fixnote, load it over MCP from Claude Desktop, Cursor and Codex, and compare the results with a sample release review."
date: 2026-12-27
translationKey: agent-skills-claude-cursor-codex
faq:
  - q: "Will each client automatically run the skill?"
    a: "Discovery depends on the client. Explicitly request the skill and check the tool result to confirm which version it loaded."
  - q: "Do I need three copies of SKILL.md?"
    a: "No. With MCP, each connected client can fetch the same skill from Fixnote. Existing files in a repository can still contain different rules."
---

Keep one SKILL.md in Fixnote and ask Claude Desktop, Cursor and Codex to fetch it through MCP. You can compare the version each client read and check the results against the same example.

If you already have a project in progress, try [Project Handoff from the free Agent Skills collection](/skills/#project-handoff) to carry your decisions into the next chat.

Consider a release announcement. It says export works on Windows and macOS, but you only have a passing Windows test. A useful review should catch the missing evidence in all three clients.

## 1. Save a small skill

Save the following as `SKILL.md`. In Fixnote, open **Skills → Import SKILL.md**. Check that the imported skill is called `release-check`. Choose a project folder such as Atlas if the instructions apply only there.

```markdown
---
name: release-check
description: Review a release draft against supplied evidence.
---

1. Quote each claim about a shipped feature.
2. Match it to a supplied test result.
3. Flag unsupported claims as "Needs evidence".
4. Return a table with Claim, Evidence and Verdict.
5. Keep the original draft unchanged.
```

[Check your SKILL.md in the browser](/tools/skill-linter/) before importing. Keep the procedure in the skill and put this week’s results in the task or a [project note](/ai-memory/persistent-memory-for-ai-agents/).

## 2. Connect the three clients

On your computer, open **Settings → Fixnote MCP**. Make Atlas visible, then use **Add to Claude Desktop**, **Add to Cursor** and **Add to Codex**. Restart each client. This local setup is included in Free. [Review the MCP permissions](/features/mcp/) before granting access.

In a new chat in each client, make the first request explicit.

> Use Fixnote’s list_skills for Atlas. Find release-check, report its version and load it with get_skill. If you cannot load it, stop. Do not invent a review checklist.

Check the tool output. If a client cannot find the skill, check the selected folder and whether the client has enabled Fixnote tools. A client reading an older file in the repository may also have conflicting instructions.

## 3. Run the same review three times

Paste this into each chat.

> Apply release-check. Draft — “CSV export works on Windows and macOS.” Test log — “Windows 11, CSV export passed.” No other results are available.

Each review should separate Windows from macOS, cite the Windows test and mark macOS as needing evidence. Compare those judgments, not the wording. A missing test is enough reason to hold the claim. It does not establish that the feature failed.

## 4. Revise the checklist once

Ask one client to propose a change with `propose_skill_edit` requiring a separate row per operating system. Review the diff in **Skills → Outbox**. Approve only the intended change. In fresh chats, fetch the skill again and check that all three clients report the updated version.

[Set up Codex on your computer](/mcp/codex/) or [compare local MCP with a web connection](/mcp/memory-server/).
