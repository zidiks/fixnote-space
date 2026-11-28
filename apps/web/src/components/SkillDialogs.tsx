import {
  type Attachments,
  formatSkillMarkdown,
  type Note,
  type NotesRepo,
  parseImportedSkill,
  parseSkill,
  type SkillMeta,
  type SkillProposal,
  type SkillScope,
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
  Blocks,
  Check,
  Copy,
  Download,
  Folder,
  Globe,
  History,
  Inbox,
  RotateCcw,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useUi } from '../app/store'
import { storeFile } from '../lib/attachments'
import { useDb } from '../lib/db'
import { errorMessage } from '../lib/errors'
import { platform } from '../lib/platform'
import {
  useFolders,
  useInvalidateNotes,
  useSkillProposals,
  useSkillRevisions,
} from '../lib/queries'
import { formatRelative } from '../lib/time'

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
      { ...parsed.meta, scope: folderId ? 'folder' : parsed.meta.scope },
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
      { ...parsed.meta, scope: folderId ? 'folder' : parsed.meta.scope },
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
}: {
  open: boolean
  defaultFolderId?: string | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const { repo, driver } = useDb()
  const invalidate = useInvalidateNotes()
  const navigate = useUi((s) => s.navigate)
  const folders = useFolders().data ?? []
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [scope, setScope] = useState<SkillScope>(defaultFolderId ? 'folder' : 'global')
  const [folderId, setFolderId] = useState<string>(defaultFolderId ?? '')
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setName('')
    setDescription('')
    setScope(defaultFolderId ? 'folder' : 'global')
    setFolderId(defaultFolderId ?? '')
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [open, defaultFolderId])

  const submit = async () => {
    const cleanName = name.trim()
    if (!cleanName) return
    setBusy(true)
    try {
      const slug = slugifySkill(cleanName)
      const meta: SkillMeta = {
        name: cleanName,
        slug,
        description: description.trim(),
        version: 1,
        scope,
      }
      const content = formatSkillMarkdown(meta, `# ${cleanName}\n\n`)
      const targetFolder = scope === 'folder' && folderId ? folderId : defaultFolderId
      const created = await repo.createNote({ content, folderId: targetFolder })
      await new SkillStore(driver).recordRevision(created.id, 1, content, 'Initial version')
      await invalidate()
      onClose()
      navigate({ kind: 'note', id: created.id })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="max-w-md p-5" data-back-layer>
        <DialogTitle className="flex items-center gap-2 text-base font-semibold">
          <Blocks className="size-4 text-brand" />
          {t('skills.newSkill')}
        </DialogTitle>
        <DialogDescription className="mt-1 text-sm text-muted-foreground">
          {t('skills.newSkillHint')}
        </DialogDescription>
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <Input
            ref={inputRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('skills.namePlaceholder')}
            aria-label={t('skills.namePlaceholder')}
          />
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('skills.descriptionPlaceholder')}
            aria-label={t('skills.descriptionPlaceholder')}
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setScope('global')}
              className={cn(
                'flex flex-1 items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-xs font-medium transition-colors',
                scope === 'global'
                  ? 'border-brand bg-brand/10 text-brand'
                  : 'text-muted-foreground hover:bg-accent',
              )}
            >
              <Globe className="size-3.5" />
              {t('skills.scopeGlobal')}
            </button>
            <button
              type="button"
              onClick={() => setScope('folder')}
              className={cn(
                'flex flex-1 items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-xs font-medium transition-colors',
                scope === 'folder'
                  ? 'border-brand bg-brand/10 text-brand'
                  : 'text-muted-foreground hover:bg-accent',
              )}
            >
              <Folder className="size-3.5" />
              {t('skills.scopeFolder')}
            </button>
          </div>
          {scope === 'folder' ? (
            <select
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              className="h-9 w-full rounded-md border bg-background px-2.5 text-sm outline-none focus:border-ring"
            >
              <option value="">{t('common.noFolder')}</option>
              {folders
                .filter((f) => f.access !== 'view')
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
            </select>
          ) : null}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              {t('window.close')}
            </Button>
            <Button type="submit" loading={busy} disabled={!name.trim()}>
              {t('skills.create')}
            </Button>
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
            { ...parsed.meta, slug: p.slug, version: nextVersion },
            parsed.body,
          )
          if (existing) {
            await repo.updateContent(existing.id, nextContent, { base: existing.content })
            await store.recordRevision(existing.id, nextVersion, nextContent, p.reason)
          }
        } else {
          const nextContent = formatSkillMarkdown(
            { ...parsed.meta, slug: p.slug, version: 1 },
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
 * Distinct header bar shown above the editor whenever the open note is an Agent Skill (`SKILL.md`).
 * Displays the SKILL badge, version, copyable `skill://` URI, scope toggle, revision history, and
 * `SKILL.md` export.
 */
export function SkillHeader({
  note,
  onRestore,
}: {
  note: Note
  onRestore: (content: string) => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const { data: revisions = [] } = useSkillRevisions(note.skill ? note.id : null)
  const [restoring, setRestoring] = useState<string | null>(null)
  if (!note.skill) return null
  const uri = skillUri(note.skill.slug)

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border bg-card/80 px-3.5 py-2.5 text-xs">
      <span className="inline-flex items-center gap-1 rounded-md bg-brand/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-brand">
        <Blocks className="size-3" />
        SKILL
      </span>
      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
        v{note.skill.version}
      </span>
      <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
        {note.skill.scope === 'global' ? (
          <>
            <Globe className="size-3" />
            {t('skills.scopeGlobal')}
          </>
        ) : (
          <>
            <Folder className="size-3" />
            {t('skills.scopeFolder')}
          </>
        )}
      </span>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard.writeText(uri)
          toast(t('skills.uriCopied'))
        }}
        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
        title={uri}
      >
        <span className="max-w-44 truncate">{uri}</span>
        <Copy className="size-3 shrink-0" />
      </button>
      <div className="ml-auto flex items-center gap-1">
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
                            await onRestore(rev.content)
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
  )
}
