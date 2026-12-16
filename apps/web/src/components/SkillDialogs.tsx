import {
  type Attachments,
  type Folder as FolderType,
  folderPath,
  folderTree,
  formatSkillMarkdown,
  lintSkill,
  type Note,
  type NotesRepo,
  type ProjectLinkStatus,
  parseImportedSkill,
  parseSkill,
  repairSkill,
  type SkillManifest,
  type SkillMeta,
  type SkillProposal,
  SkillStore,
  skillUri,
  slugifySkill,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@fixnote/ui'
import { unzipSync } from 'fflate'
import {
  AlertTriangle,
  BarChart3,
  Blocks,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  History,
  Inbox,
  Link2,
  Pencil,
  Plug,
  RotateCcw,
  Wrench,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useUi } from '../app/store'
import { storeFile } from '../lib/attachments'
import { useDb } from '../lib/db'
import { errorMessage } from '../lib/errors'
import { kvStore } from '../lib/kv'
import { platform } from '../lib/platform'
import {
  FOLDER_PROJECTS_KEY,
  getFolderProjectSync,
  setFolderProjectSync,
  syncLinkedProjectsForFolder,
} from '../lib/project-skills-sync'
import {
  useFolders,
  useInvalidateNotes,
  useSkillProposals,
  useSkillRevisions,
  useSkillUsage,
} from '../lib/queries'
import { formatRelative } from '../lib/time'
import { SharedFolder } from './SidebarIcons'

/** Exports a Skill note as a standard `SKILL.md` file. */
export async function exportSkillMarkdown(note: { content: string; skill?: SkillMeta }) {
  const slug = note.skill?.slug || 'skill'
  const bytes = new TextEncoder().encode(note.content)
  await platform.saveFile(`${slug}.SKILL.md`, bytes, 'text/markdown')
}

/** True when a dropped file is a `SKILL.md` / `*.skill.md` file. */
export function isSkillMarkdownFile(file: File): boolean {
  return /(^|[/\\])skill\.md$/i.test(file.name) || /\.skill\.md$/i.test(file.name)
}

/**
 * Imports a `SKILL.md` file or a `.zip` containing `SKILL.md` (plus optional `references/*`
 * attached as files) into Fixnote as a Skill note. Returns the created note or null if not a skill.
 */
export async function tryImportSkillFile(
  file: File,
  repo: NotesRepo,
  attachments: Attachments,
  folderId: string | null,
): Promise<Note | null> {
  if (isSkillMarkdownFile(file)) {
    const raw = await file.text()
    const baseName = file.name.replace(/\.skill\.md$/i, '').replace(/\.md$/i, '') || 'Skill'
    const parsed = parseSkill(raw) ?? parseImportedSkill(raw, baseName)
    const content = formatSkillMarkdown(
      { ...parsed.meta, scope: folderId ? 'folder' : 'global' },
      parsed.body,
    )
    return repo.createNote({ content, folderId })
  }
  if (/\.zip$/i.test(file.name)) {
    let entries: Record<string, Uint8Array>
    try {
      entries = unzipSync(new Uint8Array(await file.arrayBuffer()))
    } catch {
      return null
    }
    const skillKey = Object.keys(entries).find((k) => /(^|\/)skill\.md$/i.test(k))
    if (!skillKey) return null
    const raw = new TextDecoder().decode(entries[skillKey])
    const baseName = file.name.replace(/\.zip$/i, '') || 'Skill'
    const parsed = parseSkill(raw) ?? parseImportedSkill(raw, baseName)
    const refLinks: string[] = []
    for (const [path, bytes] of Object.entries(entries)) {
      if (path === skillKey || path.endsWith('/') || bytes.byteLength === 0) continue
      if (path.startsWith('__MACOSX/') || /(^|\/)\./.test(path)) continue
      const refName = path.split('/').pop() || 'reference'
      try {
        const refFile = new File([bytes as BlobPart], refName)
        refLinks.push(await storeFile(attachments, refFile))
      } catch {
        // Skip files exceeding MAX_ATTACHMENT_BYTES.
      }
    }
    const body = refLinks.length
      ? `${parsed.body.trimEnd()}\n\n## References\n\n${refLinks.join('\n\n')}`
      : parsed.body
    const content = formatSkillMarkdown(
      { ...parsed.meta, scope: folderId ? 'folder' : 'global' },
      body,
    )
    return repo.createNote({ content, folderId })
  }
  return null
}

/** Quick dialog for creating a new Agent Skill (`New skill` button). */
export function NewSkillDialog({
  open,
  defaultFolderId = null,
  onClose,
  onCreated,
}: {
  open: boolean
  defaultFolderId?: string | null
  onClose: () => void
  onCreated?: (noteId: string) => void
}) {
  const { t } = useTranslation()
  const { repo, driver } = useDb()
  const invalidate = useInvalidateNotes()
  const navigate = useUi((s) => s.navigate)
  const reading = useUi((s) => s.fontMode === 'reading')
  const folders = useFolders().data ?? []
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [folderIds, setFolderIds] = useState<string[]>(defaultFolderId ? [defaultFolderId] : [])
  const [scopeOpen, setScopeOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setName('')
    setDescription('')
    setFolderIds(defaultFolderId ? [defaultFolderId] : [])
    setScopeOpen(false)
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [open, defaultFolderId])

  const writableFolders = useMemo(
    () => folderTree(folders.filter((f) => f.access !== 'view' && f.access !== 'edit')),
    [folders],
  )
  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders])
  const selectedFolders = useMemo(
    () => folderIds.map((id) => folderById.get(id)).filter((f): f is FolderType => Boolean(f)),
    [folderIds, folderById],
  )
  const selectedSet = useMemo(() => new Set(folderIds), [folderIds])

  const toggleFolder = (id: string) => {
    setFolderIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const scopeTriggerLabel = useMemo(() => {
    const first = selectedFolders[0]
    if (!first) return t('skills.scopeGlobal')
    if (selectedFolders.length === 1) return first.name
    return `${first.name} +${selectedFolders.length - 1}`
  }, [selectedFolders, t])

  const submit = async () => {
    const cleanName = name.trim()
    if (!cleanName) return
    setBusy(true)
    try {
      const slug = slugifySkill(cleanName)
      const targetFolder = folderIds[0] ?? null
      const meta: SkillMeta = {
        name: cleanName,
        slug,
        description: description.trim(),
        version: 1,
        scope: folderIds.length > 0 ? 'folder' : 'global',
        status: 'active',
      }
      const content = formatSkillMarkdown(meta, `# ${cleanName}\n\n`)
      const created = await repo.createNote({ content, folderId: targetFolder })
      if (folderIds.length > 0) {
        await repo.setNoteFolders(created.id, folderIds)
      }
      await new SkillStore(driver).recordRevision(created.id, 1, content, 'Initial version')
      await invalidate()
      onClose()
      if (onCreated) onCreated(created.id)
      else navigate({ kind: 'note', id: created.id })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent
        className={cn(
          'max-w-[480px] gap-0 overflow-hidden rounded-2xl border border-border bg-card p-0 shadow-float',
          !reading && "font-['Geist_Variable',var(--ui-font)] [font-feature-settings:normal]",
        )}
        data-back-layer
      >
        <div className="px-6 pt-6 pb-4">
          <DialogTitle className="text-lg font-semibold leading-6 text-foreground">
            {t('skills.newSkill')}
          </DialogTitle>
          <DialogDescription className="mt-1 text-sm leading-5 text-muted-foreground">
            {t('skills.newSkillDialogHint')}
          </DialogDescription>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="space-y-4 px-6 pb-5">
            <div className="space-y-1.5">
              <label
                htmlFor="new-skill-name"
                className="block text-xs font-medium leading-4 text-muted-foreground"
              >
                {t('links.titleLabel')}
              </label>
              <input
                id="new-skill-name"
                ref={inputRef}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('skills.namePlaceholder')}
                className="h-10 w-full rounded-sm border border-input bg-card px-3 text-sm leading-5 text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-ring"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="new-skill-desc"
                className="block text-xs font-medium leading-4 text-muted-foreground"
              >
                {t('skills.newSkillDescLabel')}
              </label>
              <textarea
                id="new-skill-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                placeholder={t('skills.descriptionPlaceholder')}
                className="min-h-[78px] w-full resize-none rounded-sm border border-input bg-card px-3 py-2.5 text-sm leading-5 text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-ring"
              />
              <p className="text-xs leading-4 text-muted-foreground">
                {t('skills.newSkillDescHint')}
              </p>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium leading-4 text-muted-foreground">
                {t('skills.scopeLabel')}
              </span>
              <Popover open={scopeOpen} onOpenChange={setScopeOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label={t('skills.scopeLabel')}
                    title={
                      selectedFolders.length > 0
                        ? selectedFolders.map((f) => f.name).join(', ')
                        : t('skills.scopeGlobal')
                    }
                    className="flex h-10 w-full items-center gap-2 rounded-sm border border-input bg-card px-3 text-left text-sm leading-5 text-foreground transition-colors hover:bg-accent/50 focus-visible:border-ring focus-visible:outline-none"
                  >
                    {selectedFolders.length > 0 ? (
                      <Folder className="size-4 shrink-0 text-muted-foreground" />
                    ) : (
                      <Globe className="size-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{scopeTriggerLabel}</span>
                    <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  sideOffset={4}
                  className="w-[var(--radix-popover-trigger-width)] rounded-xl border border-border bg-popover p-1 shadow-float"
                >
                  <div className="max-h-60 overflow-y-auto">
                    <button
                      type="button"
                      onClick={() => {
                        setFolderIds([])
                        setScopeOpen(false)
                      }}
                      className={cn(
                        'flex h-9 w-full items-center gap-2 rounded-sm px-2.5 text-left text-sm leading-5 text-foreground transition-colors hover:bg-accent',
                        folderIds.length === 0 && 'bg-accent/60 font-medium',
                      )}
                    >
                      <Globe className="size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{t('skills.scopeGlobal')}</span>
                      <Check
                        className={cn(
                          'size-4 shrink-0 text-foreground',
                          folderIds.length !== 0 && 'invisible',
                        )}
                      />
                    </button>
                    {writableFolders.map(({ folder: f, depth }) => {
                      const selected = selectedSet.has(f.id)
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => toggleFolder(f.id)}
                          style={{ paddingInlineStart: `${10 + depth * 14}px` }}
                          className={cn(
                            'flex h-9 w-full items-center gap-2 rounded-sm pr-2.5 text-left text-sm leading-5 text-foreground transition-colors hover:bg-accent',
                            selected && 'bg-accent/60 font-medium',
                          )}
                        >
                          <Folder className="size-4 shrink-0 text-muted-foreground" />
                          <span className="min-w-0 flex-1 truncate">{f.name}</span>
                          {f.shared ? (
                            <SharedFolder className="size-3.5 shrink-0 text-muted-foreground" />
                          ) : null}
                          <Check
                            className={cn(
                              'size-4 shrink-0 text-foreground',
                              !selected && 'invisible',
                            )}
                          />
                        </button>
                      )
                    })}
                  </div>
                  <div className="mt-1 border-t border-border px-2.5 py-1.5 text-[11px] leading-4 text-muted-foreground">
                    {t('links.multiSelectHint')}
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          </div>

          <div className="flex h-14 items-center justify-between gap-3 border-t border-border px-6">
            <span className="min-w-0 truncate text-xs text-muted-foreground">
              {t('skills.newSkillNextHint')}
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onClose}
                disabled={busy}
                className="h-8 rounded-sm px-3 text-[13px] font-medium"
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="submit"
                size="sm"
                loading={busy}
                disabled={!name.trim()}
                className="h-8 rounded-sm px-3.5 text-[13px] font-medium"
              >
                {t('skills.createSkill')}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Outbox review dialog: human approval gate for MCP agent-proposed skill changes. */
export function SkillOutboxDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const { driver, repo } = useDb()
  const invalidate = useInvalidateNotes()
  const { data: proposals = [] } = useSkillProposals(open)
  const [busyId, setBusyId] = useState<string | null>(null)

  const decide = async (p: SkillProposal, accept: boolean) => {
    setBusyId(p.id)
    try {
      const store = new SkillStore(driver)
      if (accept) {
        const parsed =
          parseSkill(p.proposedContent) ?? parseImportedSkill(p.proposedContent, p.name)
        if (p.noteId) {
          const existing = await repo.getNote(p.noteId)
          const nextVersion = (existing?.skill?.version ?? parsed.meta.version) + 1
          const nextContent = formatSkillMarkdown(
            {
              ...parsed.meta,
              slug: p.slug,
              version: nextVersion,
              scope: existing?.folderId ? 'folder' : 'global',
            },
            parsed.body,
          )
          if (existing) {
            await repo.updateContent(existing.id, nextContent, { base: existing.content })
            await store.recordRevision(existing.id, nextVersion, nextContent, p.reason)
          }
        } else {
          const nextContent = formatSkillMarkdown(
            { ...parsed.meta, slug: p.slug, version: 1, scope: 'global' },
            parsed.body,
          )
          const created = await repo.createNote({ content: nextContent })
          await store.recordRevision(created.id, 1, nextContent, p.reason)
        }
        await store.resolveProposal(p.id, 'accepted')
        toast(t('skills.proposalAccepted'))
      } else {
        await store.resolveProposal(p.id, 'rejected')
        toast(t('skills.proposalRejected'))
      }
      await invalidate()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-2xl p-5" data-back-layer>
        <DialogTitle className="flex items-center gap-2 text-base font-semibold">
          <Inbox className="size-4 text-brand" />
          {t('skills.outboxTitle')}
        </DialogTitle>
        <DialogDescription className="mt-1 text-sm text-muted-foreground">
          {t('skills.outboxHint')}
        </DialogDescription>
        <div className="mt-4 max-h-[60vh] space-y-3 overflow-y-auto">
          {!proposals.length ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t('skills.outboxEmpty')}
            </p>
          ) : (
            proposals.map((p) => (
              <div key={p.id} className="rounded-xl border bg-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-brand/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-brand">
                    {p.slug}
                  </span>
                  <span className="text-sm font-medium">{p.name}</span>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {p.clientName} · {formatRelative(p.createdAt, i18n.resolvedLanguage)}
                  </span>
                </div>
                {p.reason ? <p className="mt-2 text-xs text-muted-foreground">{p.reason}</p> : null}
                <pre
                  data-selectable
                  className="mt-3 max-h-48 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap"
                >
                  {p.proposedContent}
                </pre>
                <div className="mt-3 flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busyId !== null}
                    onClick={() => void decide(p, false)}
                  >
                    <X className="size-3.5" />
                    {t('skills.reject')}
                  </Button>
                  <Button
                    size="sm"
                    loading={busyId === p.id}
                    disabled={busyId !== null}
                    onClick={() => void decide(p, true)}
                  >
                    <Check className="size-3.5" />
                    {t('skills.accept')}
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Connect a Fixnote folder to local IDE projects: 1-click folder picker writes the universal
 * `AGENTS.md` snippet, code-block style copy button, and live status chips showing which file
 * wires the skills.
 */
export function FolderProjectDialog({
  folder,
  onClose,
}: {
  folder: FolderType | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const { driver } = useDb()
  const folders = useFolders().data ?? []
  const [projects, setProjects] = useState<string[]>([])
  const [statuses, setStatuses] = useState<Record<string, ProjectLinkStatus>>({})
  const [picking, setPicking] = useState(false)
  const [copied, setCopied] = useState(false)
  const [syncEnabled, setSyncEnabled] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [effectiveSkills, setEffectiveSkills] = useState<SkillManifest[]>([])
  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders])

  const pathLabel = useMemo(() => {
    if (!folder) return ''
    const parts = folderPath(folders, folder.id)
    return parts.length ? parts.join(' / ') : folder.name
  }, [folder, folders])

  useEffect(() => {
    if (!folder) return
    setStatuses({})
    setCopied(false)
    void getFolderProjectSync(driver, folder.id).then(setSyncEnabled)
    void new SkillStore(driver)
      .listCatalog({ projectFolderId: folder.id })
      .then(setEffectiveSkills)
      .catch(() => setEffectiveSkills([]))
    void kvStore(driver)
      .get(FOLDER_PROJECTS_KEY)
      .then((raw) => {
        if (!raw) {
          setProjects([])
          return
        }
        try {
          const map = JSON.parse(raw) as Record<string, string[]>
          const entry = map[folder.id]
          setProjects(Array.isArray(entry) ? entry : [])
        } catch {
          setProjects([])
        }
      })
  }, [driver, folder])

  // Silently check linked local project paths on desktop (exists on disk + snippet present).
  useEffect(() => {
    const check = platform.checkProjectLink
    if (!folder || !check || !projects.length) return
    let alive = true
    void Promise.all(
      projects.map(async (proj) => {
        const res = await check(proj).catch(() => null)
        return res ? ([proj, res] as const) : null
      }),
    ).then((entries) => {
      if (!alive) return
      const next: Record<string, ProjectLinkStatus> = {}
      for (const e of entries) if (e) next[e[0]] = e[1]
      setStatuses(next)
    })
    return () => {
      alive = false
    }
  }, [folder, projects])

  const saveProjects = async (next: string[]) => {
    if (!folder) return
    setProjects(next)
    const kv = kvStore(driver)
    let map: Record<string, string[]> = {}
    try {
      map = JSON.parse((await kv.get(FOLDER_PROJECTS_KEY)) ?? '{}') as Record<string, string[]>
    } catch {
      map = {}
    }
    if (next.length) map[folder.id] = next
    else delete map[folder.id]
    await kv.set(FOLDER_PROJECTS_KEY, JSON.stringify(map))
  }

  const snippet = `## Fixnote Skills\nBefore starting a task, call Fixnote MCP \`list_skills(folder: "${pathLabel}")\` and load any relevant skill with \`get_skill\`.`

  const pickProjectFolder = async () => {
    const link = platform.linkProjectFolder
    if (!link) return
    setPicking(true)
    try {
      const res = await link(snippet)
      if (!res) return
      const next = projects.includes(res.path) ? projects : [...projects, res.path]
      await saveProjects(next)
      setStatuses((prev) => ({
        ...prev,
        [res.path]: { exists: true, configured: true, file: res.file },
      }))
      toast(t('skills.projectConnected', { file: res.file }))
      if (folder && syncEnabled) {
        void syncLinkedProjectsForFolder(driver, folder.id, { force: true })
      }
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setPicking(false)
    }
  }

  const toggleProjectSync = async () => {
    if (!folder || syncing) return
    const next = !syncEnabled
    setSyncEnabled(next)
    await setFolderProjectSync(driver, folder.id, next)
    if (next) {
      setSyncing(true)
      try {
        await syncLinkedProjectsForFolder(driver, folder.id, { force: true })
      } finally {
        setSyncing(false)
      }
    }
  }

  const copySnippet = () => {
    void navigator.clipboard.writeText(snippet)
    setCopied(true)
    toast(t('skills.snippetCopied'))
    setTimeout(() => setCopied(false), 1800)
  }

  return (
    <Dialog open={folder !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-lg p-5" data-back-layer>
        <DialogTitle className="flex items-center gap-2 text-base font-semibold">
          <Plug className="size-4 text-brand" />
          {t('skills.connectProject')}
        </DialogTitle>
        <DialogDescription className="mt-1 text-sm text-muted-foreground">
          {t('skills.connectProjectHint')}
        </DialogDescription>

        <div className="mt-4 space-y-3">
          {platform.linkProjectFolder ? (
            <Button
              variant="brand"
              size="sm"
              className="w-full justify-center gap-2"
              loading={picking}
              onClick={() => void pickProjectFolder()}
            >
              <FolderOpen className="size-4" />
              {t('skills.pickProjectFolder')}
            </Button>
          ) : null}

          <div className="relative">
            <pre
              data-selectable
              className="overflow-x-auto rounded-lg border bg-muted/40 p-3 pr-10 font-mono text-xs leading-relaxed whitespace-pre-wrap"
            >
              {snippet}
            </pre>
            <button
              type="button"
              onClick={copySnippet}
              aria-label={t('skills.copySnippet')}
              title={t('skills.copySnippet')}
              className="absolute top-2 right-2 flex size-7 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:border-border hover:bg-card hover:text-foreground"
            >
              {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
            </button>
          </div>

          {platform.syncProjectSkills ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-medium text-foreground">
                  {t('skills.syncIdeSkills')}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {t('skills.syncIdeSkillsHint')}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={syncEnabled}
                disabled={syncing}
                onClick={() => void toggleProjectSync()}
                className={cn(
                  'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-150',
                  syncEnabled ? 'bg-brand' : 'bg-muted-foreground/30',
                )}
              >
                <span
                  className={cn(
                    'inline-block size-4 rounded-full bg-white shadow-xs transition-transform duration-150',
                    syncEnabled ? 'translate-x-4.5' : 'translate-x-0.5',
                  )}
                />
              </button>
            </div>
          ) : null}

          {folder ? (
            <div className="rounded-lg border bg-muted/15">
              <div className="flex items-center justify-between border-b border-border/60 px-3 py-2 text-xs font-medium text-muted-foreground">
                <span>{t('skills.activeInProject', { count: effectiveSkills.length })}</span>
              </div>
              {effectiveSkills.length === 0 ? (
                <p className="px-3 py-2.5 text-xs text-muted-foreground">
                  {t('skills.activeInProjectEmpty')}
                </p>
              ) : (
                <ul className="max-h-36 divide-y divide-border/50 overflow-y-auto">
                  {effectiveSkills.map((sk) => {
                    const isLocal = sk.folderId === folder.id
                    const sourceLabel =
                      sk.folderId === null
                        ? t('skills.scopeGlobal')
                        : (folderById.get(sk.folderId)?.name ?? folder.name)
                    return (
                      <li
                        key={sk.noteId}
                        className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                      >
                        <span className="min-w-0 truncate text-foreground">{sk.name}</span>
                        <span
                          className={cn(
                            'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium',
                            isLocal ? 'bg-brand/15 text-brand' : 'bg-muted text-muted-foreground',
                          )}
                        >
                          {sourceLabel}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          ) : null}

          {projects.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {projects.map((proj) => {
                const st = statuses[proj]
                const statusTitle = !st
                  ? undefined
                  : !st.exists
                    ? t('skills.projectStatusMissing')
                    : st.configured
                      ? t('skills.projectStatusOk', { file: st.file ?? 'AGENTS.md' })
                      : t('skills.projectStatusNoSnippet')
                const viaLabel = !st
                  ? null
                  : !st.exists
                    ? t('skills.projectChipMissing')
                    : st.configured
                      ? (st.file ?? 'AGENTS.md')
                      : t('skills.projectChipNoSnippet')
                return (
                  <span
                    key={proj}
                    title={statusTitle}
                    className="inline-flex items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 text-xs"
                  >
                    {st ? (
                      <span
                        role="img"
                        aria-label={statusTitle}
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          !st.exists ? 'bg-destructive' : st.configured ? 'bg-success' : 'bg-brand',
                        )}
                      />
                    ) : null}
                    <span className="max-w-52 truncate font-mono">{proj}</span>
                    {viaLabel ? (
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {viaLabel}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void saveProjects(projects.filter((x) => x !== proj))}
                      className="rounded-full p-0.5 text-muted-foreground hover:text-foreground"
                      aria-label={t('common.delete')}
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                )
              })}
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Distinct header & structured properties card shown above the editor whenever the open note is
 * an Agent Skill (`SKILL.md`). Displays SKILL badge, version, iOS-style Active/Draft switch,
 * structured properties (Description, Scope/Folder, 28d usage, URI), linter with 1-click Auto-fix,
 * revision history, and `SKILL.md` export.
 */
export function SkillHeader({
  note,
  folderName,
  embedded = false,
  onConnectProject,
  onUpdateContent,
}: {
  note: Note
  folderName?: string | null
  /** Inside a combined Shared Skill + SkillHeader card: omit outer margin/border. */
  embedded?: boolean
  onConnectProject?: () => void
  onUpdateContent: (content: string, opts?: { replaceBody?: boolean }) => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const { data: revisions = [] } = useSkillRevisions(note.skill ? note.id : null)
  const { data: usage } = useSkillUsage(note.skill?.slug ?? null)
  const [restoring, setRestoring] = useState<string | null>(null)
  const [fixing, setFixing] = useState(false)
  const [editingMeta, setEditingMeta] = useState(false)
  const [metaName, setMetaName] = useState('')
  const [metaDesc, setMetaDesc] = useState('')
  const [savingMeta, setSavingMeta] = useState(false)
  const [togglingStatus, setTogglingStatus] = useState(false)

  const issues = useMemo(() => lintSkill(note.content), [note.content])

  if (!note.skill) return null
  const skill = note.skill
  const isDraft = skill.status === 'draft'
  const uri = skillUri(skill.slug)

  const toggleStatus = async () => {
    if (note.readOnly || togglingStatus) return
    setTogglingStatus(true)
    try {
      const parsed = parseSkill(note.content)
      const body = parsed?.body ?? note.content
      const next = formatSkillMarkdown(
        {
          ...skill,
          scope: note.folderId ? 'folder' : 'global',
          status: isDraft ? 'active' : 'draft',
        },
        body,
      )
      await onUpdateContent(next)
    } finally {
      setTogglingStatus(false)
    }
  }

  const openMetaEditor = () => {
    setMetaName(skill.name)
    setMetaDesc(skill.description)
    setEditingMeta((prev) => !prev)
  }

  const saveMeta = async () => {
    const cleanName = metaName.trim()
    if (!cleanName) return
    setSavingMeta(true)
    try {
      const parsed = parseSkill(note.content)
      const body = parsed?.body ?? note.content
      const next = formatSkillMarkdown(
        {
          ...skill,
          name: cleanName,
          slug: slugifySkill(cleanName),
          description: metaDesc.trim(),
          scope: note.folderId ? 'folder' : 'global',
        },
        body,
      )
      await onUpdateContent(next)
      setEditingMeta(false)
    } finally {
      setSavingMeta(false)
    }
  }

  const handleAutoFix = async () => {
    setFixing(true)
    try {
      const repaired = repairSkill(note.content, {
        folderId: note.folderId,
        fallbackName: note.title || 'Skill',
      })
      await onUpdateContent(repaired, { replaceBody: true })
      toast(t('skills.fixed'))
    } finally {
      setFixing(false)
    }
  }

  return (
    <div
      className={cn(
        'text-xs',
        embedded ? '' : 'mt-3 overflow-hidden rounded-xl border border-sidebar-border bg-card/80',
      )}
    >
      {/* Top toolbar row: SKILL badge, version, Active switch, History & Export */}
      <div className="flex flex-wrap items-center gap-2.5 px-3.5 py-2.5">
        <span className="inline-flex items-center gap-1 rounded-md bg-brand/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-brand">
          <Blocks className="size-3" />
          SKILL
        </span>
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
          v{skill.version}
        </span>

        {/* Switch toggle for Active / Draft */}
        <button
          type="button"
          role="switch"
          aria-checked={!isDraft}
          disabled={note.readOnly || togglingStatus}
          onClick={() => void toggleStatus()}
          title={isDraft ? t('skills.statusDraftHint') : t('skills.statusActiveHint')}
          className={cn(
            'inline-flex items-center gap-2 rounded-md px-1 py-0.5 text-xs transition-colors',
            note.readOnly ? 'cursor-default opacity-75' : 'cursor-pointer hover:text-foreground',
          )}
        >
          <span
            className={cn('font-medium', isDraft ? 'text-muted-foreground' : 'text-foreground')}
          >
            {isDraft ? t('skills.statusDraft') : t('skills.statusActive')}
          </span>
          <span
            className={cn(
              'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors duration-150',
              isDraft ? 'bg-muted-foreground/30' : 'bg-brand',
            )}
          >
            <span
              className={cn(
                'inline-block size-3 rounded-full bg-white shadow-xs transition-transform duration-150',
                isDraft ? 'translate-x-0.5' : 'translate-x-3.5',
              )}
            />
          </span>
        </button>

        <div className="ml-auto flex items-center gap-1">
          {!note.readOnly ? (
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-7"
              onClick={openMetaEditor}
              aria-label={t('skills.editMeta')}
              title={t('skills.editMeta')}
            >
              <Pencil className="size-3.5" />
            </Button>
          ) : null}
          {revisions.length > 0 ? (
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs">
                  <History className="size-3.5" />
                  {t('skills.history')}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72 p-2">
                <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
                  {t('skills.history')}
                </p>
                <div className="max-h-60 space-y-1 overflow-y-auto">
                  {revisions.map((rev) => (
                    <div
                      key={rev.id}
                      className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-accent"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-mono font-medium">v{rev.version}</div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {rev.summary || formatRelative(rev.createdAt, i18n.resolvedLanguage)}
                        </div>
                      </div>
                      {!note.readOnly ? (
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          loading={restoring === rev.id}
                          onClick={async () => {
                            setRestoring(rev.id)
                            try {
                              await onUpdateContent(rev.content, { replaceBody: true })
                              toast(t('skills.restored', { version: rev.version }))
                            } finally {
                              setRestoring(null)
                            }
                          }}
                          aria-label={t('skills.restore')}
                        >
                          <RotateCcw className="size-3.5" />
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => void exportSkillMarkdown(note)}
          >
            <Download className="size-3.5" />
            SKILL.md
          </Button>
        </div>
      </div>

      {/* Structured Skill properties (Notion-style technical metadata table) */}
      {!editingMeta ? (
        <div className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1.5 border-t border-border/60 bg-muted/15 px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <FileText className="size-3 shrink-0" />
            {t('skills.propDescription')}
          </span>
          {note.readOnly ? (
            <span className="min-w-0 truncate text-foreground">
              {skill.description || t('skills.propEmpty')}
            </span>
          ) : (
            <button
              type="button"
              onClick={openMetaEditor}
              className="min-w-0 truncate text-left text-foreground hover:underline"
            >
              {skill.description || (
                <span className="text-muted-foreground">{t('skills.addDescription')}</span>
              )}
            </button>
          )}

          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            {note.folderId ? (
              <Folder className="size-3 shrink-0" />
            ) : (
              <Globe className="size-3 shrink-0" />
            )}
            {t('skills.propScope')}
          </span>
          <div className="flex min-w-0 items-center gap-2">
            {note.folderId && folderName ? (
              <button
                type="button"
                onClick={onConnectProject}
                className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[11px] text-foreground transition-colors hover:bg-accent"
                title={t('skills.connectProject')}
              >
                <span className="max-w-44 truncate">{folderName}</span>
                {onConnectProject ? <Plug className="size-2.5 text-brand" /> : null}
              </button>
            ) : (
              <span className="text-foreground">{t('skills.scopeGlobal')}</span>
            )}
          </div>

          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <BarChart3 className="size-3 shrink-0" />
            {t('skills.propUsage')}
          </span>
          <span
            className="text-muted-foreground tabular-nums"
            title={
              usage?.lastUsedAt
                ? formatRelative(usage.lastUsedAt, i18n.resolvedLanguage)
                : undefined
            }
          >
            {t('skills.usageCount', { count: usage?.count ?? 0 })}
          </span>

          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Link2 className="size-3 shrink-0" />
            URI
          </span>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(uri)
              toast(t('skills.uriCopied'))
            }}
            className="inline-flex w-fit max-w-full items-center gap-1.5 rounded font-mono text-[11px] text-muted-foreground hover:text-foreground"
            title={uri}
          >
            <span className="truncate">{uri}</span>
            <Copy className="size-3 shrink-0" />
          </button>
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-2 border-t border-border/60 bg-muted/20 px-3.5 py-2.5"
          onSubmit={(e) => {
            e.preventDefault()
            void saveMeta()
          }}
        >
          <Input
            value={metaName}
            onChange={(e) => setMetaName(e.target.value)}
            placeholder={t('skills.namePlaceholder')}
            className="h-8 min-w-44 flex-1 text-xs"
          />
          <Input
            value={metaDesc}
            onChange={(e) => setMetaDesc(e.target.value)}
            placeholder={t('skills.descriptionPlaceholder')}
            className="h-8 min-w-52 flex-[2] text-xs"
          />
          <Button type="submit" size="sm" className="h-8 text-xs" loading={savingMeta}>
            {t('links.add')}
          </Button>
        </form>
      )}

      {issues.length > 0 && !note.readOnly ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 bg-brand/5 px-3.5 py-2">
          <AlertTriangle className="size-3.5 shrink-0 text-brand" />
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">
            {issues.map((iss) => t(`skills.lint.${iss.code}`)).join(' · ')}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 px-2.5 text-xs"
            loading={fixing}
            onClick={() => void handleAutoFix()}
          >
            <Wrench className="size-3" />
            {t('skills.autoFix')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
