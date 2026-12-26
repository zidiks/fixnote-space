---
title: 'Agent Skills (SKILL.md) for your AI workflows'
metaTitle: 'Agent Skills (SKILL.md) with MCP & Outbox | Fixnote'
description: 'Store reusable SKILL.md playbooks in Fixnote, expose them to Claude, Cursor and ChatGPT over MCP (SEP-2640), and review agent edits in the Outbox.'
eyebrow: Agent Skills
intro: 'Notes hold facts and decisions; Agent Skills hold repeatable procedures. Keep versioned SKILL.md playbooks inside your encrypted Fixnote folders so Claude, Cursor, Codex and ChatGPT follow your exact steps without rewriting prompts every session.'
card:
  title: Agent Skills (SKILL.md)
  text: Reusable procedures for AI agents, exposed via MCP with Outbox approval.
problem: 'You explain the same release checklist, code-review standard or writing rules to AI assistants over and over. Keeping instructions scattered across repo folders or chat custom instructions breaks down as soon as you switch tools or work across multiple projects.'
stepsTitle: How it works
steps:
  - title: Create a skill in a folder
    text: 'Write a SKILL.md note inside a project folder or at the workspace level. Folder skills inherit downward, so every project gets its own rules alongside your global defaults.'
  - title: Expose skills over MCP
    text: 'Connected clients discover your playbooks via list_skills and get_skill (or SEP-2640 skills/list and resources/read). Both Local MCP and Remote MCP support the same skill protocol.'
  - title: Review changes in the Outbox
    text: 'Agents cannot overwrite a skill silently. When an assistant spots a missing step, it calls propose_skill_edit and the diff waits in your Fixnote Outbox for one-click approval or rejection.'
privacy: 'Skills live in your local encrypted database and sync with end-to-end encryption on Pro. Local MCP reads skills directly on your machine; Remote MCP relays them through your open device without storing plain text on our server.'
faq:
  - q: 'What is the difference between a note and an Agent Skill?'
    a: 'A note stores project context, meeting takeaways or drafts. An Agent Skill is a structured SKILL.md instruction set with a slug, description and version that MCP clients load when a task matches.'
  - q: 'Can an AI agent edit my skills directly?'
    a: 'No. Agents only have propose_skill_edit, which creates a pending proposal in the Fixnote Outbox. The active skill changes only after you review the diff and approve it.'
  - q: 'Does Fixnote sync skills with .agents/skills on disk?'
    a: 'Yes. You can keep skills in Fixnote and export or sync them to project .agents/skills directories so CLI coding agents and desktop assistants read the exact same playbook.'
  - q: 'Do Agent Skills require Fixnote Pro?'
    a: 'Creating skills and serving them over Local MCP to Claude Desktop, Claude Code, Cursor and Codex works on the Free plan. Syncing skills across devices and serving them over Remote MCP to ChatGPT or claude.ai requires Pro.'
---

## One playbook across every AI client

[Validate your SKILL.md](/tools/skill-linter/) to catch formatting errors before importing a skill.

Most teams use more than one assistant: Claude Code or Cursor in the editor, Claude Desktop for planning, and ChatGPT or claude.ai for quick research. Instead of copying system prompts into four different settings screens, store each workflow once in Fixnote as a `SKILL.md` file.

Fixnote implements the MCP Skills extension (**SEP-2640**: `skills/list`, `skills/get`, `resources/read`) alongside standard MCP tools (`list_skills`, `get_skill`, `propose_skill_edit`). Whether a client speaks native SEP-2640 or plain tool calls, it can discover your available skills and load the exact instructions on demand.

## Folder inheritance and scoping

Skills follow your folder tree. A skill placed in your root workspace applies everywhere; a skill inside `Work / Launch` applies only to that project. Because [MCP folder scoping](/features/mcp/) governs skills too, an agent restricted to one client folder only sees skills inside that folder.

## Safe collective learning with the Outbox

Procedures drift out of date when a build command or checklist step changes. When an agent hits a discrepancy, it can suggest an update via `propose_skill_edit` with a reason and the proposed Markdown. That draft never alters the live skill on its own: it sits in the Fixnote Outbox until you inspect the diff and accept or discard it.

## When another tool is better

If your engineering team already tracks every agent instruction strictly inside Git pull requests with CI checks and never shares procedures with non-technical teammates, keeping `SKILL.md` files directly in the repository is simpler. Fixnote fits when you want encrypted personal and team playbooks available across desktop, web and cloud AI clients.
