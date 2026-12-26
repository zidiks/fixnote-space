---
label: "ChatGPT + Claude"
title: "Shared memory for ChatGPT and Claude"
metaTitle: "Shared memory for ChatGPT and Claude | Fixnote"
description: "Let ChatGPT and Claude consult the same project note over MCP. Review the decision, limit access to one folder and update it between conversations."
intro: "A launch date changes in ChatGPT. Claude still has the old date in its draft. Give both assistants access to one Fixnote note and ask each to check it before writing."
example: "Try in Claude · After connecting Fixnote"
prompt: "Read “Atlas launch” in Fixnote. Quote the approved date, then flag every date in this draft that disagrees. If the note is missing, ask me for it."
faq:
  - q: "Will this transfer my ChatGPT memories into Claude?"
    a: "No. Both tools consult a document you choose. Neither gets access to the other service’s saved memories or conversation history."
  - q: "Does the note have to be public?"
    a: "No public link is needed. Authorize each connection and limit visible notes. The assistant receives the text it reads."
---

## One handoff, two different jobs

In ChatGPT, agree on the date and ask for a short record of the decision. Include the audience. A private beta on 8 April and a public launch on 15 April can both be correct.

Save that record in Fixnote. If both Fixnote and your ChatGPT setup allow writes, ask ChatGPT to save it for you. In Claude, supply the draft and use the prompt above. The useful result is a list of lines to change, with the note as evidence.

## What you need for both web apps

Fixnote Pro includes **Relay**. Keep Fixnote open on a connected device. Add `https://mcp.fixnote.space/mcp` to each web app that supports custom MCP connections and authorize each separately. Availability depends on your plan and workspace settings.

Start with a single note and read access. If Claude needs to suggest a correction, let it draft the change in chat and edit the note yourself. That keeps the release decision in your hands.

[Follow the setup and test a change in a fresh chat](/blog/share-memory-chatgpt-claude/). If you also work in an editor, [connect Codex locally](/mcp/codex/).
