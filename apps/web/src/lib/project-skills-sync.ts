import { type ProjectSkillFile, SkillStore, type SqlDriver } from '@fixnote/core'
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
 * Syncs active skills of `folderId` into `<project>/.agents/skills/<slug>/SKILL.md` for every
 * linked local project path when optional IDE skill sync is enabled for this folder.
 * Shows a toast warning whenever local files in a project were actually modified.
 */
export async function syncLinkedProjectsForFolder(
  driver: SqlDriver,
  folderId: string | null,
  opts: { force?: boolean } = {},
): Promise<void> {
  const syncFn = platform.syncProjectSkills
  if (!syncFn || !folderId) return
  if (!opts.force && !(await getFolderProjectSync(driver, folderId))) return

  const raw = await kvStore(driver).get(FOLDER_PROJECTS_KEY)
  if (!raw) return
  let paths: string[] = []
  try {
    const map = JSON.parse(raw) as Record<string, string[]>
    const entry = map[folderId]
    paths = Array.isArray(entry) ? entry : []
  } catch {
    return
  }
  if (!paths.length) return

  const store = new SkillStore(driver)
  const catalog = await store.listCatalog({ projectFolderId: folderId })
  // Only folder-scoped skills belonging to this folder subtree (active only — listCatalog skips drafts).
  const folderSkills = catalog.filter((s) => s.folderId !== null)
  const files: ProjectSkillFile[] = []
  for (const s of folderSkills) {
    const res = await store.readResource(s.uri, { projectFolderId: folderId })
    if (res) files.push({ slug: s.slug, content: res.text })
  }

  for (const projPath of paths) {
    try {
      const res = await syncFn(projPath, folderId, files)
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
