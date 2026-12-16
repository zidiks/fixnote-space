import { folderTree, type NoteFilter, type NoteKindFilter } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@fixnote/ui'
import { Check, ChevronDown, MessageCircle, Mic, PhoneCall, Search, SquarePen } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useUi } from '../app/store'
import { usePlatform } from '../lib/platform'
import { useCounts, useCreateNote, useFolders } from '../lib/queries'
import { startOfDay } from '../lib/time'
import { startCall, stopCall, useCall } from '../lib/voice/call'
import { useCallSupport } from '../lib/voice/call-support'
import { toggleVoice } from '../lib/voice/voice'
import { AssistantAvatar } from './AssistantAvatar'
import { EmptyState, NoteGrid, ViewMenu } from './NoteGrid'

type Period = 'any' | 'today' | 'week' | 'month'

/**
 * "Voice note", with a chevron that opens the other way to record: a call summary (the desktop
 * app records the others through the computer's sound; elsewhere the item says where it works).
 */
function VoiceButton() {
  const { t } = useTranslation()
  const platform = usePlatform()
  const canCall = useCallSupport()
  const callStatus = useCall((s) => s.status)
  return (
    <div className="flex">
      <Button
        variant="outline"
        className="rounded-l-full rounded-r-none border-r-0 pr-3"
        onClick={() => void toggleVoice('new-note')}
      >
        <Mic />
        {t('voice.note')}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            className="rounded-l-none rounded-r-full pr-3 pl-2.5 text-muted-foreground"
            aria-label={t('call.more')}
          >
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuItem onSelect={() => void toggleVoice('new-note')}>
            <Mic />
            {t('voice.note')}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!canCall}
            onSelect={() => void (callStatus === 'recording' ? stopCall() : startCall())}
            className="items-start"
          >
            <PhoneCall className="mt-0.5 shrink-0" />
            <span className="flex flex-col gap-0.5">
              {callStatus === 'recording' ? t('tray.stopCall') : t('call.item')}
              <span className="text-xs text-muted-foreground">
                {canCall
                  ? t('call.itemHint')
                  : platform.systemAudio
                    ? t('call.olderMac')
                    : t('call.desktopOnly')}
              </span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

const DAY = 24 * 3600 * 1000

function periodStart(p: Period): number | undefined {
  if (p === 'today') return startOfDay()
  if (p === 'week') return startOfDay() - 6 * DAY
  if (p === 'month') return startOfDay() - 29 * DAY
  return undefined
}

function FilterMenu<T extends string>({
  label,
  value,
  options,
  onChange,
  showCurrent = false,
}: {
  label: string
  value: T
  /** `depth` indents an option under the one above it (folders inside folders). */
  options: { value: T; label: string; depth?: number }[]
  onChange: (v: T) => void
  /** Show the selected option's label even when on the default first option. */
  showCurrent?: boolean
}) {
  const active = options[0]?.value !== value
  const current = options.find((o) => o.value === value)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex h-8 items-center gap-1 rounded-full border px-3 text-[13px] transition-colors',
            active
              ? 'border-foreground/15 bg-card font-medium shadow-xs'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {active || showCurrent ? current?.label : label}
          <ChevronDown className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
        {options.map((o) => (
          <DropdownMenuItem
            key={o.value}
            onSelect={() => onChange(o.value)}
            style={o.depth ? { paddingInlineStart: `${0.5 + o.depth}rem` } : undefined}
          >
            <Check className={cn('size-4', o.value !== value && 'invisible')} />
            {o.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Home() {
  const { t } = useTranslation()
  const setSpotlightOpen = useUi((s) => s.setSpotlightOpen)
  const setChatOpen = useUi((s) => s.setChatOpen)
  const navigate = useUi((s) => s.navigate)
  const createNote = useCreateNote()
  const folders = useFolders().data ?? []
  const counts = useCounts().data
  const route = useUi((s) => s.route)
  // Kept in the route, so Back returns to the same view. As the notes layout's Overview (where
  // Home is a list), only on this screen.
  const overview = route.kind === 'overview'
  const [overviewScope, setOverviewScope] = useState<'all' | 'inbox'>('all')
  const scope = overview
    ? overviewScope
    : route.kind === 'home' && route.filter === 'inbox'
      ? 'inbox'
      : 'all'
  const setScope = (s: 'all' | 'inbox') =>
    overview
      ? setOverviewScope(s)
      : navigate(s === 'inbox' ? { kind: 'home', filter: 'inbox' } : { kind: 'home' }, {
          replace: true,
        })
  const [folderId, setFolderId] = useState('')
  const [kind, setKind] = useState<NoteKindFilter>('notes')
  const [period, setPeriod] = useState<Period>('any')
  const [since, setSince] = useState<number | undefined>(undefined)

  const filter = useMemo<NoteFilter>(
    () => ({
      scope: folderId ? 'all' : scope,
      ...(folderId ? { folderId } : {}),
      kind,
      ...(since !== undefined ? { updatedSince: since } : {}),
    }),
    [scope, folderId, kind, since],
  )
  const filtered = scope !== 'all' || folderId || kind !== 'notes' || period !== 'any'
  const noNotes = counts?.all === 0

  return (
    <div className="mx-auto w-full max-w-4xl px-6 pt-12 pb-24">
      <div className="flex flex-col items-center gap-7 text-center">
        <AssistantAvatar size={96} follow />
        <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
          {t('home.greeting')}
        </h1>
        <div className="flex flex-wrap justify-center gap-2">
          <Button
            variant="brand"
            className="rounded-full"
            onClick={() =>
              createNote.mutate(
                { content: '' },
                { onSuccess: (n) => navigate({ kind: 'note', id: n.id }) },
              )
            }
          >
            <SquarePen />
            {t('sidebar.newNote')}
          </Button>
          <VoiceButton />
          <Button variant="outline" className="rounded-full" onClick={() => setChatOpen(true)}>
            <MessageCircle />
            {t('home.ask')}
          </Button>
        </div>
      </div>

      <div className="mt-12 flex flex-wrap items-center gap-1.5">
        {(['all', 'inbox'] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => {
              setScope(s)
              setFolderId('')
            }}
            className={cn(
              'h-8 rounded-full border px-3.5 text-[13px] font-medium transition-colors',
              scope === s && !folderId
                ? 'border-foreground/15 bg-card shadow-xs'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t(`home.filters.${s}`)}
            {s === 'inbox' && counts?.inbox ? (
              <span className="ml-1.5 text-xs font-normal text-muted-foreground tabular-nums">
                {counts.inbox}
              </span>
            ) : null}
          </button>
        ))}
        <FilterMenu
          label={t('home.filters.folder')}
          value={folderId}
          onChange={setFolderId}
          options={[
            { value: '', label: t('home.filters.allFolders') },
            ...folderTree(folders).map(({ folder: f, depth }) => ({
              value: f.id,
              label: f.name,
              depth,
            })),
          ]}
        />
        <FilterMenu
          label={t('home.filters.type')}
          value={kind}
          onChange={setKind}
          showCurrent
          options={[
            { value: 'notes', label: t('home.filters.notes') },
            { value: 'links', label: t('home.filters.links') },
            { value: 'skills', label: t('home.filters.skills') },
            { value: 'all', label: t('home.filters.allTypes') },
          ]}
        />
        <FilterMenu
          label={t('home.filters.period')}
          value={period}
          onChange={(p) => {
            setPeriod(p)
            setSince(periodStart(p))
          }}
          options={[
            { value: 'any', label: t('home.filters.anyTime') },
            { value: 'today', label: t('home.filters.today') },
            { value: 'week', label: t('home.filters.week') },
            { value: 'month', label: t('home.filters.month') },
          ]}
        />
        <ViewMenu className="ml-auto" />
        <Button
          variant="outline"
          size="icon-sm"
          className="rounded-full"
          aria-label={t('sidebar.search')}
          onClick={() => setSpotlightOpen(true)}
        >
          <Search />
        </Button>
      </div>

      <NoteGrid
        filter={filter}
        pinnedFirst
        empty={
          noNotes || !filtered ? (
            <EmptyState title={t('home.empty.title')} body={t('home.empty.body')} />
          ) : (
            <EmptyState body={t('home.emptyFiltered')} />
          )
        }
      />
    </div>
  )
}
