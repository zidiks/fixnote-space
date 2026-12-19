import type { NoteEdit, NoteGetMode, NoteTools } from './notes-tools'
import { NOTE_TOOL_SPECS } from './tool-specs'

export * from './tool-specs'

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const int = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined
const need = (args: Record<string, unknown>, key: string): string => {
  const v = str(args[key])
  if (v === undefined) throw new Error(`\`${key}\` is required.`)
  return v
}
const strArray = (v: unknown): string[] | undefined =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : undefined

const parseEdits = (v: unknown): NoteEdit[] | undefined => {
  if (!Array.isArray(v)) return undefined
  const out: NoteEdit[] = []
  for (const item of v) {
    if (!item || typeof item !== 'object')
      throw new Error('Each entry in `edits` must be `{ find, replace }`.')
    const rec = item as Record<string, unknown>
    const find = str(rec.find)
    const replace = str(rec.replace) ?? ''
    if (!find) throw new Error('Each entry in `edits` requires a non-empty `find` string.')
    out.push({ find, replace })
  }
  return out
}

const parseGetMode = (v: unknown): NoteGetMode | undefined => {
  if (v === 'full' || v === 'outline' || v === 'tasks' || v === 'raw') return v
  return undefined
}

/** Runs a note tool by name with the arguments a model sent; errors come back as exceptions. */
export async function runNoteTool(
  tools: NoteTools,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const spec = NOTE_TOOL_SPECS.find((s) => s.name === name)
  if (spec) {
    const allowed = Object.keys(spec.parameters.properties)
    const unknown = Object.keys(args).filter(
      (k) => args[k] !== undefined && !Object.hasOwn(spec.parameters.properties, k),
    )
    if (unknown.length) {
      throw new Error(
        `Unknown argument${unknown.length > 1 ? 's' : ''} ${unknown.map((k) => `"${k}"`).join(', ')} for ${name}. Allowed: ${allowed.join(', ') || '(none)'}.`,
      )
    }
  }
  switch (name) {
    case 'search_notes': {
      const queries = strArray(args.queries)
      const q = str(args.query)
      const limit = Math.min(Math.max(int(args.limit) ?? 8, 1), 20)
      const folder = str(args.folder) || undefined
      if (queries?.length) {
        const merged = q?.trim() ? [q.trim(), ...queries] : queries
        return tools.searchMany(merged, limit, folder)
      }
      return tools.search(need(args, 'query'), limit, folder)
    }
    case 'get_note': {
      const ids = strArray(args.ids)
      const id = str(args.id)
      const opts = {
        mode: parseGetMode(args.mode),
        section: str(args.section) || undefined,
        lines: str(args.lines) || undefined,
      }
      if (ids?.length) {
        const merged = id?.trim() ? [id.trim(), ...ids] : ids
        return tools.getMany(merged, opts)
      }
      return tools.get(need(args, 'id'), opts)
    }
    case 'list_recent':
      return tools.recent(int(args.limit), str(args.folder) || undefined)
    case 'list_folders':
      return tools.folders()
    case 'daily_note':
      return tools.daily(str(args.date) || undefined, str(args.append))
    case 'create_note':
      return tools.create(need(args, 'content'), str(args.folder))
    case 'append_to_note':
      return tools.append(need(args, 'id'), need(args, 'content'))
    case 'edit_note': {
      const id = need(args, 'id')
      const edits = parseEdits(args.edits)
      if (edits?.length) return tools.editBatch(id, edits)
      return tools.edit(id, need(args, 'find'), str(args.replace) ?? '')
    }
    case 'update_note':
      return tools.update(need(args, 'id'), need(args, 'content'))
    case 'move_note':
      return tools.move(need(args, 'id'), str(args.folder) || null)
    case 'delete_note':
      return tools.remove(need(args, 'id'))
    case 'create_folder':
      return tools.createFolder(need(args, 'name'), str(args.parent))
    case 'rename_folder':
      return tools.renameFolder(need(args, 'folder'), need(args, 'name'))
    case 'delete_folder':
      return tools.deleteFolder(need(args, 'folder'))
    case 'list_skills':
      return tools.listSkills(str(args.folder) || undefined)
    case 'get_skill':
      return tools.getSkill(need(args, 'slug'))
    case 'propose_skill_edit':
      return tools.proposeSkillEdit(need(args, 'slug'), need(args, 'content'), need(args, 'reason'))
    default:
      throw new Error(`There is no tool named ${name}.`)
  }
}
