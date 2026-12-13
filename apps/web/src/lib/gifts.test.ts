import { describe, expect, it } from 'vitest'
import { dismissGift, forgetGift, giftCode, receiveGift, useGift } from './gifts'

const id = 'c22c61d9-b2d1-45f2-8235-61f35c9ba130'
describe('gift links', () => {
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
})
