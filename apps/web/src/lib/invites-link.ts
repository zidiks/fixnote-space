/**
 * Links from invite emails (`https://app.fixnote.space/?invites=1` or `fixnote://invites`):
 * open the app directly into the invitations modal where the person can accept or decline.
 */

export function isInvitesLink(link: string): boolean {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return false
  }
  if (url.protocol !== 'fixnote:') return false
  const target = url.host || url.pathname.replace(/^\/+/, '').split('/')[0]
  return target === 'invites'
}

/** Reads and removes `?invites=...` from the current URL; returns true when present. */
export function takeInvitesParam(): boolean {
  const url = new URL(location.href)
  if (!url.searchParams.has('invites')) return false
  url.searchParams.delete('invites')
  history.replaceState(history.state, '', url)
  return true
}
