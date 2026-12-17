import type { LocalLlmStatus } from '@fixnote/core'

/** A message of the chat, as the model's template takes it. */
export interface LocalChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export type LlmRequest =
  | { id: number; op: 'load'; model: string; forceWasm?: boolean | undefined }
  | {
      id: number
      op: 'generate'
      model: string
      messages: LocalChatMessage[]
      maxTokens: number
      temperature: number
      forceWasm?: boolean | undefined
      compactPromptCap?: boolean | undefined
    }
  | { id: number; op: 'stop'; targetId?: number | undefined }

/** Request without the id the client assigns. */
export type LlmBody =
  | { op: 'load'; model: string; forceWasm?: boolean | undefined }
  | {
      op: 'generate'
      model: string
      messages: LocalChatMessage[]
      maxTokens: number
      temperature: number
      forceWasm?: boolean | undefined
      compactPromptCap?: boolean | undefined
    }
  | { op: 'stop'; targetId?: number | undefined }

export type LlmResponse =
  | { kind: 'progress'; progress: number; status?: LocalLlmStatus }
  | { kind: 'text'; id: number; text: string }
  | {
      kind: 'result'
      id: number
      ok: true
      device?: 'webgpu' | 'wasm'
      /** Tokens made and how long that took (generate). */
      tokens?: number
      ms?: number
    }
  | {
      kind: 'result'
      id: number
      ok: false
      error: string
      device?: 'webgpu' | 'wasm'
      oom?: boolean
      /** True when the failure happened inside ONNX Runtime (poisoning transformers.js chains). */
      poisoned?: boolean
    }
