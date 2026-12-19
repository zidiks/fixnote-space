/**
 * The note tools as a model sees them. No imports: the remote MCP relay (a Cloudflare Worker) lists
 * them too, without the rest of core.
 */

/** What a tool needs: reading, adding and changing, or deleting. */
export type ToolLevel = 'read' | 'write' | 'full'

/** JSON Schema property (subset used by Fixnote note tools). */
export interface ToolProperty {
  type: 'string' | 'integer' | 'array' | 'object'
  description?: string
  enum?: readonly string[]
  items?: ToolProperty
  properties?: Record<string, ToolProperty>
  required?: readonly string[]
  additionalProperties?: false
}

/** JSON Schema of a tool's arguments (the subset the tools use). */
export interface ToolParameters {
  type: 'object'
  properties: Record<string, ToolProperty>
  required?: string[]
  additionalProperties?: false
}

/** A tool as a model sees it (OpenAI function calling, MCP), with the access it needs. */
export interface ToolSpec {
  name: string
  description: string
  parameters: ToolParameters
  level: ToolLevel
}

const params = (
  properties: ToolParameters['properties'],
  required: string[] = [],
): ToolParameters => ({ type: 'object', properties, required, additionalProperties: false })

const FOLDER = 'Folder id, name or path ("Work / Projects")'

/** The note tools of the MCP server and the assistant, one description for both. */
export const NOTE_TOOL_SPECS: readonly ToolSpec[] = [
  {
    name: 'search_notes',
    description:
      'Searches notes by words (Russian, English, Spanish; word forms and transliteration match too) and, where available, by meaning. Returns the best matching passage of each note with its id, folder, and section hints for large notes. Pass `queries` (up to 3 translations/synonyms) to cover mixed-language notes in one call.',
    parameters: params({
      query: { type: 'string', description: 'Words or question to look for' },
      queries: {
        type: 'array',
        description:
          'Optional list of up to 3 query formulations/translations searched together in one call',
        items: { type: 'string' },
      },
      limit: { type: 'integer', description: 'How many notes, 1 to 20 (default 8)' },
      folder: { type: 'string', description: `Only this folder and its subfolders. ${FOLDER}` },
    }),
    level: 'read',
  },
  {
    name: 'get_note',
    description:
      'Reads one note (`id`) or up to 5 notes in one call (`ids`) with folder, dates and attachments. Short and medium notes are returned whole; huge `<details>` blocks collapse with a `section` hint. Use `mode="outline"`, `mode="tasks"`, `section`, or `lines` ("120:40" or "120-160") to read large notes selectively.',
    parameters: params({
      id: { type: 'string', description: 'Note id (for a single note)' },
      ids: {
        type: 'array',
        description: 'Optional list of up to 5 note ids to read in one call',
        items: { type: 'string' },
      },
      mode: {
        type: 'string',
        enum: ['full', 'outline', 'tasks', 'raw'],
        description:
          'full (default: whole note, collapses giant <details>), outline (headings & sizes), tasks (checklists only), raw (verbatim including giant <details>)',
      },
      section: {
        type: 'string',
        description:
          'Heading or <details> summary title to read just that section (case-insensitive substring match)',
      },
      lines: {
        type: 'string',
        description:
          '1-based line range: "start:count" (e.g. "120:40") or "start-end" (e.g. "120-160")',
      },
    }),
    level: 'read',
  },
  {
    name: 'list_recent',
    description:
      'Notes with a short excerpt and their folder, most recently edited first. With `folder`: what is in that folder and its subfolders.',
    parameters: params({
      limit: { type: 'integer', description: '1 to 50 (default 10)' },
      folder: { type: 'string', description: FOLDER },
    }),
    level: 'read',
  },
  {
    name: 'list_folders',
    description: 'Folders you can use, with their ids and note counts.',
    parameters: params({}),
    level: 'read',
  },
  {
    name: 'daily_note',
    description:
      "Reads the daily note of a date (default today). With `append`, adds text to it (creating the day's note if needed) and returns a brief confirmation.",
    parameters: params({
      date: { type: 'string', description: 'YYYY-MM-DD' },
      append: { type: 'string', description: 'Markdown to add' },
    }),
    level: 'read',
  },
  {
    name: 'create_note',
    description:
      'Saves a new note (Markdown; the first line becomes its title). Call list_folders first when placing a note in a folder, and pass its id or full path. Without `folder` it lands on Home without a folder. The user sees it in Fixnote and can undo it.',
    parameters: params(
      { content: { type: 'string' }, folder: { type: 'string', description: FOLDER } },
      ['content'],
    ),
    level: 'write',
  },
  {
    name: 'append_to_note',
    description: 'Adds Markdown to the end of an existing note.',
    parameters: params({ id: { type: 'string' }, content: { type: 'string' } }, ['id', 'content']),
    level: 'write',
  },
  {
    name: 'edit_note',
    description:
      'Changes part of a note without rewriting the whole file. Pass `find` + `replace` for one edit, or `edits` (array of up to 20 `{ find, replace }` pairs) to apply multiple atomic edits in one call. Prefer it to update_note for small changes. Read the note with get_note first.',
    parameters: params(
      {
        id: { type: 'string' },
        find: { type: 'string', description: 'Exact text to replace (for a single edit)' },
        replace: { type: 'string', description: 'New text (empty to remove the passage)' },
        edits: {
          type: 'array',
          description: 'Atomic batch of up to 20 `{ find, replace }` edits applied in order',
          items: {
            type: 'object',
            properties: {
              find: { type: 'string', description: 'Exact text to replace' },
              replace: { type: 'string', description: 'New text (empty to remove)' },
            },
            required: ['find', 'replace'],
            additionalProperties: false,
          },
        },
      },
      ['id'],
    ),
    level: 'write',
  },
  {
    name: 'update_note',
    description:
      'Replaces the whole Markdown of a note. Read it with get_note first and keep what the user did not ask to change.',
    parameters: params({ id: { type: 'string' }, content: { type: 'string' } }, ['id', 'content']),
    level: 'write',
  },
  {
    name: 'move_note',
    description: 'Moves a note to a folder, or out of any folder when `folder` is omitted.',
    parameters: params(
      { id: { type: 'string' }, folder: { type: 'string', description: FOLDER } },
      ['id'],
    ),
    level: 'write',
  },
  {
    name: 'delete_note',
    description: 'Deletes a note. The user can restore it from the AI activity log in Fixnote.',
    parameters: params({ id: { type: 'string' } }, ['id']),
    level: 'full',
  },
  {
    name: 'create_folder',
    description: 'Creates a folder, at the top level or inside `parent`.',
    parameters: params(
      {
        name: { type: 'string' },
        parent: { type: 'string', description: 'Parent folder id, name or path' },
      },
      ['name'],
    ),
    level: 'write',
  },
  {
    name: 'rename_folder',
    description: 'Gives a folder a new name.',
    parameters: params(
      {
        folder: { type: 'string', description: FOLDER },
        name: { type: 'string', description: 'New name' },
      },
      ['folder', 'name'],
    ),
    level: 'write',
  },
  {
    name: 'delete_folder',
    description:
      'Deletes a folder and the folders inside it. Their notes are kept and end up without a folder. The user can undo it in Fixnote.',
    parameters: params({ folder: { type: 'string', description: FOLDER } }, ['folder']),
    level: 'full',
  },
  {
    name: 'list_skills',
    description:
      'Lists Agent Skills (reusable SKILL.md instruction sets) available to this client, with their slug, version, description, and skill:// URI. Call get_skill(slug) when a task matches a skill.',
    parameters: params({
      folder: { type: 'string', description: `Optional project folder filter. ${FOLDER}` },
    }),
    level: 'read',
  },
  {
    name: 'get_skill',
    description:
      'Reads the full SKILL.md instructions for an Agent Skill by slug or skill:// URI. Skills are isolated from regular notes.',
    parameters: params({ slug: { type: 'string', description: 'Skill slug or skill:// URI' } }, [
      'slug',
    ]),
    level: 'read',
  },
  {
    name: 'propose_skill_edit',
    description:
      'Queues a proposed edit (or new skill) into the Fixnote Outbox for human approval. Agents cannot modify skills directly.',
    parameters: params(
      {
        slug: { type: 'string', description: 'Target skill slug' },
        content: { type: 'string', description: 'Proposed full SKILL.md markdown content' },
        reason: { type: 'string', description: 'Why this change is proposed' },
      },
      ['slug', 'content', 'reason'],
    ),
    level: 'write',
  },
]

export function noteToolSpec(name: string): ToolSpec {
  const spec = NOTE_TOOL_SPECS.find((s) => s.name === name)
  if (!spec) throw new Error(`Unknown tool ${name}`)
  return spec
}

/** Tools that change notes or folders (anything but reading). */
export function changesNotes(name: string, args: Record<string, unknown>): boolean {
  if (name === 'daily_note') return typeof args.append === 'string' && Boolean(args.append.trim())
  const spec = NOTE_TOOL_SPECS.find((s) => s.name === name)
  return spec ? spec.level !== 'read' : false
}
