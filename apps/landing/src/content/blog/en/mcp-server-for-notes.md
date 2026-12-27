---
title: 'How to connect your notes to Claude, ChatGPT, Cursor and Codex'
metaTitle: 'Notes MCP: connect Claude, ChatGPT, Cursor and Codex'
description: 'How to connect your Fixnote notes to Claude Desktop, Claude Code, Cursor, Codex, ChatGPT and claude.ai over Local or Remote MCP, set permissions and scope folders.'
date: 2026-10-03
updated: 2026-12-27
translationKey: mcp
faq:
  - q: 'Do I need Fixnote Pro to use the MCP server?'
    a: 'Not for desktop clients. Local MCP for Claude Desktop, Claude Code, Cursor and Codex is part of the Free plan and needs no account or internet. Remote MCP (https://mcp.fixnote.space/mcp) for ChatGPT and claude.ai is part of Pro.'
  - q: 'Does MCP work in the Fixnote web app?'
    a: 'Local MCP is desktop-only (Windows and macOS). Remote MCP for ChatGPT and claude.ai works from both the desktop app and an open app.fixnote.space tab when Remote access is turned on (Pro).'
  - q: 'Can Claude delete my notes through MCP?'
    a: 'On Local MCP, only if access is set to Full. Remote MCP never deletes or renames notes or folders. Anything deleted locally can be restored from AI activity in Settings → AI.'
  - q: 'Will Claude, ChatGPT or Cursor send my notes to their model?'
    a: 'Our servers never store note content or keys. Whatever scoped notes a connected client reads over Local or Remote MCP are sent to that client’s own model under its terms, so open only the folders you want to share and use Protected Fragments for secrets.'
---

You want Claude Desktop, ChatGPT, Cursor or Codex to know what you decided on a project, and maybe to add the outcome of a conversation to a note. Fixnote supports both a **Local MCP server** (Free, on your computer) and a **Remote MCP relay** (Pro, for ChatGPT and `claude.ai`). This guide covers how both modes work, which permissions to grant and how to keep an assistant inside a single work folder.

## Local MCP vs Remote MCP

| Client | Mode | Plan | Open Fixnote required? | Max access |
|---|---|---|---|---|
| Claude Desktop, Claude Code, Cursor, Codex | Local MCP (`fixnote-mcp`) | Free (no account) | No (reads local DB) | Off / Read only / Read & write / Full |
| ChatGPT, claude.ai and web AI apps | Remote MCP (`https://mcp.fixnote.space/mcp`) | Pro | Yes (desktop app or open `app.fixnote.space` tab) | Read only / Read & write (no delete/rename) |

## What MCP is and what the Fixnote server can do

The Model Context Protocol (MCP) is a standard way for AI apps to plug in outside tools. Claude Desktop, Claude Code, ChatGPT, `claude.ai`, Cursor, Codex and other clients speak it. Fixnote gives them its note tools (the same set the built-in assistant uses) plus **Agent Skills** (`SKILL.md`, SEP-2640: `list_skills`, `get_skill`, `propose_skill_edit` via Outbox).

With read access, a connected app can search your notes, read them along with their images and files, list recent notes and folders, open the daily note, and read allowed Agent Skills. With write access it can also create notes, append to them and edit them, move them between folders, create folders, attach files and propose skill edits for your approval. Deleting notes and folders requires full access (Local MCP only). Sensitive snippets marked as **Protected Fragments** are masked before MCP sees the note.

## Where the server runs

**Local MCP** ships with the Windows and macOS desktop apps and is included in the Free plan. The connected app starts it when needed, and it reads Fixnote's local database on that computer — no account and no internet required, so it works in Only on this device mode (covered in [Fixnote without the internet](/blog/offline-notes-app/)).

**Remote MCP** (`https://mcp.fixnote.space/mcp`) is included in Pro and lets ChatGPT, `claude.ai` and other web clients connect from any device. The relay holds no keys and stores no note content: it forwards each request in memory to your open desktop app or `app.fixnote.space` browser tab with Remote access enabled, where your device decrypts the notes and enforces your folder scope. See the [MCP feature page](/features/mcp/) for the full breakdown.

Open Fixnote at least once on the computer so the database exists. After updating Fixnote, restart the connected app too; the update dialog reminds you.

## How to connect it

Go to Settings → Fixnote MCP and click Add to Claude Desktop, Add to Cursor or Add to Codex. Fixnote writes its entry into that app's config file and tells you which file it changed. Then restart the app.

For any other MCP client, click Copy settings. You get a short JSON snippet with the command that starts the server; paste it wherever your client keeps its list of MCP servers.

On a Mac, move Fixnote to Applications first and open it from there. If it runs from somewhere else, Fixnote asks you to move it, because the path to the server has to stay the same.

## Access levels

| Access | What connected apps can do |
|---|---|
| Off | Nothing |
| Read only | Search and read notes, see the images and files in them. This is the default |
| Read and write | Create and edit notes and folders, but not delete them |
| Full | All of the above, plus delete |

Every change made through MCP shows up in AI activity in the same settings section. You can undo a change as long as the note hasn't been edited since, and deleted notes and folders can be restored from there.

## Which notes an app can see

By default a connected app sees all your notes. Under Visible notes, pick Selected folders and notes, then tick the folders you want (subfolders come along) and any single notes. Everything else looks to the app as if it didn't exist: search doesn't find it, and asking for it by ID gets a "not found". New notes can only be created inside the selected folders.

An image or file from a note is available only if the app can see that note.

Put one note inside the selected folder and one outside it. Then [test which notes your MCP client can read](/mcp/memory-server/).

## What to ask Claude or Cursor

For [shared AI memory](/ai-memory/), save a project decision in one note and ask a second assistant to quote it.

With read access, try something like "Find what we decided about the landing page design in my notes and turn it into a task list" or "What questions for the contractor did I write down last week?". With write access you can ask "Add a summary of this discussion to today's daily note" or "Create a release plan note in the Project folder".

In Cursor and Claude Code this works well for notes about your code: architecture decisions, commands you keep forgetting, what's left to finish. The [MCP feature page](/features/mcp/) lists everything the server can do.

Start with Read only and one folder of work notes, then ask Claude a question that only your notes can answer. Turn on write access once you've seen how the app handles your text.
