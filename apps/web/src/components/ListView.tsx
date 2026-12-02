import { subtreeCounts } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button } from '@fixnote/ui'
import { Blocks, CalendarDays, Folder, Inbox, Link2, Plus, Upload } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { type Route, useUi } from '../app/store'
import { useDb } from '../lib/db'
import { errorMessage } from '../lib/errors'
import { listFilter } from '../lib/layout'
import {
  useCounts,
  useCreateNote,
  useFolders,
  useInvalidateNotes,
  usePendingSkillProposalCount,
} from '../lib/queries'
import { startOfDay } from '../lib/time'
import { FolderKindChips } from './FolderKindChips'
import { NewLinkDialog, usePasteUrlToSave } from './NewLinkDialog'
import { EmptyState, NoteGrid, ViewMenu } from './NoteGrid'
import { SectionOwnershipChips } from './SectionOwnershipChips'
import { NewSkillDialog, SkillOutboxDialog, tryImportSkillFile } from './SkillDialogs'

/**
 * A folder, saved links, skills, or Today (reached in this layout only through the history of
 * the notes layout).
 */
type ListRoute = Extract<Route, { kind: 'folder' | 'today' | 'links' | 'skills' }>

export function ListView({ route }: { route: ListRoute }) {
  const { t } = useTranslation()
  const { repo, attachments } = useDb()
  const invalidate = useInvalidateNotes()
  const folders = useFolders().data
  const createNote = useCreateNote()
  const navigate = useUi((s) => s.navigate)
  const counts = useCounts().data
  const pendingProposals = usePendingSkillProposalCount().data ?? 0
  const importInputRef = useRef<HTMLInputElement>(null)
  const [newLinkOpen, setNewLinkOpen] = useState(false)
  const [newSkillOpen, setNewSkillOpen] = useState(false)
  const [outboxOpen, setOutboxOpen] = useState(false)

  const filter = useMemo(() => listFilter(route, startOfDay()), [route])
  const folderId = route.kind === 'folder' ? route.id : null
  const folder = folders?.find((f) => f.id === folderId)

  usePasteUrlToSave(
    route.kind === 'links' || (route.kind === 'folder' && folder?.access !== 'view'),
    folderId,
  )

  const title =
    route.kind === 'today'
      ? t('sidebar.daily')
      : route.kind === 'links'
        ? t('links.nav')
        : route.kind === 'skills'
          ? t('skills.nav')
          : (folder?.name ?? '')
  const count =
    route.kind === 'links'
      ? counts?.links
      : route.kind === 'skills'
        ? counts?.skills
        : folder && folders
          ? subtreeCounts(folders).get(folder.id)
          : undefined
  const empty =
    route.kind === 'today'
      ? t('layout.emptyToday')
      : route.kind === 'links'
        ? t('links.empty')
        : route.kind === 'skills'
          ? t('skills.empty')
          : t('list.emptyFolder')
  const Icon =
    route.kind === 'today'
      ? CalendarDays
      : route.kind === 'links'
        ? Link2
        : route.kind === 'skills'
          ? Blocks
          : Folder

  const onImportSkill = async (file: File | undefined) => {
    if (!file) return
    try {
      const created = await tryImportSkillFile(file, repo, attachments, folderId)
      if (!created) return
      await invalidate()
      toast(t('skills.imported', { name: created.title }))
      navigate({ kind: 'note', id: created.id })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const canAdd = folder?.access !== 'view'
  const onNew = !canAdd
    ? undefined
    : route.kind === 'links' || (route.kind === 'folder' && route.kindFilter === 'links')
      ? () => setNewLinkOpen(true)
      : route.kind === 'skills' || (route.kind === 'folder' && route.kindFilter === 'skills')
        ? () => setNewSkillOpen(true)
        : () =>
            createNote.mutate(
              { content: '', folderId },
              { onSuccess: (n) => navigate({ kind: 'note', id: n.id }) },
            )
  const newLabel =
    route.kind === 'links' || (route.kind === 'folder' && route.kindFilter === 'links')
      ? t('links.newLink')
      : route.kind === 'skills' || (route.kind === 'folder' && route.kindFilter === 'skills')
        ? t('skills.newSkill')
        : undefined

  return (
    <div className="mx-auto w-full max-w-4xl px-6 pt-6 pb-24">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <Icon className="size-5 text-muted-foreground" />
          {title}
        </h1>
        {count !== undefined ? (
          <span className="text-sm text-muted-foreground">{t('list.count', { count })}</span>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          {route.kind === 'links' ? (
            <Button
              variant="brand"
              size="sm"
              className="rounded-full"
              onClick={() => setNewLinkOpen(true)}
            >
              <Plus className="size-4" />
              {t('links.newLink')}
            </Button>
          ) : null}
          {route.kind === 'skills' ? (
            <>
              {pendingProposals > 0 ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-full border-brand/40 text-brand"
                  onClick={() => setOutboxOpen(true)}
                >
                  <Inbox className="size-3.5" />
                  {t('skills.outbox')}
                  <span className="ml-1 rounded-full bg-brand px-1.5 py-0.5 text-[10px] font-semibold leading-none text-brand-foreground tabular-nums">
                    {pendingProposals}
                  </span>
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() => importInputRef.current?.click()}
              >
                <Upload className="size-3.5" />
                {t('skills.import')}
              </Button>
              <Button
                variant="brand"
                size="sm"
                className="rounded-full"
                onClick={() => setNewSkillOpen(true)}
              >
                <Plus className="size-4" />
                {t('skills.newSkill')}
              </Button>
            </>
          ) : null}
          <ViewMenu />
        </div>
      </header>
      {route.kind === 'folder' ? (
        <FolderKindChips
          folderId={route.id}
          active={route.kindFilter ?? 'notes'}
          variant="overview"
          className="mt-4"
        />
      ) : null}
      {route.kind === 'links' ? (
        <SectionOwnershipChips
          section="links"
          folderId={route.folder}
          active={route.ownership ?? 'personal'}
          variant="overview"
          className="mt-4"
        />
      ) : null}
      {route.kind === 'skills' ? (
        <SectionOwnershipChips
          section="skills"
          active={route.ownership ?? 'personal'}
          variant="overview"
          className="mt-4"
        />
      ) : null}
      <NoteGrid
        filter={filter}
        empty={
          onNew ? (
            // Under the "New …" card: a hint, not a second empty box.
            <p className="mt-3 text-sm text-muted-foreground">{empty}</p>
          ) : (
            <EmptyState body={empty} />
          )
        }
        pinnedFirst
        onNew={onNew}
        newLabel={newLabel}
      />
      <input
        ref={importInputRef}
        type="file"
        accept=".md,.zip"
        className="hidden"
        onChange={(e) => {
          void onImportSkill(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <NewLinkDialog
        open={newLinkOpen}
        defaultFolderId={folderId}
        onClose={() => setNewLinkOpen(false)}
      />
      <NewSkillDialog
        open={newSkillOpen}
        defaultFolderId={folderId}
        onClose={() => setNewSkillOpen(false)}
      />
      <SkillOutboxDialog open={outboxOpen} onClose={() => setOutboxOpen(false)} />
    </div>
  )
}
