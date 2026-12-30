export type SpeechRequest =
  | { id: number; op: 'init'; model: string; forceWasm?: boolean }
  | { id: number; op: 'evict'; model?: string }
  | { id: number; op: 'keepAlive'; active: boolean }
  | {
      id: number
      op: 'transcribe'
      /** The Whisper model the person picked, for speech that is not Russian. */
      whisper: string
      audio: Float32Array
      language?: string
      languages?: string[]
      prefer?: string
      prompt?: string
      /** Rapidly switching or multi-speaker multilingual call: lower switch hysteresis. */
      multilingual?: boolean
      /** Forces CPU/WASM after a WebGPU failure or device loss. */
      forceWasm?: boolean
    }

type Body<T> = T extends unknown ? Omit<T, 'id'> : never

/** Request without the id the client assigns. */
export type SpeechBody = Body<SpeechRequest>

export type SpeechResponse =
  | {
      kind: 'result'
      id: number
      ok: true
      text?: string
      /** The language the speech was taken as (detected, or the one asked for). */
      language?: string
      /** The model that wrote the text (none when nobody spoke). */
      model?: string
      device?: 'webgpu' | 'wasm'
    }
  | {
      kind: 'result'
      id: number
      ok: false
      error: string
      /** True when an ONNX/WASM/WebGPU failure may have poisoned the worker chains. */
      poisoned?: boolean
      device?: 'webgpu' | 'wasm'
    }
  | { kind: 'progress'; progress: number }
  | { kind: 'evicted'; model: string }
  | { kind: 'device'; device: 'webgpu' | 'wasm' }
