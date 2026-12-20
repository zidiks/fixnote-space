import {
  type DocProjector,
  formatSkillMarkdown,
  parseSkill,
  type SkillMeta,
  stripMangledFrontmatter,
} from '@fixnote/core'
import { updateYFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { schemaEditor } from '../../components/editor/headless'
import { LIVE_FIELD } from '../collab/live'

/** Y.Map storing Agent Skill YAML frontmatter separately from the Tiptap body fragment. */
export const SKILL_META_FIELD = 'fixnote_skill'

export function writeSkillMeta(doc: Y.Doc, meta: SkillMeta | null): void {
  const map = doc.getMap<string>(SKILL_META_FIELD)
  if (!meta) {
    for (const k of [...map.keys()]) map.delete(k)
    return
  }
  const entries: Record<string, string> = {
    name: meta.name,
    slug: meta.slug,
    description: meta.description,
    version: String(meta.version),
    scope: meta.scope,
    status: meta.status,
  }
  for (const [k, v] of Object.entries(entries)) {
    if (map.get(k) !== v) map.set(k, v)
  }
}

export function readSkillMeta(doc: Y.Doc): SkillMeta | null {
  const map = doc.getMap<string>(SKILL_META_FIELD)
  const name = map.get('name')
  const slug = map.get('slug')
  if (!name && !slug) return null
  return {
    name: name || 'Untitled skill',
    slug: slug || 'skill',
    description: map.get('description') ?? '',
    version: Math.max(1, Number.parseInt(map.get('version') ?? '1', 10) || 1),
    scope: map.get('scope') === 'folder' ? 'folder' : 'global',
    status: map.get('status') === 'draft' ? 'draft' : 'active',
  }
}

/**
 * Markdown ⇄ a shared note's Yjs document, with the editor's own schema. Going to Yjs changes as
 * little as possible (a diff against what the document has), so an edit made outside the editor
 * merges with others' edits instead of replacing the note.
 */
export const projector: DocProjector = {
  toMarkdown(state) {
    const doc = new Y.Doc()
    try {
      Y.applyUpdate(doc, state)
      const json = yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(LIVE_FIELD))
      const body = schemaEditor().markdown?.serialize(json) ?? ''
      const meta = readSkillMeta(doc)
      return meta ? formatSkillMarkdown(meta, stripMangledFrontmatter(body)) : body
    } finally {
      doc.destroy()
    }
  },
  fromMarkdown(state, markdown) {
    const editor = schemaEditor()
    const doc = new Y.Doc()
    try {
      if (state) {
        Y.applyUpdate(doc, state)
        const currentJson = yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(LIVE_FIELD))
        const currentBody = editor.markdown?.serialize(currentJson) ?? ''
        const currentMeta = readSkillMeta(doc)
        const currentMd = currentMeta
          ? formatSkillMarkdown(currentMeta, stripMangledFrontmatter(currentBody))
          : currentBody
        const norm = (s: string) => s.replace(/\r\n?/g, '\n').trimEnd()
        if (norm(currentMd) === norm(markdown)) return state
      }
      const skill = parseSkill(markdown)
      const body = skill ? stripMangledFrontmatter(skill.body) : markdown
      const json = editor.markdown?.parse(body) ?? { type: 'doc', content: [] }
      doc.transact(() => {
        writeSkillMeta(doc, skill?.meta ?? null)
        updateYFragment(doc, doc.getXmlFragment(LIVE_FIELD), editor.schema.nodeFromJSON(json), {
          mapping: new Map(),
          isOMark: new Map(),
        })
      })
      return Y.encodeStateAsUpdate(doc)
    } finally {
      doc.destroy()
    }
  },
}
