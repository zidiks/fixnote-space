import { MARK_END, MARK_START, toPlainText } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { cn, Dialog, DialogContent, DialogTitle, Kbd } from '@fixnote/ui'
import { Command } from 'cmdk'
import { CalendarDays, FileText, Search, Sparkles, SquarePen } from 'lucide-react'
import { type ReactNode, useDeferredValue, useEffect, useState } from 'react'
import { useUi } from '../app/store'
import { track } from '../lib/analytics'
import { warmSemantic } from '../lib/assistant/assistant'
import { useBackLayer } from '../lib/nav-history'
import {
  useCreateNote,
  useOpenDaily,
  useRecents,
  useSearch,
  useSearchSession,
  useSimilar,
} from '../lib/queries'
import { formatCardDate } from '../lib/time'

/** Renders an FTS snippet, turning the private-use markers into <mark> without any HTML parsing. */
export function Snippet({ text }: { text: string }) {
  const parts: ReactNode[] = []
  let rest = text
  let key = 0
  while (rest) {
    const start = rest.indexOf(MARK_START)
    if (start < 0) {
      parts.push(rest)
      break
    }
    const end = rest.indexOf(MARK_END, start)
    if (end < 0) {
      parts.push(rest.replace(MARK_START, ''))
      break
    }
    parts.push(rest.slice(0, start))
    parts.push(
      <mark key={key++} className="rounded-sm bg-highlight px-0.5 text-inherit">
        {rest.slice(start + 1, end)}
      </mark>,
    )
    rest = rest.slice(end + 1)
  }
  return <>{parts}</>
}

const itemClass =
  'flex min-h-9.5 cursor-default items-center gap-3 rounded-sm px-3 py-2.25 text-sm outline-none data-[selected=true]:bg-accent [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground'
const groupClass =
  '[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground'

export function Spotlight() {
  const { t, i18n } = useTranslation()
  const open = useUi((s) => s.spotlightOpen)
  const initialQuery = useUi((s) => s.spotlightQuery)
  const setOpen = useUi((s) => s.setSpotlightOpen)
  const navigate = useUi((s) => s.navigate)
  const [q, setQ] = useState('')
  const query = useDeferredValue(q)
  const recents = useRecents(8, open)
  const search = useSearch(query)
  const similar = useSimilar(query)
  const createNote = useCreateNote()
  const openDaily = useOpenDaily()

  // Warm the semantic worker non-blockingly as soon as the user opens Spotlight.
  useEffect(() => {
    if (!open) return
    warmSemantic()
    if (initialQuery) setQ(initialQuery)
  }, [open, initialQuery])

  const close = () => {
    setOpen(false)
    setQ('')
  }
  useBackLayer(open, close)
  const openNote = (n: { id: string }) => {
    if (q.trim()) track('search_result_opened')
    close()
    navigate({ kind: 'note', id: n.id })
  }

  const commands = [
    {
      id: 'new',
      icon: SquarePen,
      label: t('spotlight.newNote'),
      run: () =>
        createNote.mutate(
          { content: '' },
          { onSuccess: (n) => navigate({ kind: 'note', id: n.id }) },
        ),
    },
    {
      id: 'today',
      icon: CalendarDays,
      label: t('spotlight.today'),
      run: () =>
        openDaily.mutate(undefined, { onSuccess: (n) => navigate({ kind: 'note', id: n.id }) }),
    },
  ].filter((c) => !q.trim() || c.label.toLowerCase().includes(q.trim().toLowerCase()))

  const hits = query.trim() ? (search.data ?? []) : []
  // Word matches first; meaning matches only add notes the words missed ("розыгрыш" → "giveaway").
  const hitIds = new Set(hits.map((h) => h.note.id))
  const related = query.trim()
    ? (similar.data ?? []).filter((s) => !hitIds.has(s.noteId)).slice(0, 4)
    : []
  const lang = i18n.resolvedLanguage

  // Ignore stale/deferred results and wait for both word and semantic matches.
  const empty =
    query === q &&
    !hits.length &&
    !related.length &&
    !commands.length &&
    search.isSuccess &&
    !search.isFetching &&
    (!similar.isEnabled || (similar.isSuccess && !similar.isFetching))
  useSearchSession(open && Boolean(q.trim()), empty)

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <DialogContent data-back-layer aria-describedby={undefined} className="rounded-lg p-0">
        <DialogTitle className="sr-only">{t('sidebar.search')}</DialogTitle>
        <Command shouldFilter={false} loop className="flex max-h-[min(70vh,520px)] flex-col">
          <div className="flex items-center gap-3 border-b px-4">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <Command.Input
              value={q}
              onValueChange={setQ}
              placeholder={t('spotlight.placeholder')}
              className={cn(
                'flex-1 bg-transparent outline-none placeholder:text-muted-foreground pointer-coarse:text-base',
                q.length > 0 ? 'h-12 text-base' : 'h-11 text-sm',
              )}
            />
            <Kbd>Esc</Kbd>
          </div>
          <Command.List className="overflow-y-auto p-3">
            {q.trim() &&
            !hits.length &&
            !related.length &&
            !commands.length &&
            !search.isFetching ? (
              <Command.Empty className="px-3 py-8 text-center text-sm text-muted-foreground">
                {t('spotlight.noResults')}
              </Command.Empty>
            ) : null}

            {q.trim() ? (
              hits.length ? (
                <Command.Group heading={t('spotlight.results')} className={groupClass}>
                  {hits.map(({ note, snippet }) => (
                    <Command.Item
                      key={note.id}
                      value={`note-${note.id}`}
                      onSelect={() => openNote(note)}
                      className={cn(itemClass, 'items-start p-3.5')}
                    >
                      <FileText className="mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">
                          {note.title || t('common.untitled')}
                        </div>
                        <div className="mt-px line-clamp-2 text-[13px] leading-[18px] text-muted-foreground">
                          <Snippet text={snippet} />
                        </div>
                      </div>
                    </Command.Item>
                  ))}
                </Command.Group>
              ) : null
            ) : recents.data?.length ? (
              <Command.Group heading={t('spotlight.recents')} className={groupClass}>
                {recents.data.map((note) => (
                  <Command.Item
                    key={note.id}
                    value={`recent-${note.id}`}
                    onSelect={() => openNote(note)}
                    className={itemClass}
                  >
                    {note.type === 'daily' ? <CalendarDays /> : <FileText />}
                    <span className="flex-1 truncate">{note.title || t('common.untitled')}</span>
                    <span className="text-xs text-muted-foreground">
                      {formatCardDate(note.updatedAt, lang)}
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            {related.length ? (
              <Command.Group heading={t('spotlight.related')} className={groupClass}>
                {related.map((r) => (
                  <Command.Item
                    key={r.noteId}
                    value={`similar-${r.noteId}`}
                    onSelect={() => openNote({ id: r.noteId })}
                    className={cn(itemClass, 'items-start p-3.5')}
                  >
                    <Sparkles className="mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{r.title || t('common.untitled')}</div>
                      <div className="mt-px line-clamp-2 text-[13px] leading-[18px] text-muted-foreground">
                        {toPlainText(r.text)}
                      </div>
                    </div>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            {commands.length ? (
              <Command.Group heading={t('spotlight.commands')} className={groupClass}>
                {commands.map((c) => (
                  <Command.Item
                    key={c.id}
                    value={`cmd-${c.id}`}
                    onSelect={() => {
                      close()
                      c.run()
                    }}
                    className={itemClass}
                  >
                    <c.icon />
                    {c.label}
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
