import { ChatError } from '@fixnote/ai'
import { afterEach, describe, expect, it, vi } from 'vitest'

const unloadMock = vi.fn()
const removeMock = vi.fn(async () => undefined)
let runtimeState = { modelId: null as string | null, busy: false }

vi.mock('../account/account', () => ({
  chatTransport: async () => ({ url: 'https://x/llm', headers: {} }),
  onLocalOnlyChanged: () => undefined,
  requestSync: () => undefined,
  setLocalOnlyCheck: () => undefined,
}))
vi.mock('../platform', () => ({
  platform: {
    kind: 'desktop',
    secrets: { get: async () => 'key' },
    models: {
      has: async () => true,
      inspect: async (ids: readonly string[]) =>
        Object.fromEntries(ids.map((id) => [id, { installed: true, bytes: 100 }])),
      size: async () => 100,
      remove: removeMock,
    },
    localLlm: () => ({
      unload: unloadMock,
      runtime: () => runtimeState,
      onRuntime: () => () => undefined,
      load: async () => undefined,
      benchmark: async () => 10,
      hardware: async () => ({
        gpu: false,
        appleSilicon: false,
        discreteGpu: false,
        memoryGb: null,
        cores: 4,
      }),
      fetch,
    }),
  },
}))

const { llm, offlineText, removeDeviceModel, stopDeviceModel, useLlm } = await import('./llm')

const online = (on: boolean) => vi.stubGlobal('navigator', { onLine: on })
const provider = (kind: 'fixnote' | 'ollama', baseUrl = '') =>
  useLlm.setState({
    settings: { ...useLlm.getState().settings, kind, baseUrl, model: 'm' },
    localOnly: false,
  })

afterEach(() => vi.unstubAllGlobals())

describe('AI without the internet', () => {
  it('says the device is offline instead of trying Fixnote AI', async () => {
    online(false)
    provider('fixnote')
    expect(await llm()).toEqual({ ok: false, reason: 'offline' })
  })

  it('still reaches a model on this computer', async () => {
    online(false)
    provider('ollama', 'http://localhost:11434')
    expect((await llm()).ok).toBe(true)
  })

  it('does not treat a model elsewhere on the network as local', async () => {
    online(false)
    provider('ollama', 'http://192.168.1.20:11434')
    expect(await llm()).toEqual({ ok: false, reason: 'offline' })
  })

  it('names a lost connection, and only that', () => {
    online(true)
    provider('fixnote')
    expect(offlineText(new TypeError('Failed to fetch'))).not.toBeNull()
    expect(offlineText(new ChatError(500, 'boom'))).toBeNull()
    expect(offlineText(new Error('Model said no'))).toBeNull()
  })
})

describe('on-device model force-stop and removal', () => {
  afterEach(() => {
    unloadMock.mockClear()
    removeMock.mockClear()
    runtimeState = { modelId: null, busy: false }
  })

  it('force-stops and deactivates an active local model', async () => {
    runtimeState = { modelId: 'onnx-community/Qwen3-0.6B-ONNX', busy: true }
    useLlm.setState({
      settings: { kind: 'device', preset: 'openai', baseUrl: '', model: '', deviceModel: 'small' },
      deviceModels: ['small'],
      deviceRuntime: runtimeState,
      localOnly: false,
    })

    await stopDeviceModel('small')

    expect(unloadMock).toHaveBeenCalledTimes(1)
    expect(useLlm.getState().settings.kind).toBe('fixnote')
    expect(useLlm.getState().settings.deviceModel).toBeUndefined()
    expect(useLlm.getState().deviceRuntime).toEqual({ modelId: null, busy: false })
  })

  it('removes an active local model even while running and clears speed metadata', async () => {
    runtimeState = { modelId: 'onnx-community/gemma-3-1b-it-ONNX-GQA', busy: true }
    useLlm.setState({
      settings: { kind: 'device', preset: 'openai', baseUrl: '', model: '' },
      deviceModels: ['standard'],
      deviceSpeed: { standard: 42 },
      deviceRuntime: runtimeState,
      localOnly: true,
    })

    await removeDeviceModel('standard')

    expect(unloadMock).toHaveBeenCalledTimes(1)
    expect(removeMock).toHaveBeenCalledWith('onnx-community/gemma-3-1b-it-ONNX-GQA')
    expect(useLlm.getState().deviceModels).toEqual([])
    expect(useLlm.getState().deviceSpeed).toEqual({})
    // In local-only mode, removing the last device model falls back to Ollama, never Fixnote cloud.
    expect(useLlm.getState().settings.kind).toBe('ollama')
    expect(useLlm.getState().deviceRemoving).toBeNull()
  })
})
