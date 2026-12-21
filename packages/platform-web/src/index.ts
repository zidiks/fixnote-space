import type { Platform, SqlDriver } from '@fixnote/core'
import { opfsBlobStore } from './blobs'
import { createTransformersEmbedder } from './embed/client'
import { webKeyStore, webSecretStore } from './keys'
import { createLocalLlm } from './llm/client'
import { localModels } from './models'
import { createTesseractRecognizer } from './ocr/client'
import { createSpeechTranscriber } from './speech/client'
import { openWebSqlDriver } from './sqlite/client'

/**
 * Browser / PWA adapters.
 * M1: sqlite-wasm over OPFS (done). M2: WebCrypto key store (done). M4: OPFS blobs (done).
 * M3: transformers.js embedder (done). M4: on-device Whisper (done).
 */
export function createWebPlatform(): Platform {
  let sql: Promise<SqlDriver> | null = null
  let embedder: ReturnType<typeof createTransformersEmbedder> | null = null
  let transcriber: ReturnType<typeof createSpeechTranscriber> | null = null
  let localLlm: ReturnType<typeof createLocalLlm> | null = null
  let ocr: ReturnType<typeof createTesseractRecognizer> | null = null
  return {
    kind: 'web',
    chrome: 'browser',
    capabilities: {
      localTranscription: true,
      localOnlyMode: false,
      localMcp: false,
      globalShortcut: false,
    },
    sql: () => {
      sql ??= openWebSqlDriver().catch((err) => {
        sql = null
        throw err
      })
      return sql
    },
    embedder: () => {
      embedder ??= createTransformersEmbedder()
      return Promise.resolve(embedder)
    },
    transcriber: () => {
      transcriber ??= createSpeechTranscriber()
      return Promise.resolve(transcriber)
    },
    models: localModels,
    localLlm: () => {
      localLlm ??= createLocalLlm()
      return localLlm
    },
    ocr: () => {
      ocr ??= createTesseractRecognizer()
      return Promise.resolve(ocr)
    },
    keyStore: webKeyStore,
    secrets: webSecretStore,
    openExternal: async (url) => {
      try {
        const parsed = new URL(url)
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return
      } catch {
        return
      }
      window.open(url, '_blank', 'noopener,noreferrer')
    },
    saveFile: async (name, data, mime) => {
      const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }))
      const a = Object.assign(document.createElement('a'), { href: url, download: name })
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
      return 'saved'
    },
    blobs: opfsBlobStore,
  }
}

export { localModels } from './models'
