import type { NoteKindFilter } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { chipVariants, cn } from '@fixnote/ui'
import { useUi } from '../app/store'
import { useFolderKinds } from '../lib/queries'

/**
 * Folder type filter chips (`Notes · Links · Skills`), rendered in both 2-column
 * `NoteColumn` and Assistant `ListView` only when the folder also contains links or skills.
 * Defaults to `Notes` so the user is not overloaded by mixed item types.
 */
export function FolderKindChips({
  folderId,
  active = 'notes',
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
  const current: Exclude<NoteKindFilter, 'all'> = active === 'all' ? 'notes' : active
  const hasSecondary = kinds.links > 0 || kinds.skills > 0
  if (!hasSecondary && current === 'notes') return null

  const items: { id: Exclude<NoteKindFilter, 'all'>; label: string; count: number }[] = [
    { id: 'notes', label: t('folderFilter.notes'), count: kinds.notes },
    ...(kinds.links > 0 || current === 'links'
      ? [{ id: 'links' as const, label: t('folderFilter.links'), count: kinds.links }]
      : []),
    ...(kinds.skills > 0 || current === 'skills'
      ? [{ id: 'skills' as const, label: t('folderFilter.skills'), count: kinds.skills }]
      : []),
  ]

  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {items.map((it) => {
        const on = current === it.id
        return (
          <button
            key={it.id}
            type="button"
            aria-pressed={on}
            onClick={() =>
              navigate(
                it.id === 'notes'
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
            <span className="ml-1.5 text-xs font-normal text-muted-foreground tabular-nums">
              {it.count}
            </span>
          </button>
        )
      })}
    </div>
  )
}
