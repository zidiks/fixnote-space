import { create } from 'zustand'

const storageKey = 'fixnote.pending-gifts'
const code = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export function giftCode(link: string) {
  const id = link.replace(/^(?:https:\/\/app\.fixnote\.space\/|fixnote:\/\/gift\/?)?#gift=/, '')
  return id !== link && code.test(id) ? id.toLowerCase() : null
}

function restore(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (Array.isArray(ids)) return ids.filter((id) => typeof id === 'string' && code.test(id))
  } catch {}
  return []
}

function save(ids: string[]) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(ids))
  } catch {}
  return ids
}

// Interrupted sign-in reopens on launch. Explicitly closed letters stay in Account.
const openKey = 'fixnote.open-gift'
function remember(id: string | null) {
  try {
    if (id) localStorage.setItem(openKey, id)
    else localStorage.removeItem(openKey)
  } catch {}
}
function reopened(ids: string[]) {
  try {
    return ids.find((id) => id === localStorage.getItem(openKey)) ?? null
  } catch {
    return null
  }
}
export function dismissGift() {
  remember(null)
  useGift.setState({ active: null, signingIn: false })
}

const pending = restore()
export const useGift = create<{ pending: string[]; active: string | null; signingIn: boolean }>(
  () => ({
    pending,
    active: reopened(pending),
    signingIn: false,
  }),
)

export function receiveGift(link: string) {
  const id = giftCode(link)
  if (!id) return false
  remember(id)
  useGift.setState((s) => ({
    active: id,
    signingIn: false,
    pending: save([id, ...s.pending.filter((x) => x !== id)]),
  }))
  return true
}

export function forgetGift(id: string) {
  useGift.setState((s) => ({ pending: save(s.pending.filter((x) => x !== id)) }))
}

export function takeGift() {
  if (typeof location === 'undefined') return
  if (receiveGift(location.hash))
    history.replaceState(history.state, '', location.pathname + location.search)
}
