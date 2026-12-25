import { CHAT_CLEARED_KEY, CHAT_SUMMARY_KEY, voiceKeys } from './ai/chat'
import { ASSISTANT_MEMORY_KEY } from './ai/memory'
import type { BlobStore, SqlDriver } from './platform'
import { parseProtectedReference, protectedReferenceMatches } from './privacy/reference'

/**
 * Changes on this device the server does not have yet: notes, folders and files not pushed, and
 * shared notes not saved. Removing the notes from the device loses them.
 */
export async function unsyncedChanges(db: SqlDriver): Promise<number> {
  const [row] = await db.query<{ n: number }>(
    `SELECT (SELECT count(*) FROM notes WHERE dirty = 1 AND shared_id IS NULL)
          + (SELECT count(*) FROM folders WHERE dirty = 1 AND shared_id IS NULL)
          + (SELECT count(*) FROM link_folders WHERE dirty = 1)
          + (SELECT count(*) FROM link_folder_items WHERE dirty = 1)
          + (SELECT count(*) FROM folder_order WHERE dirty = 1)
          + (SELECT count(*) FROM attachments WHERE uploaded = 0)
          + (SELECT count(*) FROM note_revisions WHERE dirty = 1)
          + (SELECT count(*) FROM kv WHERE key LIKE 'privacy.fragment.%' AND json_extract(value, '$.pending') = 1)
          + (SELECT count(*) FROM shared_docs WHERE dirty = 1)
          + (SELECT count(*) FROM shared_folders WHERE layout_dirty = 1) AS n`,
  )
  return Number(row?.n ?? 0)
}

/**
 * Removes an account's notes from this device: notes, folders, files and everything made from
 * them (the search index, the assistant's chat and its memory of the user, the AI log, tidy suggestions, conflicts, shared
 * notes and the sync position), so another account can start here or nothing stays on a computer
 * that is not yours. Device settings (AI, MCP access) stay. The account's copy on the server is
 * untouched.
 */
export async function forgetLocalNotes(db: SqlDriver, blobs: BlobStore): Promise<void> {
  const files = await db.query<{ id: string }>('SELECT id FROM attachments')
  const protectedIds = new Set<string>()
  const protectedFiles = await db.query<{ key: string }>(
    "SELECT key FROM kv WHERE key LIKE 'privacy.fragment.%'",
  )
  for (const { key } of protectedFiles) {
    const id = key.slice('privacy.fragment.'.length)
    if (/^[0-9a-f-]{36}$/.test(id)) protectedIds.add(id)
  }
  const refRows = await db.query<{ content: string }>(
    `SELECT content FROM notes WHERE instr(content, '⟦fixnote-private:v1:') > 0
     UNION ALL
     SELECT content FROM note_revisions WHERE instr(content, '⟦fixnote-private:v1:') > 0`,
  )
  for (const { content } of refRows) {
    for (const m of protectedReferenceMatches(content)) {
      const ref = parseProtectedReference(m[0])
      if (ref && /^[0-9a-f-]{36}$/.test(ref.fragmentId)) protectedIds.add(ref.fragmentId)
    }
  }
  const recordings = await voiceKeys(db)
  await db.transaction(async (tx) => {
    for (const table of [
      'notes',
      'folders',
      'chunks',
      'chat_messages',
      'link_previews',
      'attachments',
      'note_attachments',
      'ai_actions',
      'tidy_suggestions',
      'sync_conflicts',
      'shared_docs',
      'shared_folders',
      'shared_files',
      'image_text',
      'note_comments',
      'note_revisions',
      'note_folders',
      'link_folder_items',
      'link_folders',
      'folder_order',
      'skill_revisions',
      'skill_proposals',
      'skill_usage',
    ])
      await tx.execute(`DELETE FROM ${table}`)
    await tx.execute(
      `DELETE FROM kv
        WHERE key LIKE 'sync.%'
           OR key LIKE 'capture.%'
           OR key LIKE 'mcp.remote%'
           OR key LIKE 'mcp.savings.%'
           OR key LIKE 'privacy.%'
           OR key LIKE 'links.%'
           OR key LIKE 'folder.%'
           OR key IN (?, ?, ?, ?, ?)`,
      // What the assistant knows about the user is about this account, not the device.
      [
        'mcp.scope',
        'note_attachments.backfilled',
        CHAT_SUMMARY_KEY,
        CHAT_CLEARED_KEY,
        ASSISTANT_MEMORY_KEY,
      ],
    )
  })
  for (const { id } of files) await blobs.delete(`att/${id}`).catch(() => undefined)
  for (const id of protectedIds) await blobs.delete(`protected/${id}`).catch(() => undefined)
  for (const key of recordings) await blobs.delete(key).catch(() => undefined)
}
