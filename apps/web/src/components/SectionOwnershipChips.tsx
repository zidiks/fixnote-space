import type { OwnershipFilter } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { chipVariants, cn } from '@fixnote/ui'
import { useUi } from '../app/store'
import { useSectionOwnership } from '../lib/queries'

/**
 * Ownership filter chips (`Personal · Shared`) for the Links and Skills sections.
 * Defaults to `Personal` and stays hidden completely when the user has no shared items
 * in that section, so personal-only users are never overloaded.
 */
export function SectionOwnershipChips({
  section,
  folderId,
  active = 'personal',
  variant = 'column',
  className,
}: {
  section: 'links' | 'skills'
  folderId?: string
  active?: OwnershipFilter
  variant?: 'column' | 'overview'
  className?: string
}) {
  const { t } = useTranslation()
  const navigate = useUi((s) => s.navigate)
  const { data: counts } = useSectionOwnership(section, folderId)

  if (!counts) return null
  if (counts.shared === 0 && active === 'personal') return null

  const items: { id: OwnershipFilter; label: string; count: number }[] = [
    { id: 'personal', label: t('folderFilter.personal'), count: counts.personal },
    { id: 'shared', label: t('folderFilter.shared'), count: counts.shared },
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
            onClick={() => {
              const next =
                section === 'links'
                  ? {
                      kind: 'links' as const,
                      ...(folderId ? { folder: folderId } : {}),
                      ...(it.id === 'shared' ? { ownership: 'shared' as const } : {}),
                    }
                  : {
                      kind: 'skills' as const,
                      ...(it.id === 'shared' ? { ownership: 'shared' as const } : {}),
                    }
              navigate(next, { replace: true })
            }}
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
