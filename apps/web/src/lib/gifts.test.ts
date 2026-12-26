import { afterEach, describe, expect, it, vi } from 'vitest'
import { takeDesktopHandoff } from './analytics'
import {
  dismissGift,
  exposePublicGift,
  forgetGift,
  giftCode,
  giftCreative,
  giftVisit,
  receiveGift,
  reopenGift,
  takeGift,
  useGift,
} from './gifts'

vi.mock('./analytics', () => ({ takeDesktopHandoff: vi.fn() }))

const id = 'c22c61d9-b2d1-45f2-8235-61f35c9ba130'
const handoff = '06de991b-b80b-4bc8-95b3-d7a4d75ea67c'
function storage() {
  const kv = new Map<string, string>()
  return {
    getItem: (k: string) => kv.get(k) ?? null,
    setItem: (k: string, v: string) => kv.set(k, v),
    removeItem: (k: string) => kv.delete(k),
  }
}

describe('gift links', () => {
  afterEach(() => {
    useGift.setState({ active: null, pending: [], animate: false })
    forgetGift(id)
    vi.unstubAllGlobals()
    vi.clearAllMocks()
    vi.resetModules()
  })
  it('accepts web and native fragments and rejects foreign or malformed links', () => {
    for (const prefix of ['', 'https://app.fixnote.space/', 'fixnote://gift', 'fixnote://gift/']) {
      expect(giftCode(`${prefix}#gift=${id}`)).toBe(id)
    }
    for (const prefix of [
      'https://example.org/',
      'fixnote://billing',
      'https://app.fixnote.space.example.org/',
    ]) {
      expect(giftCode(`${prefix}#gift=${id}`)).toBeNull()
    }
    expect(giftCode('#gift=bad')).toBeNull()
    expect(giftCode(`#gift=${id}&extra`)).toBeNull()
  })
  it('only consumes the handoff on native delivery, without creating an X visit or storing the tag', () => {
    vi.stubGlobal('localStorage', storage())
    vi.stubGlobal('sessionStorage', storage())
    const link = `fixnote://gift?fn_visit=${handoff}#gift=${id}`
    expect(giftCode(link)).toBe(id)
    expect(takeDesktopHandoff).not.toHaveBeenCalled()
    expect(receiveGift(link)).toBe(true)
    expect(takeDesktopHandoff).toHaveBeenCalledWith(handoff)
    expect(giftVisit(id)).toBeNull()
    expect(giftCreative(id)).toBeNull()
    expect(localStorage.getItem('fixnote.open-gift')).toBe(id)
    expect(localStorage.getItem('fixnote.pending-gifts')).toBe(JSON.stringify([id]))
    expect(sessionStorage.getItem(`fixnote.x-gift.${id}`)).toBeNull()
    dismissGift()
    expect(reopenGift(id)).toBe(true)
    expect(takeDesktopHandoff).toHaveBeenCalledTimes(1)
  })

  it('ignores malformed or mixed handoffs without blocking the native gift', () => {
    for (const token of [
      '',
      'not-a-uuid',
      id,
      handoff.replace('-4bc8-', '-1bc8-'),
      handoff.replace('-95b3-', '-05b3-'),
      `${handoff}&fn_visit=${handoff}`,
      `${handoff}&utm_source=x&utm_medium=paid_social`,
    ]) {
      expect(receiveGift(`fixnote://gift/?fn_visit=${token}#gift=${id}`)).toBe(true)
      expect(useGift.getState().active).toBe(id)
      expect(giftVisit(id)).toBeNull()
    }
    expect(takeDesktopHandoff).not.toHaveBeenCalled()
  })

  it('strips an untrusted web handoff and never forwards it from a web URL or fragment', () => {
    const url = `https://app.fixnote.space/?fn_visit=${handoff}&lang=es#gift=${id}`
    const replaceState = vi.fn()
    vi.stubGlobal('localStorage', storage())
    vi.stubGlobal('location', new URL(url))
    vi.stubGlobal('history', { state: null, replaceState })
    expect(takeGift()).toBe(true)
    expect(replaceState).toHaveBeenCalledWith(null, '', '/?lang=es')
    expect(receiveGift(url)).toBe(true)
    expect(receiveGift(`#gift=${id}&fn_visit=${handoff}`)).toBe(false)
    expect(receiveGift(`fixnote://other?fn_visit=${handoff}#gift=${id}`)).toBe(false)
    expect(receiveGift(`fixnote://gift?fn_visit=${handoff}#gift=bad`)).toBe(false)
    expect(takeDesktopHandoff).not.toHaveBeenCalled()
  })

  it('keeps one X visit through reload, strips tracking and clears it on a plain link', async () => {
    vi.stubGlobal('localStorage', storage())
    vi.stubGlobal('sessionStorage', storage())
    const query =
      '?utm_source=x&utm_medium=paid_social&utm_campaign=ny27_gift&twclid=private&lang=es'
    const replaceState = vi.fn()
    vi.stubGlobal('location', { hash: '#gift=' + id, pathname: '/', search: query })
    vi.stubGlobal('history', { state: null, replaceState })
    expect(takeGift()).toBe(true)
    const visit = giftVisit(id)
    expect(visit).toMatch(/^[a-f0-9-]{36}$/)
    expect(replaceState).toHaveBeenCalledWith(null, '', '/?lang=es')
    expect(takeGift()).toBe(true)
    expect(giftVisit(id)).toBe(visit)
    vi.resetModules()
    const { giftVisit: reloaded } = await import('./gifts')
    expect(reloaded(id)).toBe(visit)
    receiveGift('#gift=' + id)
    expect(giftVisit(id)).toBeNull()
    takeGift()
    expect(giftVisit(id)).not.toBe(visit)
    forgetGift(id)
    expect(giftVisit(id)).toBeNull()
  })

  it('keeps X attribution when reopening Pending gifts, even after reloading Settings', async () => {
    vi.stubGlobal('localStorage', storage())
    vi.stubGlobal('sessionStorage', storage())
    expect(reopenGift(id)).toBe(false)
    receiveGift(
      `https://app.fixnote.space/?utm_source=x&utm_medium=paid_social&utm_campaign=ny27_gift#gift=${id}`,
    )
    const visit = giftVisit(id)
    expect(visit).toBeTruthy()
    dismissGift()
    expect(reopenGift(id)).toBe(true)
    expect(useGift.getState()).toMatchObject({ active: id, pending: [id], animate: false })
    expect(giftVisit(id)).toBe(visit)
    dismissGift()
    vi.resetModules()
    const reloaded = await import('./gifts')
    expect(reloaded.reopenGift(id)).toBe(true)
    expect(reloaded.giftVisit(id)).toBe(visit)
    reloaded.dismissGift()
    reloaded.receiveGift('#gift=' + id)
    expect(reloaded.giftVisit(id)).toBeNull()
    reloaded.forgetGift(id)
    expect(reloaded.reopenGift(id)).toBe(false)
  })

  it('attributes the paid X channel regardless of campaign and creative names', () => {
    for (const extra of ['', '&utm_campaign=ny27_test_b&utm_content=clip2']) {
      receiveGift(
        `https://app.fixnote.space/?utm_source=X&utm_medium=Paid_Social${extra}#gift=${id}`,
      )
      expect(giftVisit(id)).toBeTruthy()
      forgetGift(id)
    }
    for (const query of [
      'utm_source=x',
      'utm_medium=paid_social',
      'utm_source=other&utm_medium=paid_social',
      'twclid=abc',
    ]) {
      receiveGift(`https://app.fixnote.space/?${query}#gift=${id}`)
      expect(giftVisit(id)).toBeNull()
    }
  })

  it('only carries approved creative labels and keeps them through pending gifts', () => {
    const ad = (variant: string) =>
      receiveGift(
        `https://app.fixnote.space/?utm_source=x&utm_medium=paid_social&utm_content=${variant}#gift=${id}`,
      )
    ad('unknown')
    expect(giftCreative(id)).toBeNull()
    ad('ny27_a')
    const visit = giftVisit(id)
    dismissGift()
    reopenGift(id)
    expect(giftCreative(id)).toBe('ny27_a')
    ad('ny27_a')
    expect(giftVisit(id)).toBe(visit)
    ad('ny27_b')
    expect(giftVisit(id)).not.toBe(visit)
    expect(giftCreative(id)).toBe('ny27_b')
    receiveGift('#gift=' + id)
    expect(giftCreative(id)).toBeNull()
  })

  it('accepts a trailing X click ID but rejects unrelated fragments and foreign URLs', () => {
    for (const sep of ['?', '&']) expect(giftCode('#gift=' + id + sep + 'twclid=abc')).toBe(id)
    expect(giftCode('#gift=' + id + '&twclid=abc&extra=true')).toBeNull()
    expect(giftCode('#gift=' + id + '&x_visit=' + id)).toBeNull()
    expect(giftCode('https://other.invalid/?utm_source=x#gift=' + id)).toBeNull()
    receiveGift('https://app.fixnote.space/?utm_source=x&utm_medium=social#gift=' + id)
    expect(giftVisit(id)).toBeNull()
  })

  it('lets a second browser open a public offer without carrying click or visit IDs', async () => {
    const url = new URL(
      `https://app.fixnote.space/?lang=es&utm_source=x&utm_medium=paid_social&twclid=private#gift=${id}`,
    )
    vi.stubGlobal('location', url)
    vi.stubGlobal('history', {
      state: null,
      replaceState: (_state: unknown, _title: string, next: string) => {
        location.href = new URL(next, location.href).href
      },
    })
    vi.stubGlobal('localStorage', storage())
    vi.stubGlobal('sessionStorage', storage())
    expect(takeGift()).toBe(true)
    const visit = giftVisit(id)
    const hide = exposePublicGift(id)
    expect(url.href).toBe(
      `https://app.fixnote.space/?lang=es#gift=${id}&utm_source=x&utm_medium=paid_social`,
    )
    const otherUrl = new URL(url)
    hide?.()
    expect(url.href).toBe('https://app.fixnote.space/?lang=es')
    const close = exposePublicGift(id)
    url.hash = '#other'
    close?.()
    expect(url.hash).toBe('#other')

    vi.stubGlobal('location', otherUrl)
    vi.stubGlobal('localStorage', storage())
    vi.stubGlobal('sessionStorage', storage())
    vi.resetModules()
    const other = await import('./gifts')
    expect(other.takeGift()).toBe(true)
    expect(other.useGift.getState().active).toBe(id)
    expect(other.giftVisit(id)).toBeTruthy()
    expect(other.giftVisit(id)).not.toBe(visit)
  })

  it('keeps multiple gifts and only removes the specified one', () => {
    const next = `${id.slice(0, -1)}1`
    receiveGift(`#gift=${id}`)
    receiveGift(`#gift=${next}`)
    receiveGift(`#gift=${id}`)
    expect(useGift.getState().pending).toEqual([id, next])
    dismissGift()
    expect(useGift.getState().active).toBeNull()
    forgetGift(id)
    expect(useGift.getState().pending).toEqual([next])
    forgetGift(next)
  })

  it('resumes an interrupted sign-in without another intro and remembers a closed gift', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    })
    const replaceState = vi.fn()
    vi.stubGlobal('location', { hash: `#gift=${id}`, pathname: '/', search: '?lang=es' })
    vi.stubGlobal('history', { state: { page: 1 }, replaceState })
    takeGift()
    expect(replaceState).toHaveBeenCalledWith({ page: 1 }, '', '/?lang=es')
    expect(useGift.getState().animate).toBe(true)
    vi.resetModules()
    const reloaded = await import('./gifts')
    expect(reloaded.useGift.getState()).toMatchObject({ active: id, animate: false })
    const next = `${id.slice(0, -1)}1`
    receiveGift(`#gift=${next}`)
    reloaded.dismissGift()
    expect(store.get('fixnote.open-gift')).toBe(next)
    dismissGift()
    vi.resetModules()
    const closed = await import('./gifts')
    expect(closed.useGift.getState()).toMatchObject({ active: null, pending: [next, id] })
    closed.reopenGift(id)
    expect(closed.useGift.getState().animate).toBe(false)
    closed.forgetGift(id)
    expect(store.has('fixnote.open-gift')).toBe(false)
    expect(JSON.parse(store.get('fixnote.pending-gifts') ?? '[]')).toEqual([next])
  })

  it('keeps the original fragment if the browser blocks storage', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('Storage disabled')
      },
    })
    const replaceState = vi.fn()
    vi.stubGlobal('location', { hash: `#gift=${id}` })
    vi.stubGlobal('history', { replaceState })
    takeGift()
    expect(useGift.getState()).toMatchObject({ active: id, pending: [id] })
    expect(replaceState).not.toHaveBeenCalled()
  })

  it('resyncs pending gifts if another tab removed the clicked gift', () => {
    vi.stubGlobal('localStorage', storage())
    receiveGift(`#gift=${id}`)
    dismissGift()
    localStorage.setItem('fixnote.pending-gifts', JSON.stringify([handoff]))
    expect(reopenGift(id)).toBe(false)
    expect(useGift.getState()).toMatchObject({ active: null, pending: [handoff] })
    expect(reopenGift(handoff)).toBe(true)
    expect(useGift.getState().active).toBe(handoff)
  })
})
