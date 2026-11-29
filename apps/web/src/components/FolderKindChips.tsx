import type { NoteKindFilter } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { chipVariants, cn } from '@fixnote/ui'
import { useUi } from '../app/store'
import { useFolderKinds } from '../lib/queries'

/**
 * Folder type filter chips (`All · Notes · Links · Skills`), rendered in both 2-column
 * `NoteColumn` and Assistant `ListView` ONLY when the folder contains 2+ distinct kinds.
 * Matches the Home `All / No folder` chip styling.
 */
export function FolderKindChips({
  folderId,
  active = 'all',
  variant = 'column',
  className,
}: {
  folderId: string
  active?: NoteKindFilter
  /** `column`: matches NoteColumn Home chips; `overview`: matches Home Overview pill tabs. */
  variant?: 'column' | 'overview'
  className?: string
}) {
  const { t } = useTranslation()
  const navigate = useUi((s) => s.navigate)
  const { data: kinds } = useFolderKinds(folderId)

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
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {items.map((it) => {
        const on = active === it.id
        return (
          <button
            key={it.id}
            type="button"
            aria-pressed={on}
            onClick={() =>
              navigate(
                it.id === 'all'
                  ? { kind: 'folder', id: folderId }
                  : { kind: 'folder', id: folderId, kindFilter: it.id },
                { replace: true },
              )
            }
            className={
              variant === 'overview'
                ? cn(
                    'h-8 rounded-full border px-3.5 text-[13px] font-medium transition-colors',
                    on
                      ? 'border-foreground/15 bg-card shadow-xs'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )
                : chipVariants({ selected: on })
            }
          >
            {it.label}
            {it.count !== undefined ? (
              <span className="ml-1.5 text-xs font-normal text-muted-foreground tabular-nums">
                {it.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
