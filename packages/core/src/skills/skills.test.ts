import { beforeEach, describe, expect, it } from 'vitest'
import { NoteTools, OPEN_GATE } from '../agent/notes-tools'
import { AuditLog } from '../ai/audit'
import { prepareDatabase } from '../db/migrate'
import { NotesRepo, ReadOnlyError } from '../notes/repo'
import type { SqlDriver } from '../platform'
import { createMemoryDriver } from '../testing/memory-driver'
import {
  formatSkillMarkdown,
  lintSkill,
  parseImportedSkill,
  parseSkill,
  parseSkillUri,
  repairSkill,
  SkillStore,
  sha256Hex,
  skillUri,
  slugifySkill,
  stripMangledFrontmatter,
} from './index'

let db: SqlDriver
let repo: NotesRepo
let tools: NoteTools
let store: SkillStore

beforeEach(async () => {
  db = await createMemoryDriver()
  await prepareDatabase(db)
  repo = new NotesRepo(db)
  store = new SkillStore(db)
  tools = new NoteTools(db, repo, new AuditLog(db, repo), {
    gate: OPEN_GATE,
    provider: () => 'Test Agent',
    kinds: 'mcp',
  })
})

describe('skill markdown parsing', () => {
  it('round-trips frontmatter and body', () => {
    const md = formatSkillMarkdown(
      {
        name: 'Code Review',
        slug: 'code-review',
        description: 'Review PRs for security and clarity',
        version: 2,
        scope: 'global',
      },
      '# Code Review\n\nAlways check edge cases.',
    )
    const parsed = parseSkill(md)
    expect(parsed).not.toBeNull()
    expect(parsed?.meta).toEqual({
      name: 'Code Review',
      slug: 'code-review',
      description: 'Review PRs for security and clarity',
      version: 2,
      scope: 'global',
      status: 'active',
    })
    expect(parsed?.body).toContain('Always check edge cases.')
  })

  it('returns null for regular notes without fixnote: skill', () => {
    expect(parseSkill('# Regular note\n\nJust text')).toBeNull()
    expect(parseSkill('---\ntitle: Hello\n---\nBody')).toBeNull()
  })

  it('imports external SKILL.md without fixnote marker', () => {
    const imported = parseImportedSkill(
      '---\nname: Deploy Helper\ndescription: Helps deploy safely\n---\nRun tests first.',
      'fallback',
    )
    expect(imported.meta.name).toBe('Deploy Helper')
    expect(imported.meta.slug).toBe('deploy-helper')
    expect(imported.meta.description).toBe('Helps deploy safely')
    expect(imported.body).toBe('Run tests first.')
  })

  it('builds and parses skill:// URIs', () => {
    expect(slugifySkill('My Cool Skill!')).toBe('my-cool-skill')
    expect(skillUri('code-review')).toBe('skill://code-review/SKILL.md')
    expect(parseSkillUri('skill://code-review/SKILL.md')).toEqual({
      slug: 'code-review',
      file: 'SKILL.md',
    })
    expect(parseSkillUri('https://example.com')).toBeNull()
  })
})

describe('folder kinds & counts', () => {
  it('counts notes, links, and skills separately inside a folder', async () => {
    const folder = await repo.createFolder('Project X')
    await repo.createNote({ content: '# Meeting notes\n\nDiscussed roadmap', folderId: folder.id })
    await repo.createNote({
      content: '# Docs\n\nhttps://example.com/docs',
      folderId: folder.id,
    })
    await repo.createNote({
      content: '# Tweet\n\n[https://x.com/test/status/123](https://x.com/test/status/123)\n\nBody',
      folderId: folder.id,
    })
    await repo.createNote({
      content: formatSkillMarkdown(
        {
          name: 'Release Checklist',
          slug: 'release-checklist',
          description: 'Steps before shipping',
          version: 1,
          scope: 'folder',
        },
        'Run build and tests.',
      ),
      folderId: folder.id,
    })

    const counts = await repo.counts()
    expect(counts.skills).toBe(1)
    expect(counts.links).toBe(2)

    const kinds = await repo.folderKinds(folder.id)
    expect(kinds).toEqual({ notes: 1, links: 2, skills: 1 })

    const onlyNotes = await repo.listNotes({ filter: { folderId: folder.id, kind: 'notes' } })
    const onlyLinks = await repo.listNotes({ filter: { folderId: folder.id, kind: 'links' } })
    const onlySkills = await repo.listNotes({ filter: { folderId: folder.id, kind: 'skills' } })
    expect(onlyNotes.items).toHaveLength(1)
    expect(onlyLinks.items).toHaveLength(2)
    expect(onlySkills.items).toHaveLength(1)
    expect(onlySkills.items[0]?.skill?.slug).toBe('release-checklist')
  })

  it('lints and repairs broken skill frontmatter while keeping instructions', () => {
    const broken = '## fixnote: skill\n\n# My Checklist\n\nAlways run tests before commit.'
    expect(lintSkill(broken).map((i) => i.code)).toContain('broken_frontmatter')
    const fixed = repairSkill(broken, { folderId: 'f1' })
    const parsed = parseSkill(fixed)
    expect(parsed?.meta.name).toBe('My Checklist')
    expect(parsed?.meta.scope).toBe('folder')
    expect(parsed?.body).toContain('Always run tests before commit.')
    expect(lintSkill(fixed)).toEqual([])
  })
})

describe('SEP-2640 store & agent isolation', () => {
  it('lists catalog, returns manifest with SHA-256, and reads skill resource', async () => {
    const content = formatSkillMarkdown(
      {
        name: 'SQL Tuning',
        slug: 'sql-tuning',
        description: 'Optimize slow queries',
        version: 1,
        scope: 'global',
      },
      'Always inspect EXPLAIN QUERY PLAN.',
    )
    const note = await repo.createNote({ content })

    const catalog = await store.listCatalog()
    expect(catalog).toHaveLength(1)
    expect(catalog[0]?.uri).toBe('skill://sql-tuning/SKILL.md')
    expect(catalog[0]?.files[0]?.sha256).toBe(await sha256Hex(new TextEncoder().encode(content)))

    const manifest = await store.getManifest('sql-tuning')
    expect(manifest?.noteId).toBe(note.id)

    const res = await store.readResource('skill://sql-tuning/SKILL.md')
    expect(res?.text).toBe(content)
    expect(res?.mimeType).toBe('text/markdown')

    // Draft skills stay hidden from MCP catalog
    await repo.createNote({
      content: formatSkillMarkdown(
        {
          name: 'WIP Draft',
          slug: 'wip-draft',
          description: 'Not ready yet',
          version: 1,
          scope: 'global',
          status: 'draft',
        },
        'Draft body',
      ),
    })
    expect((await store.listCatalog()).map((s) => s.slug)).toEqual(['sql-tuning'])
  })

  it('isolates skills from regular note tools and routes edits to Outbox', async () => {
    const content = formatSkillMarkdown(
      {
        name: 'API Style',
        slug: 'api-style',
        description: 'REST conventions',
        version: 1,
        scope: 'global',
      },
      'Use plural nouns.',
    )
    const skillNote = await repo.createNote({ content })
    await repo.createNote({ content: '# Regular Note\n\nREST conventions draft' })

    // Regular tools cannot read, search, list, or create skills directly
    await expect(tools.get(skillNote.id)).rejects.toThrow(/Agent Skill/)
    const searchOut = await tools.search('REST conventions')
    expect(searchOut).toContain('Regular Note')
    expect(searchOut).not.toContain('API Style')
    const recentOut = await tools.recent(10)
    expect(recentOut).not.toContain('API Style')
    await expect(tools.create(content)).rejects.toThrow(/propose_skill_edit/)

    // Dedicated skill tools work and propose_skill_edit writes to Outbox
    const listOut = await tools.listSkills()
    expect(listOut).toContain('api-style')
    const getOut = await tools.getSkill('api-style')
    expect(getOut).toContain('Use plural nouns.')

    const proposed = await tools.proposeSkillEdit(
      'api-style',
      'Use plural nouns and cursor pagination.',
      'Add pagination rule',
    )
    expect(proposed).toContain('Outbox')
    expect(await store.pendingProposalCount()).toBe(1)

    // Original skill remains unmodified until human approves
    const unchanged = await repo.getNote(skillNote.id)
    expect(unchanged?.content).toBe(content)

    const [proposal] = await store.listProposals('pending')
    expect(proposal?.slug).toBe('api-style')
    expect(proposal?.reason).toBe('Add pagination rule')
    if (!proposal) throw new Error('Expected a pending proposal')
    await store.resolveProposal(proposal.id, 'accepted')
    expect(await store.pendingProposalCount()).toBe(0)
  })
})

describe('shared folder roles for skills', () => {
  it('blocks Moderators (edit) from creating, editing, moving, or deleting skills in a shared folder', async () => {
    const folder = await repo.createFolder('Team')
    await db.execute(
      `INSERT INTO shared_folders (shared_id, folder_id, role, folder_key, owner_id, name)
       VALUES ('sf-1', ?, 'edit', 'k', 'owner-1', 'Team')`,
      [folder.id],
    )

    // Regular notes remain writable for Moderators
    const regular = await repo.createNote({ content: '# Regular note', folderId: folder.id })
    expect(regular.readOnly).toBe(false)

    // Creating a skill in a Moderator folder is blocked
    const skillContent = formatSkillMarkdown(
      {
        name: 'Deploy Checklist',
        slug: 'deploy-checklist',
        description: 'Deploy steps',
        version: 1,
        scope: 'global',
      },
      'Run tests first.',
    )
    await expect(repo.createNote({ content: skillContent, folderId: folder.id })).rejects.toThrow(
      ReadOnlyError,
    )

    // A synced skill in that folder appears read-only and cannot be edited, moved, or deleted
    const syncedSkill = await repo.createNote({
      content: skillContent,
      folderId: folder.id,
      fromSharing: true,
    })
    await db.execute('UPDATE notes SET shared_id = ? WHERE id = ?', ['sd-1', syncedSkill.id])
    await db.execute(
      `INSERT INTO shared_docs (shared_id, note_id, role, note_key, folder_shared_id)
       VALUES ('sd-1', ?, 'edit', 'nk', 'sf-1')`,
      [syncedSkill.id],
    )

    const loaded = await repo.getNote(syncedSkill.id)
    expect(loaded?.readOnly).toBe(true)
    await expect(repo.updateContent(syncedSkill.id, `${skillContent}\nMore`)).rejects.toThrow(
      ReadOnlyError,
    )
    await expect(repo.moveNote(syncedSkill.id, null)).rejects.toThrow(ReadOnlyError)
    await expect(repo.deleteNote(syncedSkill.id)).rejects.toThrow(ReadOnlyError)
  })

  it('allows Admins (admin) to create, edit, and delete skills in a shared folder', async () => {
    const folder = await repo.createFolder('Team Admin')
    await db.execute(
      `INSERT INTO shared_folders (shared_id, folder_id, role, folder_key, owner_id, name)
       VALUES ('sf-2', ?, 'admin', 'k', 'owner-1', 'Team Admin')`,
      [folder.id],
    )

    const skillContent = formatSkillMarkdown(
      {
        name: 'Release Guide',
        slug: 'release-guide',
        description: 'How to release',
        version: 1,
        scope: 'global',
      },
      'Tag and push.',
    )
    const created = await repo.createNote({ content: skillContent, folderId: folder.id })
    await db.execute('UPDATE notes SET shared_id = ? WHERE id = ?', ['sd-2', created.id])
    await db.execute(
      `INSERT INTO shared_docs (shared_id, note_id, role, note_key, folder_shared_id)
       VALUES ('sd-2', ?, 'admin', 'nk', 'sf-2')`,
      [created.id],
    )

    const loaded = await repo.getNote(created.id)
    expect(loaded?.readOnly).toBe(false)
    const updated = await repo.updateContent(created.id, `${skillContent}\nVerify CI.`)
    expect(updated.content).toContain('Verify CI.')
    await repo.deleteNote(created.id)
    expect(await repo.getNote(created.id)).toBeNull()
  })
})

describe('folder inheritance and skill priority', () => {
  it('inherits parent company skills into child project folder with explicit priority on slug collision', async () => {
    const company = await repo.createFolder('Company')
    const project = await repo.createFolder('FixNote', company.id)
    const otherProject = await repo.createFolder('OtherApp', company.id)

    // 1. Personal skill (lowest priority)
    await repo.createNote({
      content: formatSkillMarkdown(
        {
          name: 'Personal Tip',
          slug: 'personal-tip',
          description: 'My own habit',
          version: 1,
          scope: 'global',
        },
        'Personal body',
      ),
    })

    // 2. Company-wide skills in parent folder
    await repo.createNote({
      folderId: company.id,
      content: formatSkillMarkdown(
        {
          name: 'Security Rules',
          slug: 'security-rules',
          description: 'Company security',
          version: 1,
          scope: 'folder',
        },
        'Company security body',
      ),
    })
    await repo.createNote({
      folderId: company.id,
      content: formatSkillMarkdown(
        {
          name: 'Code Style (Company)',
          slug: 'code-style',
          description: 'Default company style',
          version: 1,
          scope: 'folder',
        },
        'Company style body',
      ),
    })

    // 3. Project-specific override for `code-style` + project-only skill
    await repo.createNote({
      folderId: project.id,
      content: formatSkillMarkdown(
        {
          name: 'Code Style (FixNote)',
          slug: 'code-style',
          description: 'FixNote override',
          version: 2,
          scope: 'folder',
        },
        'FixNote style body',
      ),
    })
    await repo.createNote({
      folderId: project.id,
      content: formatSkillMarkdown(
        {
          name: 'FixNote Checklist',
          slug: 'fixnote-checklist',
          description: 'Project commands',
          version: 1,
          scope: 'folder',
        },
        'Run pnpm test',
      ),
    })

    // 4. Unrelated sibling project skill (must NOT leak into FixNote)
    await repo.createNote({
      folderId: otherProject.id,
      content: formatSkillMarkdown(
        {
          name: 'OtherApp Only',
          slug: 'other-app-only',
          description: 'Sibling project',
          version: 1,
          scope: 'folder',
        },
        'Other body',
      ),
    })

    const catalog = await store.listCatalog({ projectFolderId: project.id })
    const slugs = catalog.map((s) => s.slug)
    expect(slugs).toContain('fixnote-checklist')
    expect(slugs).toContain('security-rules')
    expect(slugs).toContain('personal-tip')
    expect(slugs).not.toContain('other-app-only')

    // On slug collision (`code-style`), project folder overrides parent company folder
    const codeStyle = catalog.find((s) => s.slug === 'code-style')
    expect(codeStyle?.name).toBe('Code Style (FixNote)')
    expect(codeStyle?.folderId).toBe(project.id)
    expect(catalog.filter((s) => s.slug === 'code-style')).toHaveLength(1)
  })

  it('strips duplicated mangled frontmatter appended at the end of a skill body', () => {
    const body = [
      '# Fixnote Release Checklist',
      '',
      'Run tests.',
      '',
      '---',
      '',
      '## name: Fixnote Release Checklist',
      'slug: fixnote-release-checklist',
      'description: Checklist',
      'version: 1',
      'scope: folder',
      'fixnote: skill',
    ].join('\n')
    expect(stripMangledFrontmatter(body)).toBe('# Fixnote Release Checklist\n\nRun tests.')
  })

  it('attaches one skill to multiple project folders and updates catalog when detaching', async () => {
    const projectA = await repo.createFolder('Project A')
    const projectB = await repo.createFolder('Project B')
    const projectC = await repo.createFolder('Project C')

    const skill = await repo.createNote({
      folderId: projectA.id,
      content: formatSkillMarkdown(
        {
          name: 'Shared Conventions',
          slug: 'shared-conventions',
          description: 'Used across A and B',
          version: 1,
          scope: 'folder',
        },
        'Follow strict typing.',
      ),
    })

    await repo.setNoteFolders(skill.id, [projectA.id, projectB.id])

    const inA = await store.listCatalog({ projectFolderId: projectA.id })
    const inB = await store.listCatalog({ projectFolderId: projectB.id })
    const inC = await store.listCatalog({ projectFolderId: projectC.id })

    expect(inA.map((s) => s.slug)).toContain('shared-conventions')
    expect(inB.map((s) => s.slug)).toContain('shared-conventions')
    expect(inC.map((s) => s.slug)).not.toContain('shared-conventions')
    expect(inA.find((s) => s.slug === 'shared-conventions')?.folderIds).toEqual([
      projectA.id,
      projectB.id,
    ])

    // Detach primary folder A — skill remains attached to B and promotes B as primary folderId.
    await repo.setNoteFolders(skill.id, [projectB.id])
    const afterA = await store.listCatalog({ projectFolderId: projectA.id })
    const afterB = await store.listCatalog({ projectFolderId: projectB.id })
    expect(afterA.map((s) => s.slug)).not.toContain('shared-conventions')
    expect(afterB.map((s) => s.slug)).toContain('shared-conventions')

    const reloaded = await repo.getNote(skill.id)
    expect(reloaded?.folderId).toBe(projectB.id)
    expect(reloaded?.folderIds).toEqual([projectB.id])
  })
})
