---
title: 'Protected Fragments: keep secrets out of AI and search'
metaTitle: 'Protected Fragments: Mask Secrets from AI, MCP | Fixnote'
description: 'Mark API keys, passwords and sensitive lines inside any Fixnote note. Protected Fragments encrypt separately and stay masked from search, built-in AI and MCP.'
eyebrow: Protected Fragments
intro: 'Sometimes a project note legitimately needs a staging token, recovery code or client detail right next to the architecture context. Protected Fragments let you mark sensitive lines so they stay encrypted separately and are automatically masked before search, built-in AI or MCP ever reads the note.'
card:
  title: Protected Fragments
  text: Sensitive lines inside notes are encrypted separately and masked from AI and MCP.
problem: 'Giving an AI assistant access to a work folder creates a classic leak risk: one stray API key, customer email or password pasted into a meeting note can be sent to a third-party model provider or indexed into embeddings.'
stepsTitle: How it works
steps:
  - title: Mark the sensitive passage
    text: 'Select a token, password or paragraph in any note and wrap it as a Protected Fragment. It collapses into a locked inline block inside the editor.'
  - title: Separate encryption and masking
    text: 'Fixnote encrypts the fragment separately on your device and replaces it with a placeholder before full-text search, semantic embeddings, the built-in assistant or MCP reads the note.'
  - title: Reveal only when you need it
    text: 'Unlock the fragment locally inside Fixnote to view or copy it. Connected AI clients like Claude, Cursor and ChatGPT still see only the redacted placeholder.'
privacy: 'Protected Fragments are enforced on your device before any query leaves Fixnote. Neither our sync server, nor Fixnote AI, nor Local or Remote MCP clients receive the raw secret.'
faq:
  - q: 'Can Claude, ChatGPT or Cursor read a Protected Fragment over MCP?'
    a: 'No. Both Local MCP and Remote MCP receive a redacted placeholder instead of the protected text, even when the client has read-and-write access to that folder.'
  - q: 'Does search by words or meaning index Protected Fragments?'
    a: 'No. Protected passages are excluded from the local SQLite full-text index and from semantic vector embeddings.'
  - q: 'Are Protected Fragments available on the Free plan?'
    a: 'Yes. Protected Fragments run locally on your device and are included in the Free plan with no account required.'
  - q: 'Should Protected Fragments replace a dedicated password manager?'
    a: 'No. Use a password manager like 1Password or Bitwarden for browser autofill and team vaults. Use Protected Fragments for sensitive lines that belong inline inside working notes.'
---

## Why folder permissions alone are not enough

Folder scoping in [MCP](/features/mcp/) stops an assistant from opening your personal or finance folders, but real work notes are messy. A deployment note has both the rollout steps you want Claude to read and a staging webhook secret you never want leaving your machine.

Protected Fragments draw the boundary inside the note itself. The surrounding context remains searchable and readable by your assistant and MCP tools, while the marked lines are replaced with a clean placeholder before the note enters any AI prompt.

## Defense against fourth-party leaks

Even when your notes are [end-to-end encrypted](/features/encryption/) in storage, sending a note to a cloud LLM exposes whatever plain text is in that prompt to the model provider and its sub-processors. Masking secrets at the note layer prevents accidental credential egress before a request is ever constructed.

## When another tool is better

Protected Fragments are built for inline secrets inside Markdown notes, not as a replacement for a full password manager or enterprise secrets manager like HashiCorp Vault. Keep production credentials in a vault and use Protected Fragments for working notes that mix context with sensitive snippets.
