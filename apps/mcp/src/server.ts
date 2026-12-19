import {
  type BlobStore,
  mcpAllows,
  noteToolSpec,
  type SqlDriver,
  type ToolLevel,
  WRITING_STYLE,
  WRITING_STYLE_SHORT,
} from '@fixnote/core'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  ErrorCode,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { NotesTools, type ToolContent } from './tools'

export const VERSION = '0.1.3'

const SkillsListRequestSchema = z.object({
  method: z.literal('skills/list'),
  params: z.object({}).optional(),
})

const SkillsGetRequestSchema = z.object({
  method: z.literal('skills/get'),
  params: z.object({ uri: z.string().min(1) }),
})

/** The Fixnote MCP server over an open notes database and, when given, the app's files. */
export function createServer(db: SqlDriver, blobs?: BlobStore, dataDir?: string): McpServer {
  const server = new McpServer(
    { name: 'fixnote', version: VERSION },
    {
      capabilities: {
        resources: {},
        experimental: {
          'io.modelcontextprotocol/skills': { directoryRead: false },
        },
      },
      instructions: `${"Fixnote holds the user's personal notes (Markdown) and isolated Agent Skills (SKILL.md). Search notes before answering questions about what the user wrote, and quote note titles. For reusable workflows or instructions, call list_skills / get_skill (or SEP-2640 skills/list & resources/read); never modify skills directly — use propose_skill_edit so changes go to the Fixnote Outbox for user approval. Notes can hold images and files: get_note lists them, get_attachment opens one, attach_file adds one. Create, change, move or delete notes and folders only when the user asks; every change is shown to the user in Fixnote and can be undone there. The user decides in Fixnote what this app may do and which folders and notes it can see."} ${WRITING_STYLE_SHORT}`,
    },
  )
  const tools = new NotesTools(
    db,
    () => server.server.getClientVersion()?.name ?? 'MCP client',
    blobs,
    dataDir,
  )

  const run = async (fn: () => Promise<string | ToolContent[]>) => {
    try {
      const out = await fn()
      return { content: typeof out === 'string' ? [{ type: 'text' as const, text: out }] : out }
    } catch (err) {
      return {
        content: [
          { type: 'text' as const, text: err instanceof Error ? err.message : String(err) },
        ],
        isError: true,
      }
    }
  }

  const toolEntries: Array<{ level: ToolLevel; tool: Tool }> = []
  const register = <S extends z.ZodRawShape>(
    name: string,
    level: ToolLevel,
    config: {
      title: string
      description: string
      inputSchema: S
      annotations?: Tool['annotations']
    },
    cb: (args: z.infer<z.ZodObject<S>>) => Promise<{
      content: ToolContent[]
      isError?: boolean
    }>,
  ) => {
    const strictSchema = z.object(config.inputSchema).strict()
    const schema = z.toJSONSchema(strictSchema) as Tool['inputSchema']
    toolEntries.push({
      level,
      tool: {
        name,
        title: config.title,
        description: config.description,
        inputSchema: schema,
        ...(config.annotations ? { annotations: config.annotations } : {}),
      },
    })
    server.registerTool(name, { ...config, inputSchema: strictSchema }, cb as never)
  }

  register(
    'search_notes',
    'read',
    {
      title: 'Search notes',
      description: noteToolSpec('search_notes').description,
      inputSchema: {
        query: z.string().min(1).optional().describe('Words or question to look for'),
        queries: z
          .array(z.string().min(1))
          .min(1)
          .max(3)
          .optional()
          .describe('Optional up to 3 query formulations/translations searched in one call'),
        limit: z.number().int().min(1).max(20).optional().describe('How many notes (default 8)'),
        folder: z
          .string()
          .optional()
          .describe('Only this folder and its subfolders (id, name or path)'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, queries, limit, folder }) =>
      run(() => {
        if (queries?.length) {
          const merged = query?.trim() ? [query.trim(), ...queries] : queries
          return tools.searchMany(merged, limit, folder)
        }
        if (!query?.trim()) throw new Error('Pass `query` or `queries`.')
        return tools.search(query, limit, folder)
      }),
  )
  register(
    'get_note',
    'read',
    {
      title: 'Get a note',
      description: `${noteToolSpec('get_note').description} Attachments are listed with ids for get_attachment.`,
      inputSchema: {
        id: z.string().min(1).optional().describe('Note id (for a single note)'),
        ids: z
          .array(z.string().min(1))
          .min(1)
          .max(5)
          .optional()
          .describe('Optional list of up to 5 note ids to read in one call'),
        mode: z
          .enum(['full', 'outline', 'tasks', 'raw'])
          .optional()
          .describe(
            'full (default), outline (headings & sizes), tasks (checklists), raw (verbatim)',
          ),
        section: z
          .string()
          .min(1)
          .optional()
          .describe('Heading or <details> summary title to read only that section'),
        lines: z
          .string()
          .min(1)
          .optional()
          .describe(
            '1-based line range: "start:count" (e.g. "120:40") or "start-end" (e.g. "120-160")',
          ),
      },
      annotations: { readOnlyHint: true },
    },
    ({ id, ids, mode, section, lines }) =>
      run(() => {
        const opts = { mode, section, lines }
        if (ids?.length) {
          const merged = id?.trim() ? [id.trim(), ...ids] : ids
          return tools.getMany(merged, opts)
        }
        if (!id?.trim()) throw new Error('Pass `id` or `ids`.')
        return tools.get(id, opts)
      }),
  )
  register(
    'list_recent',
    'read',
    {
      title: 'Recent notes',
      description: noteToolSpec('list_recent').description,
      inputSchema: {
        limit: z.number().int().min(1).max(50).optional(),
        folder: z
          .string()
          .optional()
          .describe('Only this folder and its subfolders (id, name or path)'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ limit, folder }) => run(() => tools.recent(limit, folder)),
  )
  register(
    'list_folders',
    'read',
    {
      title: 'Folders',
      description: noteToolSpec('list_folders').description,
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () => run(() => tools.folders()),
  )
  register(
    'create_note',
    'write',
    {
      title: 'Create a note',
      description: noteToolSpec('create_note').description,
      inputSchema: {
        content: z.string().min(1),
        folder: z.string().optional().describe('Folder id, name or path ("Work / Projects")'),
      },
    },
    ({ content, folder }) => run(() => tools.create(content, folder)),
  )
  register(
    'append_to_note',
    'write',
    {
      title: 'Append to a note',
      description: noteToolSpec('append_to_note').description,
      inputSchema: { id: z.string().min(1), content: z.string().min(1) },
    },
    ({ id, content }) => run(() => tools.append(id, content)),
  )
  register(
    'edit_note',
    'write',
    {
      title: 'Edit part of a note',
      description: noteToolSpec('edit_note').description,
      inputSchema: {
        id: z.string().min(1),
        find: z
          .string()
          .min(1)
          .optional()
          .describe('The exact text to replace (for a single edit)'),
        replace: z.string().optional().describe('The new text (empty to remove the passage)'),
        edits: z
          .array(
            z.object({
              find: z.string().min(1).describe('Exact text to replace'),
              replace: z.string().describe('New text (empty to remove)'),
            }),
          )
          .min(1)
          .max(20)
          .optional()
          .describe('Atomic batch of up to 20 { find, replace } edits applied in order'),
      },
    },
    ({ id, find, replace, edits }) =>
      run(() => {
        if (edits?.length) return tools.editBatch(id, edits)
        if (!find) throw new Error('Pass `find` + `replace`, or `edits`.')
        return tools.edit(id, find, replace ?? '')
      }),
  )
  register(
    'update_note',
    'write',
    {
      title: 'Rewrite a note',
      description: noteToolSpec('update_note').description,
      inputSchema: { id: z.string().min(1), content: z.string().min(1) },
    },
    ({ id, content }) => run(() => tools.update(id, content)),
  )
  register(
    'get_attachment',
    'read',
    {
      title: 'Open an image or file',
      description:
        'An image or file from a note, by the id get_note lists: images come back to look at, text files as text, other files (PDF, documents) as a file.',
      inputSchema: { id: z.string().min(1).describe('Attachment id from get_note') },
      annotations: { readOnlyHint: true },
    },
    ({ id }) => run(() => tools.getAttachment(id)),
  )
  register(
    'attach_file',
    'write',
    {
      title: 'Attach a file to a note',
      description:
        'Adds an image or file to the end of a note: images show in the note, other files become a link. Give `path` (a file on this computer) or `data` (base64) with a `name`. Up to 20 MB.',
      inputSchema: {
        note: z.string().min(1).describe('Note id'),
        path: z.string().optional().describe('Full path of a file on this computer'),
        data: z.string().optional().describe('The file as base64, instead of `path`'),
        name: z.string().optional().describe('File name with extension; needed with `data`'),
        mime: z.string().optional().describe('MIME type, when the extension does not tell'),
      },
    },
    ({ note, path, data, name, mime }) => run(() => tools.attach(note, { path, data, name, mime })),
  )
  register(
    'move_note',
    'write',
    {
      title: 'Move a note',
      description: noteToolSpec('move_note').description,
      inputSchema: {
        id: z.string().min(1),
        folder: z.string().optional().describe('Folder id, name or path'),
      },
    },
    ({ id, folder }) => run(() => tools.move(id, folder ?? null)),
  )
  register(
    'delete_note',
    'full',
    {
      title: 'Delete a note',
      description: noteToolSpec('delete_note').description,
      inputSchema: { id: z.string().min(1) },
      annotations: { destructiveHint: true },
    },
    ({ id }) => run(() => tools.remove(id)),
  )
  register(
    'create_folder',
    'write',
    {
      title: 'Create a folder',
      description: noteToolSpec('create_folder').description,
      inputSchema: {
        name: z.string().min(1),
        parent: z.string().optional().describe('Parent folder id, name or path'),
      },
    },
    ({ name, parent }) => run(() => tools.createFolder(name, parent)),
  )
  register(
    'rename_folder',
    'write',
    {
      title: 'Rename a folder',
      description: noteToolSpec('rename_folder').description,
      inputSchema: {
        folder: z.string().min(1).describe('Folder id, name or path'),
        name: z.string().min(1).describe('New name'),
      },
    },
    ({ folder, name }) => run(() => tools.renameFolder(folder, name)),
  )
  register(
    'delete_folder',
    'full',
    {
      title: 'Delete a folder',
      description: noteToolSpec('delete_folder').description,
      inputSchema: { folder: z.string().min(1).describe('Folder id, name or path') },
      annotations: { destructiveHint: true },
    },
    ({ folder }) => run(() => tools.deleteFolder(folder)),
  )
  register(
    'daily_note',
    'read',
    {
      title: 'Daily note',
      description: noteToolSpec('daily_note').description,
      inputSchema: {
        date: z.string().optional().describe('YYYY-MM-DD'),
        append: z.string().optional(),
      },
    },
    ({ date, append }) => run(() => tools.daily(date, append)),
  )
  register(
    'list_skills',
    'read',
    {
      title: 'List Agent Skills',
      description: noteToolSpec('list_skills').description,
      inputSchema: {
        folder: z.string().optional().describe('Optional project folder filter'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ folder }) => run(() => tools.listSkills(folder)),
  )
  register(
    'get_skill',
    'read',
    {
      title: 'Get an Agent Skill',
      description: noteToolSpec('get_skill').description,
      inputSchema: { slug: z.string().min(1).describe('Skill slug or skill:// URI') },
      annotations: { readOnlyHint: true },
    },
    ({ slug }) => run(() => tools.getSkill(slug)),
  )
  register(
    'propose_skill_edit',
    'write',
    {
      title: 'Propose a skill edit (Outbox)',
      description: noteToolSpec('propose_skill_edit').description,
      inputSchema: {
        slug: z.string().min(1).describe('Target skill slug'),
        content: z.string().min(1).describe('Proposed full SKILL.md content'),
        reason: z.string().min(1).describe('Why this change is proposed'),
      },
    },
    ({ slug, content, reason }) => run(() => tools.proposeSkillEdit(slug, content, reason)),
  )

  // Dynamically hide tools above the user's current `mcp.access` level (e.g. read-only omits
  // write/delete schemas to cut startup context tokens in half). Every call still checks the gate.
  server.server.setRequestHandler(ListToolsRequestSchema, async () => {
    const access = await tools.access()
    return {
      tools: toolEntries.filter((entry) => mcpAllows(access, entry.level)).map((e) => e.tool),
    }
  })

  // SEP-2640 (`io.modelcontextprotocol/skills`): skills/list, skills/get, and resources/read.
  server.server.setRequestHandler(SkillsListRequestSchema, async () => {
    const skills = await tools.skillsList()
    return { skills }
  })
  server.server.setRequestHandler(SkillsGetRequestSchema, async (req) => {
    const skill = await tools.skillsGet(req.params.uri)
    if (!skill) throw new McpError(ErrorCode.InvalidParams, `Skill not found: ${req.params.uri}`)
    return { skill }
  })
  server.server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [] }))
  server.server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
    resourceTemplates: [],
  }))
  server.server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
    const res = await tools.skillsRead(req.params.uri)
    if (!res) throw new McpError(ErrorCode.InvalidParams, `Resource not found: ${req.params.uri}`)
    return { contents: [{ uri: res.uri, mimeType: res.mimeType, text: res.text }] }
  })

  // The full writing guide the in-app assistant follows, for clients that let the user pick prompts.
  server.registerPrompt(
    'writing_style',
    {
      title: 'Fixnote writing style',
      description: 'How notes written into Fixnote should read: clean, direct, well structured.',
    },
    () => ({
      messages: [
        { role: 'user' as const, content: { type: 'text' as const, text: WRITING_STYLE } },
      ],
    }),
  )

  return server
}
