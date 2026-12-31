import type {
  AppleNote,
  AppleNotesFolder,
  AppleNotesSource,
  FetchedPage,
  LinkedProjectResult,
  Platform,
  ProjectLinkStatus,
  SyncProjectSkillsResult,
  WindowChrome,
} from '@fixnote/core'
import { createTransformersEmbedder } from '@fixnote/platform-web/embed'
import { createLocalLlm } from '@fixnote/platform-web/llm'
import { localModels } from '@fixnote/platform-web/models'
import { createTesseractRecognizer } from '@fixnote/platform-web/ocr'
import { createSpeechTranscriber } from '@fixnote/platform-web/speech'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { openUrl } from '@tauri-apps/plugin-opener'
import { appDataBlobStore } from './blobs'
import { deepLinks } from './deep-link'
import { tauriFetch } from './http'
import { osKeyStore, osSecretStore } from './keys'
import { openTauriSqlDriver } from './sql'
import { systemAudio, tray } from './system-audio'
import { tauriUpdater } from './updater'
import { trackMacFullscreen, windowControls } from './window'

export { isTauri }

export interface CallPillSnapshot {
  active: boolean
  startedAt: number
  status: string
  left?: number
  theme: string
}

/** Bridge used by the lightweight `call-pill` always-on-top window (`?call-pill=1`). */
export const callPillBridge = {
  getState: () => invoke<CallPillSnapshot>('call_pill_state'),
  onState: (cb: (snap: CallPillSnapshot) => void) =>
    listen<CallPillSnapshot>('call-pill-state', (event) => {
      if (event.payload) cb(event.payload)
    }),
  open: () => invoke<void>('call_pill_open'),
  stop: () => invoke<void>('call_pill_stop'),
  dismiss: () => invoke<void>('call_pill_dismiss'),
}

export interface AppInfo {
  version: string
  os: string
  arch: string
  updates: boolean
  store: boolean
}

/** Round-trip to the Rust side; proves the bridge works. */
export function appInfo(): Promise<AppInfo> {
  return invoke<AppInfo>('app_info')
}

/**
 * Desktop adapters backed by the Rust side of apps/desktop.
 * M1: rusqlite (done). M2: OS keychain (done). M4: app-data blobs (done).
 * M3: embedder shared with the web app (done). M4: Whisper shared with the web app (done).
 */
/** Matches tauri.windows.conf.json (frameless) and tauri.macos.conf.json (overlay title bar). */
function detectChrome(): WindowChrome {
  const ua = navigator.userAgent
  if (/Windows/.test(ua)) return 'custom'
  if (/Macintosh/.test(ua)) return 'mac-overlay'
  return 'native'
}

/** Apple Notes through the Notes app's scripting (apple_notes.rs); JSON comes back as text. */
const appleNotes: AppleNotesSource = {
  folders: async () =>
    JSON.parse(await invoke<string>('apple_notes_folders')) as AppleNotesFolder[],
  read: async (folder, from, count) =>
    JSON.parse(await invoke<string>('apple_notes_read', { folder, from, count })) as AppleNote[],
}

export function createTauriPlatform(): Platform {
  const sql = openTauriSqlDriver()
  const chrome = detectChrome()
  if (chrome === 'mac-overlay') trackMacFullscreen()
  let embedder: ReturnType<typeof createTransformersEmbedder> | null = null
  let transcriber: ReturnType<typeof createSpeechTranscriber> | null = null
  let localLlm: ReturnType<typeof createLocalLlm> | null = null
  let ocr: ReturnType<typeof createTesseractRecognizer> | null = null

  // Serve loopback query embeddings to local `fixnote-mcp` whenever semantic search is enabled.
  void listen<{ id: string; query: string }>('embed-bridge-request', async (event) => {
    const { id, query } = event.payload
    if (!embedder || !query.trim()) {
      await invoke('embed_bridge_reply', {
        id,
        modelId: null,
        vector: null,
        error: 'Semantic index not enabled',
      }).catch(() => undefined)
      return
    }
    try {
      const [vec] = await embedder.embed([query.trim()], 'query')
      await invoke('embed_bridge_reply', {
        id,
        modelId: embedder.modelId,
        vector: vec ? Array.from(vec) : null,
        error: vec ? null : 'Empty embedding',
      }).catch(() => undefined)
    } catch (err) {
      await invoke('embed_bridge_reply', {
        id,
        modelId: null,
        vector: null,
        error: err instanceof Error ? err.message : String(err),
      }).catch(() => undefined)
    }
  }).catch(() => undefined)
  const isLinux = /Linux/i.test(navigator.userAgent) && !/Mac|Win/i.test(navigator.userAgent)
  return {
    kind: 'desktop',
    chrome,
    ...(chrome === 'custom' ? { window: windowControls() } : {}),
    shown: () => void invoke('window_ready').catch(() => undefined),
    setWindowTheme: (theme) => void invoke('set_window_theme', { theme }).catch(() => undefined),
    capabilities: {
      localTranscription: true,
      localOnlyMode: true,
      localMcp: true,
      globalShortcut: true,
    },
    sql: () => Promise.resolve(sql),
    // Same engine as the web app (WebView2 is Chromium), so vectors match across devices.
    embedder: () => {
      embedder ??= createTransformersEmbedder()
      return Promise.resolve(embedder)
    },
    // Same engine as the web app; WebView2 has WebGPU, so dictation runs on the GPU when it can.
    transcriber: () => {
      transcriber ??= createSpeechTranscriber()
      return Promise.resolve(transcriber)
    },
    models: localModels,
    localLlm: () => {
      localLlm ??= createLocalLlm()
      return localLlm
    },
    ...(chrome === 'mac-overlay' ? { appleNotes } : {}),
    // Windows and macOS record what the computer plays (system_audio.rs); Linux does not.
    ...(isLinux ? {} : { systemAudio }),
    tray,
    autostart: {
      isEnabled: () => invoke<boolean>('autostart_get'),
      setEnabled: (enabled) => invoke<void>('autostart_set', { enabled }),
    },
    callPill: {
      update: ({ active, startedAt, status, left, theme }) =>
        invoke<void>('call_pill_update', { active, startedAt, status, left: left ?? 0, theme }),
      onStop: (cb) => listen('call-pill-stop', () => cb()),
    },
    appIcon: (variant) => invoke('set_app_icon', { variant }),
    deepLinks,
    ocr: () => {
      ocr ??= createTesseractRecognizer()
      return Promise.resolve(ocr)
    },
    keyStore: osKeyStore,
    secrets: osSecretStore,
    httpFetch: tauriFetch,
    // Pages are read by the app itself: no server learns which links a note contains.
    fetchPage: (url, opts) =>
      invoke<FetchedPage>('fetch_page', {
        url,
        ...(opts?.includeBody ? { includeBody: true } : {}),
      }),
    openExternal: (url) => openUrl(url),
    linkPeek: {
      preload: (url, rect) => invoke<boolean>('link_peek_preload', { url, ...rect }),
      show: (url, rect) => invoke<boolean>('link_peek_show', { url, ...rect }),
      scroll: (dx, dy, smooth) => invoke<void>('link_peek_scroll', { dx, dy, smooth }),
      hide: () => invoke<void>('link_peek_hide'),
      dispose: () => invoke<void>('link_peek_dispose'),
      onReady: (cb) =>
        listen<string>('link-peek-ready', (event) => {
          if (typeof event.payload === 'string') cb(event.payload)
        }),
    },
    updater: tauriUpdater(),
    mcp: {
      info: () => invoke('mcp_info'),
      connect: (client) => invoke<string>('mcp_connect', { client }),
    },
    saveFile: async (name, data) =>
      (await invoke<boolean>('save_file', data, {
        headers: { 'x-file-name': encodeURIComponent(name) },
      }))
        ? 'saved'
        : 'cancelled',
    checkProjectLink: (path) => invoke<ProjectLinkStatus>('check_project_link', { path }),
    linkProjectFolder: (snippet) =>
      invoke<LinkedProjectResult | null>('link_project_folder', { snippet }),
    syncProjectSkills: (path, folderId, skills) =>
      invoke<SyncProjectSkillsResult>('sync_project_skills', { path, folderId, skills }),
    blobs: appDataBlobStore,
  }
}
