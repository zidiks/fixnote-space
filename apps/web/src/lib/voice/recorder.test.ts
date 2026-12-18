import { afterEach, describe, expect, it, vi } from 'vitest'
import { useUi } from '../../app/store'
import { listMicrophones, type MicrophoneError, openMicrophone } from './recorder'

function fakeStream(id: string): MediaStream {
  return { id, getTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream
}

describe('openMicrophone', () => {
  const originalMedia = navigator.mediaDevices

  afterEach(() => {
    useUi.setState({ microphoneId: null })
    Object.defineProperty(navigator, 'mediaDevices', {
      value: originalMedia,
      configurable: true,
    })
  })

  it('retries with raw constraints when mono/AEC constraints fail with NotReadableError', async () => {
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('Could not start audio source', 'NotReadableError'))
      .mockResolvedValueOnce(fakeStream('ok-raw'))

    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia, enumerateDevices: vi.fn().mockResolvedValue([]) },
      configurable: true,
    })

    const stream = await openMicrophone(null)
    expect(stream.id).toBe('ok-raw')
    expect(getUserMedia).toHaveBeenNthCalledWith(1, {
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    })
    expect(getUserMedia).toHaveBeenNthCalledWith(2, {
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    })
  })

  it('falls back to another audioinput device when default mic fails to start', async () => {
    const getUserMedia = vi
      .fn()
      // default (full + raw + minimal) all fail
      .mockRejectedValueOnce(new DOMException('Could not start audio source', 'NotReadableError'))
      .mockRejectedValueOnce(new DOMException('Could not start audio source', 'NotReadableError'))
      .mockRejectedValueOnce(new DOMException('Could not start audio source', 'NotReadableError'))
      // webcam mic succeeds
      .mockResolvedValueOnce(fakeStream('webcam-mic'))

    const enumerateDevices = vi.fn().mockResolvedValue([
      { kind: 'audioinput', deviceId: 'default', label: 'Default' },
      { kind: 'audioinput', deviceId: 'cam-1', label: 'USB Webcam Mic' },
    ])

    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia, enumerateDevices },
      configurable: true,
    })

    const stream = await openMicrophone(null)
    expect(stream.id).toBe('webcam-mic')
    expect(await listMicrophones()).toEqual([{ deviceId: 'cam-1', label: 'USB Webcam Mic' }])
  })

  it('throws MicrophoneError with reason "busy" when no input can start', async () => {
    const getUserMedia = vi
      .fn()
      .mockRejectedValue(new DOMException('Could not start audio source', 'NotReadableError'))

    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia, enumerateDevices: vi.fn().mockResolvedValue([]) },
      configurable: true,
    })

    await expect(openMicrophone(null)).rejects.toMatchObject({
      name: 'MicrophoneError',
      reason: 'busy',
    } satisfies Partial<MicrophoneError>)
  })

  it('requests raw unprocessed audio first in call mode without ever enabling AEC/NS/AGC', async () => {
    const getUserMedia = vi.fn().mockResolvedValueOnce(fakeStream('call-raw'))

    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia, enumerateDevices: vi.fn().mockResolvedValue([]) },
      configurable: true,
    })

    const stream = await openMicrophone(null, { raw: true })
    expect(stream.id).toBe('call-raw')
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(getUserMedia).toHaveBeenNthCalledWith(1, {
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    })
  })
})
