import { create } from 'zustand'
import { isRandomId } from '../../../../supabase/functions/_shared/app-metrics'
import { takeDesktopHandoff } from './analytics'

const storageKey = 'fixnote.pending-gifts'
const openKey = 'fixnote.open-gift'
const code = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

// A tagged gift uses a random, short-lived visit. Neither the ad click ID nor
// arbitrary campaign labels are sent to the server or persisted by the app.
const visits = new Map<string, string>()
const visitKey = (id: string) => `fixnote.x-gift.${id}`
const tracking = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'twclid'])
const creativeCode = (value?: string | null) => (value && /^ny27_[abc]$/.test(value) ? value : null)

function parseGift(link: string) {
  const match =
    /^(?:(https:\/\/app\.fixnote\.space\/|fixnote:\/\/gift\/?)(\?[^#]*)?)?#gift=([^?&#]+)(?:[?&](.+))?$/.exec(
      link,
    )
  if (!match?.[3] || !code.test(match[3])) return null
  const params = new URLSearchParams(match[2])
  const suffix = new URLSearchParams(match[4])
  for (const [k, v] of suffix) {
    if (!v || !tracking.has(k)) return null
    params.set(k, v)
  }
  // Only the native link can carry a handoff. Keep the gift usable if the
  // optional tag is malformed, and never turn a handoff into another X visit.
  const id = match[3].toLowerCase()
  const token = match[1]?.startsWith('fixnote://gift') ? params.get('fn_visit') : null
  const handoff = token !== id && params.size === 1 && isRandomId(token) ? token : null
  // Campaign and creative names can vary. Only the channel is aggregated.
  const paid =
    token === null &&
    params.get('utm_source')?.trim().toLowerCase() === 'x' &&
    params.get('utm_medium')?.trim().toLowerCase() === 'paid_social'
  return { id, paid, creative: creativeCode(params.get('utm_content')), handoff }
}

export function giftCode(link: string) {
  return parseGift(link)?.id ?? null
}

function attribution(id: string) {
  let visit = visits.get(id)
  try {
    visit ??= sessionStorage.getItem(visitKey(id)) ?? undefined
  } catch {}
  const [token, creative] = (visit ?? '').split(':')
  return token && code.test(token) ? { token, creative: creativeCode(creative) } : null
}

export function giftVisit(id: string) {
  return attribution(id)?.token ?? null
}

export function giftCreative(id: string) {
  return attribution(id)?.creative ?? null
}

function saveVisit(id: string, token: string | null, creative?: string | null) {
  const visit = token && creative ? `${token}:${creative}` : token
  if (visit) visits.set(id, visit)
  else visits.delete(id)
  try {
    if (visit) sessionStorage.setItem(visitKey(id), visit)
    else sessionStorage.removeItem(visitKey(id))
  } catch {}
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

function showGift(id: string, current: string[]) {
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

// Pending gifts are internal navigation. Only an incoming link can change attribution.
export function reopenGift(id: string) {
  const current = restore() ?? useGift.getState().pending
  if (!current.includes(id)) {
    // Another tab may already have accepted or removed it.
    useGift.setState({ pending: current })
    return false
  }
  showGift(id, current)
  return true
}

function openGift({ id, paid, creative }: NonNullable<ReturnType<typeof parseGift>>) {
  const previous = attribution(id)
  if (!paid) saveVisit(id, null)
  else if (!previous || (creative && creative !== previous.creative))
    saveVisit(id, globalThis.crypto?.randomUUID?.() ?? null, creative)
  // Re-read before writing so that following a second email in another tab keeps both.
  return showGift(id, restore() ?? useGift.getState().pending)
}

export function receiveGift(link: string) {
  const gift = parseGift(link)
  if (!gift) return false
  if (gift.handoff) takeDesktopHandoff(gift.handoff)
  openGift(gift)
  return true
}

export function forgetGift(id: string) {
  saveVisit(id, null)
  const ids = (restore() ?? useGift.getState().pending).filter((x) => x !== id)
  try {
    localStorage.setItem(storageKey, JSON.stringify(ids))
    if (localStorage.getItem(openKey) === id) localStorage.removeItem(openKey)
  } catch {}
  useGift.setState({ pending: ids })
}

// In-app browsers copy the current URL into Safari/Chrome. Keep only the public
// offer and its channel in the fragment, never a click ID or a session token.
function paidFragment(id: string) {
  const creative = giftCreative(id)
  return `#gift=${id}&utm_source=x&utm_medium=paid_social${creative ? '&utm_content=' + creative : ''}`
}

export function exposePublicGift(id: string) {
  if (location.hash || !giftVisit(id)) return
  const hash = paidFragment(id)
  history.replaceState(history.state, '', hash)
  return () => {
    // Another link may have arrived while the dialog was open.
    if (location.hash === hash)
      history.replaceState(history.state, '', location.pathname + location.search)
  }
}

export function takeGift() {
  if (typeof location === 'undefined') return false
  const gift = parseGift('https://app.fixnote.space/' + (location.search ?? '') + location.hash)
  if (!gift) return false
  // When storage is blocked, reload still needs a gift fragment.
  const stored = openGift(gift)
  const params = new URLSearchParams(location.search)
  for (const key of tracking) params.delete(key)
  params.delete('fn_visit')
  const search = params.size ? '?' + params.toString() : ''
  const hash = stored ? '' : gift.paid ? paidFragment(gift.id) : '#gift=' + gift.id
  if (hash !== location.hash || search !== (location.search ?? ''))
    history.replaceState(history.state, '', location.pathname + search + hash)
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
