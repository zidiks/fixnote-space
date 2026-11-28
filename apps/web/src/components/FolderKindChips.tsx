import type { NoteKindFilter } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { chipVariants, cn } from '@fixnote/ui'
import { useRef } from 'react'
import { useUi } from '../app/store'
import { useFolderKinds } from '../lib/queries'
import { SLIDING_INDICATOR, SlidingIndicator } from './SlidingIndicator'

/**
 * Folder type filter chips (`All · Notes · Links · Skills`), rendered in both 2-column
 * `NoteColumn` and Assistant `ListView` ONLY when the folder contains 2+ distinct kinds.
 */
export function FolderKindChips({
  folderId,
  active = 'all',
  className,
}: {
  folderId: string
  active?: NoteKindFilter
  className?: string
}) {
  const { t } = useTranslation()
  const navigate = useUi((s) => s.navigate)
  const { data: kinds } = useFolderKinds(folderId)
  const ref = useRef<HTMLDivElement>(null)

  if (!kinds) return null
  const present = [kinds.notes > 0, kinds.links > 0, kinds.skills > 0].filter(Boolean).length
  if (present < 2 && active === 'all') return null

  const items: { id: NoteKindFilter; label: string; count?: number }[] = [
    { id: 'all', label: t('folderFilter.all'), count: kinds.notes + kinds.links + kinds.skills },
    ...(kinds.notes > 0 || active === 'notes'
      ? [{ id: 'notes' as const, label: t('folderFilter.notes'), count: kinds.notes }]
      : []),
    ...(kinds.links > 0 || active === 'links'
      ? [{ id: 'links' as const, label: t('folderFilter.links'), count: kinds.links }]
      : []),
    ...(kinds.skills > 0 || active === 'skills'
      ? [{ id: 'skills' as const, label: t('folderFilter.skills'), count: kinds.skills }]
      : []),
  ]

  return (
    <div ref={ref} className={cn('relative flex gap-1 overflow-x-auto pb-0.5', className)}>
      <SlidingIndicator
        container={ref}
        activeKey={active}
        className="rounded-full border border-border"
      />
      {items.map((it) => {
        const on = active === it.id
        return (
          <button
            key={it.id}
            type="button"
            aria-pressed={on}
            data-active={on ? 'true' : undefined}
            onClick={() =>
              navigate(
                it.id === 'all'
                  ? { kind: 'folder', id: folderId }
                  : { kind: 'folder', id: folderId, kindFilter: it.id },
                { replace: true },
              )
            }
            className={cn(
              chipVariants({ selected: on }),
              'relative z-[1]',
              on && SLIDING_INDICATOR && 'border-transparent',
            )}
          >
            {it.label}
            {it.count !== undefined ? (
              <span className="ml-1.5 tabular-nums opacity-60">{it.count}</span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
