---
label: "Codex"
title: "Connect Codex to your notes with MCP"
metaTitle: "Codex MCP setup for local project notes | Fixnote"
description: "Add the Fixnote MCP server to Codex on Windows or Mac. Limit access to a folder, restart Codex and verify it can find a project decision."
intro: "Let Codex look up a project decision before it touches the code. The local Fixnote MCP server reads your notes on the same computer. It works on the Free plan without a Fixnote account."
example: "First request in Codex"
prompt: "Use Fixnote to find “Atlas export”. Quote the required encoding and give me the note title. Find the relevant test in this repository. Leave the files unchanged."
faq:
  - q: "Does this connect a hosted Codex environment?"
    a: "This setup registers a server on your computer. A separate cloud environment cannot start that local process."
  - q: "Does read-only access prevent code edits?"
    a: "It limits what Codex can change in Fixnote. Your repository and shell permissions are separate."
---

## Set up the local server

1. [Install Fixnote](/download/) on the Windows PC or Mac where you use Codex. On macOS, move Fixnote to Applications before opening it.
2. Create a folder called Atlas. Add an “Atlas export” note with the sentence “Export CSV as UTF-8.” Put a short test word of your choice on the next line.
3. In **Settings → Fixnote MCP**, choose **Read only**. Under **Visible notes**, choose **Selected folders and notes** and tick Atlas. This includes its subfolders.
4. Click **Add to Codex**. Restart Codex and open the project.

## Check the connection before changing code

Use the request above. Then ask for the test word without including it in your prompt. A correct answer and a Fixnote tool call tell you more than a plausible guess about CSV files.

If the tools are missing, check that you restarted the local client on the same machine. If they appear but the note is missing, check the selected folder and the title. A local connection keeps storage on the device. Text retrieved for a model can still reach its provider.

## Keep the review process consistent

[Give Claude, Cursor and Codex the same review checklist](/blog/agent-skills-claude-cursor-codex/) or [compare the two MCP connection options](/mcp/memory-server/).
