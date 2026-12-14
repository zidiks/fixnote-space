import { create } from 'zustand'

const storageKey = 'fixnote.pending-gifts'
const openKey = 'fixnote.open-gift'
const code = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export function giftCode(link: string) {
  const id = link.replace(/^(?:https:\/\/app\.fixnote\.space\/|fixnote:\/\/gift\/?)?#gift=/, '')
  return id !== link && code.test(id) ? id.toLowerCase() : null
}

function restore(): string[] | null {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (Array.isArray(ids)) return ids.filter((id) => typeof id === 'string' && code.test(id))
  } catch {}
  return null
}

function reopened(ids: string[]) {
  try {
    const id = localStorage.getItem(openKey)
    if (id && ids.includes(id)) return id
  } catch {}
  return null
}

const pending = restore() ?? []
export const useGift = create<{ pending: string[]; active: string | null; animate: boolean }>(
  () => ({ pending, active: reopened(pending), animate: false }),
)

export function dismissGift() {
  const { active } = useGift.getState()
  try {
    if (localStorage.getItem(openKey) === active) localStorage.removeItem(openKey)
  } catch {}
  useGift.setState({ active: null, animate: false })
}

function openGift(id: string) {
  // Re-read before writing so that following a second email in another tab keeps both.
  const current = restore() ?? useGift.getState().pending
  const ids = [id, ...current.filter((x) => x !== id)]
  useGift.setState({ active: id, pending: ids, animate: !current.includes(id) })
  try {
    localStorage.setItem(storageKey, JSON.stringify(ids))
    localStorage.setItem(openKey, id)
    return true
  } catch {
    return false
  }
}

export function receiveGift(link: string) {
  const id = giftCode(link)
  if (!id) return false
  openGift(id)
  return true
}

export function forgetGift(id: string) {
  const ids = (restore() ?? useGift.getState().pending).filter((x) => x !== id)
  try {
    localStorage.setItem(storageKey, JSON.stringify(ids))
    if (localStorage.getItem(openKey) === id) localStorage.removeItem(openKey)
  } catch {}
  useGift.setState({ pending: ids })
}

export function takeGift() {
  if (typeof location === 'undefined') return false
  const id = giftCode(location.hash)
  if (!id) return false
  // Keep the original fragment if storage is blocked. Reload must still recover the gift.
  if (openGift(id)) history.replaceState(history.state, '', location.pathname + location.search)
  return true
}

export function watchGifts() {
  const sync = (event: StorageEvent) => {
    if (event.key === storageKey) useGift.setState({ pending: restore() ?? [] })
  }
  window.addEventListener('hashchange', takeGift)
  window.addEventListener('storage', sync)
  return () => {
    window.removeEventListener('hashchange', takeGift)
    window.removeEventListener('storage', sync)
  }
}
