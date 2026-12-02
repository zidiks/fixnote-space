import { useTranslation } from '@fixnote/i18n'
import { Button, Input, Popover, PopoverContent, PopoverTrigger } from '@fixnote/ui'
import { Check, Pencil, Sparkles } from 'lucide-react'
import { useId, useState } from 'react'

/**
 * Inline popover for editing a Tidy-proposed note title before accepting (Screen 04).
 * Shows the AI's original suggestion underneath so it can be restored in one click.
 */
export function TitleEditorPopover({
  title,
  suggestedTitle,
  onSave,
  disabled,
}: {
  title: string
  suggestedTitle?: string | undefined
  onSave: (nextTitle: string) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const inputId = useId()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(title)
  const original = suggestedTitle ?? title

  const submit = () => {
    const clean = draft.replace(/\s+/g, ' ').trim()
    if (!clean) return
    onSave(clean)
    setOpen(false)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setDraft(title)
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={t('tidy.editTitleAria')}
          title={t('tidy.editTitleAria')}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50"
        >
          <Pencil className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[334px] p-3.5"
        onClick={(e) => e.stopPropagation()}
      >
        <form
          className="space-y-2.5"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <label htmlFor={inputId} className="block text-xs font-medium text-muted-foreground">
            {t('tidy.editTitleLabel')}
          </label>
          <Input
            id={inputId}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="h-9 border-brand/60 focus-visible:ring-brand/40"
          />
          <button
            type="button"
            onClick={() => setDraft(original)}
            className="flex max-w-full items-center gap-1.5 text-left text-xs text-foreground transition-opacity hover:opacity-80"
          >
            <Sparkles className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium">{original}</span>
          </button>
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!draft.trim()}>
              <Check />
              {t('tidy.saveTitle')}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}
