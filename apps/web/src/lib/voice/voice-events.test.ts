import { beforeEach, describe, expect, it, vi } from 'vitest'
import { track } from '../analytics'
import { cancelVoice, setVoiceDeps, stopVoice, toggleVoice } from './voice'

const start = vi.hoisted(() => vi.fn())
vi.mock('./recorder', () => ({
  MAX_RECORDING_MS: 60_000,
  MicrophoneError: class extends Error {},
  Recorder: class {
    start = start
    stop = async () => new Blob(['private audio'])
    cancel() {}
  },
}))
vi.mock('./call', () => ({ useCall: { getState: () => ({ status: 'idle' }) } }))
vi.mock('@fixnote/i18n', () => ({ i18n: { language: 'en', t: (key: string) => key } }))
vi.mock('../analytics', () => ({ track: vi.fn(), captureError: vi.fn() }))

describe('dictation events', () => {
  const createNote = vi.fn(async () => {})
  const transcribe = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
    transcribe.mockResolvedValue({ text: 'private transcript', durationMs: 2000, language: 'en' })
    setVoiceDeps({
      createNote,
      transcriber: async () => ({
        modelId: 'test',
        local: true,
        ready: async () => {},
        transcribe,
      }),
    })
  })

  it('counts completed delivery once and never attaches the recording or transcript', async () => {
    await toggleVoice('new-note')
    await stopVoice()
    await stopVoice()
    expect(createNote).toHaveBeenCalledWith('private transcript')
    expect(vi.mocked(track).mock.calls).toEqual([['voice_started'], ['voice_completed']])
  })

  it('avoids a second outcome if microphone permission fails after cancellation', async () => {
    start.mockRejectedValueOnce(new Error('private device name'))
    const pending = toggleVoice()
    cancelVoice()
    cancelVoice()
    await pending
    expect(vi.mocked(track).mock.calls).toEqual([['voice_started'], ['voice_cancelled']])
  })

  it('distinguishes empty transcripts and failed recording from delivered text', async () => {
    start.mockRejectedValueOnce(new Error('private device name'))
    await toggleVoice()
    transcribe.mockResolvedValueOnce({ text: ' ', durationMs: 0, language: 'en' })
    await toggleVoice()
    await stopVoice()
    expect(createNote).not.toHaveBeenCalled()
    expect(vi.mocked(track).mock.calls).toEqual([
      ['voice_started'],
      ['voice_failed'],
      ['voice_started'],
      ['voice_failed'],
    ])
  })
})
