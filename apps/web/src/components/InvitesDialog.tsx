import type { SharedInvite } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Spinner } from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Folder as FolderIcon, Users, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useUi } from '../app/store'
import { requestSync, sharedContext, useAccount } from '../lib/account/account'
import { errorMessage } from '../lib/errors'

const INVITES_DIALOG_KEY = 'shared-invites-dialog'

/**
 * Focused invitations modal opened when landing from an invite email (`/?invites=1` or
 * `fixnote://invites`). Lets the user accept or decline pending note/folder invitations directly.
 */
export function InvitesDialog() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const open = useUi((s) => s.invitesDialogOpen)
  const settingsOpen = useUi((s) => s.settings !== null)
  const setOpen = useUi((s) => s.setInvitesDialogOpen)
  const openSettings = useUi((s) => s.openSettings)
  const phase = useAccount((s) => s.phase)
  const [busy, setBusy] = useState<string | null>(null)
  const ctx = sharedContext()

  const visible = open && !settingsOpen

  const invites = useQuery({
    queryKey: [INVITES_DIALOG_KEY, phase],
    queryFn: () => (ctx ? ctx.shared.invites() : []),
    enabled: visible && phase === 'ready' && Boolean(ctx),
    refetchOnMount: 'always',
  })

  useEffect(() => {
    if (visible && phase === 'ready') requestSync()
  }, [visible, phase])

  const answer = async (invite: SharedInvite, accept: boolean) => {
    if (!ctx) return
    const { sharedId } = invite
    setBusy(`${sharedId}:${accept ? 'accept' : 'decline'}`)
    try {
      const folder = invite.kind === 'folder'
      if (accept) {
        const id = folder
          ? await ctx.shared.acceptFolder(sharedId)
          : await ctx.shared.accept(sharedId)
        setOpen(false)
        useUi.getState().navigate(folder ? { kind: 'folder', id } : { kind: 'note', id })
      } else if (folder) {
        await ctx.shared.declineFolder(sharedId)
      } else {
        await ctx.shared.decline(sharedId)
      }
      useAccount.setState((s) => ({ invites: s.invites.filter((id) => id !== sharedId) }))
      await qc.invalidateQueries()
      if (!accept) toast(t('notifications.declined'))
    } catch (err) {
      toast.error(t('people.failed', { error: errorMessage(err) }))
    } finally {
      setBusy(null)
    }
  }

  const list = invites.data ?? []

  return (
    <Dialog open={visible} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90vh] max-w-md space-y-4 overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-2">
          <DialogTitle className="font-semibold">{t('notifications.invitesTitle')}</DialogTitle>
          <Button
            variant="ghost"
            size="icon-xs"
            className="-mt-1 -mr-1 shrink-0"
            onClick={() => setOpen(false)}
            aria-label={t('window.close')}
          >
            <X />
          </Button>
        </div>
        <DialogDescription className="sr-only">{t('notifications.invitesTitle')}</DialogDescription>

        {phase === 'loading' ? (
          <p className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
            <Spinner />
            {t('common.loading')}
          </p>
        ) : phase !== 'ready' ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t('notifications.invitesSignIn')}</p>
            <Button onClick={() => openSettings('account')}>{t('share.signInButton')}</Button>
          </div>
        ) : invites.isPending ? (
          <p className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
            <Spinner />
            {t('common.loading')}
          </p>
        ) : list.length ? (
          <ul className="divide-y rounded-lg border">
            {list.map((inv) => (
              <li key={inv.sharedId} className="flex gap-3 p-3">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand">
                  {inv.kind === 'folder' ? (
                    <FolderIcon className="size-4" />
                  ) : (
                    <Users className="size-4" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-snug">
                    {t(
                      inv.kind === 'folder'
                        ? inv.role === 'view'
                          ? 'notifications.folderView'
                          : 'notifications.folderEdit'
                        : inv.role === 'view'
                          ? 'notifications.inviteView'
                          : 'notifications.inviteEdit',
                      { from: inv.from },
                    )}
                  </p>
                  {inv.title ? (
                    <p className="mt-0.5 truncate text-sm font-medium">{inv.title}</p>
                  ) : null}
                  <div className="mt-2.5 flex gap-1.5">
                    <Button
                      size="sm"
                      disabled={busy !== null}
                      loading={busy === `${inv.sharedId}:accept`}
                      onClick={() => void answer(inv, true)}
                    >
                      {t('notifications.accept')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy !== null}
                      loading={busy === `${inv.sharedId}:decline`}
                      onClick={() => void answer(inv, false)}
                    >
                      {t('notifications.decline')}
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-2 text-sm text-muted-foreground">{t('notifications.invitesEmpty')}</p>
        )}
      </DialogContent>
    </Dialog>
  )
}
