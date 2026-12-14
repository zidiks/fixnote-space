import { afterEach, describe, expect, it, vi } from 'vitest'
import { dismissGift, forgetGift, giftCode, receiveGift, takeGift, useGift } from './gifts'

const id = 'c22c61d9-b2d1-45f2-8235-61f35c9ba130'
describe('gift links', () => {
  afterEach(() => {
    useGift.setState({ active: null, pending: [], animate: false })
    vi.unstubAllGlobals()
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
    closed.receiveGift(`#gift=${id}`)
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
})
