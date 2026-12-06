import { useTranslation } from '@fixnote/i18n'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@fixnote/ui'
import { X } from 'lucide-react'
import { PeopleSection } from './PeopleSection'

/** Who a folder is shared with (all of its notes, subfolders included). */
export function FolderShareDialog({
  folder,
  onOpenChange,
}: {
  folder: { id: string; name: string } | null
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const title = t('people.folderTitle', { name: folder?.name ?? '' })
  return (
    <Dialog open={folder !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg space-y-4 overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-2">
          <DialogTitle className="min-w-0 flex-1 truncate font-semibold">{title}</DialogTitle>
          <Button
            variant="ghost"
            size="icon-xs"
            className="-mt-1 -mr-1 shrink-0"
            onClick={() => onOpenChange(false)}
            aria-label={t('window.close')}
          >
            <X />
          </Button>
        </div>
        <DialogDescription className="sr-only">{title}</DialogDescription>
        {folder ? (
          <PeopleSection
            target={{ kind: 'folder', folderId: folder.id }}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
