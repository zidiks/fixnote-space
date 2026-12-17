import { describe, expect, it } from 'vitest'
import { createLargeSafeResponse } from './large-response'

describe('createLargeSafeResponse', () => {
  it('streams BufferSource bodies over the threshold and preserves instanceof Response', async () => {
    const SafeResponse = createLargeSafeResponse(Response, 16)
    const payload = new Uint8Array(64)
    for (let i = 0; i < payload.length; i++) payload[i] = i

    const large = new SafeResponse(payload, { headers: { 'content-length': '64' } })
    expect(large instanceof Response).toBe(true)
    expect(large instanceof SafeResponse).toBe(true)
    // Native fetch() responses must still pass `response instanceof SafeResponse`.
    const native = new Response('ok')
    expect(native instanceof SafeResponse).toBe(true)

    const roundTrip = new Uint8Array(await large.arrayBuffer())
    expect(Array.from(roundTrip)).toEqual(Array.from(payload))
    expect(large.headers.get('content-length')).toBe('64')
  })

  it('respects byteOffset and byteLength on subarray views', async () => {
    const SafeResponse = createLargeSafeResponse(Response, 8)
    const backing = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
    const view = backing.subarray(4, 14)

    const res = new SafeResponse(view)
    expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual([
      4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
    ])
  })

  it('passes small bodies through untouched and is idempotent', async () => {
    const once = createLargeSafeResponse(Response, 1024)
    const twice = createLargeSafeResponse(once, 1024)
    expect(twice).toBe(once)

    const small = new once(new Uint8Array([1, 2, 3]))
    expect(Array.from(new Uint8Array(await small.arrayBuffer()))).toEqual([1, 2, 3])
  })
})
