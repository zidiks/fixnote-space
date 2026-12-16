import { type ProjectSkillFile, SkillStore, type SqlDriver, scopeFolderIds } from '@fixnote/core'
import { i18n } from '@fixnote/i18n'
import { toast } from 'sonner'
import { kvStore } from './kv'
import { platform } from './platform'

export const FOLDER_PROJECTS_KEY = 'folder.projects'
export const FOLDER_PROJECT_SYNC_KEY = 'folder.projectSync'

export async function getFolderProjectSync(driver: SqlDriver, folderId: string): Promise<boolean> {
  const raw = await kvStore(driver).get(FOLDER_PROJECT_SYNC_KEY)
  if (!raw) return false
  try {
    const map = JSON.parse(raw) as Record<string, boolean>
    return Boolean(map[folderId])
  } catch {
    return false
  }
}

export async function setFolderProjectSync(
  driver: SqlDriver,
  folderId: string,
  enabled: boolean,
): Promise<void> {
  const kv = kvStore(driver)
  let map: Record<string, boolean> = {}
  try {
    map = JSON.parse((await kv.get(FOLDER_PROJECT_SYNC_KEY)) ?? '{}') as Record<string, boolean>
  } catch {
    map = {}
  }
  if (enabled) map[folderId] = true
  else delete map[folderId]
  await kv.set(FOLDER_PROJECT_SYNC_KEY, JSON.stringify(map))
}

/**
 * Syncs active skills of `folderId` (including inherited parent-folder skills, with project-folder
 * priority on slug collisions) into `<project>/.agents/skills/<slug>/SKILL.md` for every linked
 * local project path when optional IDE skill sync is enabled.
 * Also cascades to descendant project folders when a parent company/library folder changes.
 * Shows a toast warning whenever local files in a project were actually modified.
 */
export async function syncLinkedProjectsForFolder(
  driver: SqlDriver,
  folderId: string | null,
  opts: { force?: boolean } = {},
): Promise<void> {
  const syncFn = platform.syncProjectSkills
  if (!syncFn || !folderId) return

  const kv = kvStore(driver)
  const rawProjects = await kv.get(FOLDER_PROJECTS_KEY)
  if (!rawProjects) return
  let projectMap: Record<string, string[]> = {}
  try {
    projectMap = JSON.parse(rawProjects) as Record<string, string[]>
  } catch {
    return
  }

  let syncMap: Record<string, boolean> = {}
  try {
    syncMap = JSON.parse((await kv.get(FOLDER_PROJECT_SYNC_KEY)) ?? '{}') as Record<string, boolean>
  } catch {
    syncMap = {}
  }

  // Sync both this folder and any descendant folders (so editing a skill in a parent "Company"
  // folder also updates linked child project repos that inherit from it).
  const folderRows = await driver.query<{ id: string; parent_id: string | null }>(
    'SELECT id, parent_id FROM folders WHERE deleted_at IS NULL',
  )
  const affected = scopeFolderIds(
    { kind: 'some', folders: [folderId], notes: [] },
    folderRows.map((f) => ({ id: f.id, parentId: f.parent_id })),
  )
  const targetFolderIds = affected ? [...affected] : [folderId]

  const store = new SkillStore(driver)
  for (const targetId of targetFolderIds) {
    const enabled =
      targetId === folderId ? opts.force || Boolean(syncMap[targetId]) : Boolean(syncMap[targetId])
    if (!enabled) continue
    const entry = projectMap[targetId]
    const paths = Array.isArray(entry) ? entry : []
    if (!paths.length) continue

    const catalog = await store.listCatalog({ projectFolderId: targetId })
    // Folder + inherited parent folder skills (already prioritized & deduplicated by slug).
    const folderSkills = catalog.filter(
      (s) => s.folderId !== null || (s.folderIds?.length ?? 0) > 0,
    )
    const files: ProjectSkillFile[] = []
    for (const s of folderSkills) {
      const res = await store.readResource(s.uri, { projectFolderId: targetId })
      if (res) files.push({ slug: s.slug, content: res.text })
    }

    for (const projPath of paths) {
      try {
        const res = await syncFn(projPath, targetId, files)
        const changed = res.written.length + res.removed.length
        if (changed > 0) {
          const name = projPath.split(/[/\\]/).filter(Boolean).pop() || projPath
          toast(
            i18n.t('skills.localSkillsUpdated', {
              project: name,
              count: changed,
            }),
          )
        }
      } catch {
        // Missing folder on disk is already surfaced by the red status chip in Connect project.
      }
    }
  }
}
