import type { DeviceHardware } from './device-fit'
/**
 * Platform boundary.
 *
 * All domain logic (schema, sync, crypto, retrieval, tidy) lives in @fixnote/core and talks to the
 * host only through these interfaces. Desktop (Tauri) and web (browser/PWA) ship their own
 * adapters; see docs/CONCEPT.md section 6.6.
 */

import type { PageFetcher } from './links/preview'

export type PlatformKind = 'desktop' | 'web'

/** A single SQL value as SQLite understands it. */
export type SqlValue = string | number | bigint | Uint8Array | null

export type SqlRow = Record<string, SqlValue>

/**
 * Minimal SQLite driver. Desktop: rusqlite via Tauri commands. Web: @sqlite.org/sqlite-wasm over OPFS.
 * The schema and every query are shared, so drivers must expose plain SQLite semantics with FTS5.
 */
export interface SqlDriver {
  /** Where data lives. `persistent: false` means changes are lost on reload. */
  readonly storage?: { persistent: boolean; detail?: string }
  execute(sql: string, params?: readonly SqlValue[]): Promise<{ rowsAffected: number }>
  query<T extends SqlRow = SqlRow>(sql: string, params?: readonly SqlValue[]): Promise<T[]>
  transaction<T>(fn: (tx: Pick<SqlDriver, 'execute' | 'query'>) => Promise<T>): Promise<T>
  close(): Promise<void>
}

/** Model download / warm-up progress, 0..1. */
export type ProgressListener = (progress: number) => void

/**
 * On-device text embeddings. Both platforms load the same ONNX artifact so vectors are
 * interchangeable across devices; `modelId` is stored next to every vector.
 */
export interface Embedder {
  readonly modelId: string
  readonly dimensions: number
  ready(onProgress?: ProgressListener): Promise<void>
  embed(texts: readonly string[], kind: 'passage' | 'query'): Promise<Float32Array[]>
  /** Frees the model (after its files were removed); the next use loads it again. */
  unload?(): void
}

export interface TranscriptionResult {
  text: string
  language: string
  durationMs: number
  /** The model that wrote the text (Russian goes to its own); none when nobody spoke. */
  modelId?: string
}

/**
 * Speech to text on the device, in a worker on both platforms: audio never leaves the machine.
 * Russian goes to GigaAM (`RUSSIAN_SPEECH_MODEL`), other languages to the Whisper model the
 * person picked (`SPEECH_MODELS`); silence never reaches either (`VOICE_ACTIVITY_MODEL`). Models
 * download once, on first use.
 */
export interface Transcriber {
  /** The Whisper model in use (the one Settings shows as picked). */
  readonly modelId: string
  /** Always true today; false would mean audio is sent to a server and the UI must say so. */
  readonly local: boolean
  /** Loads the model the next dictation will likely need (the last language's, else the app's). */
  ready(onProgress?: ProgressListener): Promise<void>
  /** Loads one model (`SPEECH_MODELS` or `RUSSIAN_SPEECH_MODEL`), e.g. from Settings. */
  prepare?(modelId: string, onProgress?: ProgressListener): Promise<void>
  /**
   * `language` fixes the language; otherwise it is the expected one (the last dictation's, else
   * `prefer`, the app's), checked by detection among `languages` (the ones the person speaks,
   * default en, ru and es): short phrases are often misheard as English. `prompt` is what the
   * model should expect (the person's own words, what was said just before).
   */
  transcribe(
    audio: Blob | Float32Array,
    opts?: {
      language?: string
      languages?: string[]
      prefer?: string
      prompt?: string
      /** Call mode: language may switch rapidly or differ per speaker; caller's `prefer` wins. */
      multilingual?: boolean
    },
  ): Promise<TranscriptionResult>
  /** Pins the worker alive while a call is running (prevents hidden-window idle eviction). */
  setKeepAlive?(active: boolean): void
  /** Switches the Whisper model (`SPEECH_MODELS`); it downloads on next use. Remembered. */
  setModel?(modelId: string): void
  /** Frees the models (after files were removed); the next use loads them again. */
  unload?(): void
}

/**
 * Holds the Master Key. Desktop: OS keychain. Web: WebCrypto non-extractable wrapping key plus
 * IndexedDB. Raw key bytes never touch persistent storage in plain form on the web.
 */
export interface KeyStore {
  load(): Promise<Uint8Array | null>
  save(masterKey: Uint8Array): Promise<void>
  clear(): Promise<void>
}

/** Small secrets other than the account key (an LLM API key), kept like the account key. */
export interface SecretStore {
  get(name: string): Promise<string | null>
  set(name: string, value: string): Promise<void>
  delete(name: string): Promise<void>
}

/** Local attachment cache. Desktop: app-data dir. Web: OPFS. */
export interface BlobStore {
  put(key: string, data: Blob): Promise<void>
  get(key: string): Promise<Blob | null>
  delete(key: string): Promise<void>
}

/** Window buttons for a frameless desktop window. */
export interface WindowControls {
  minimize(): Promise<void>
  toggleMaximize(): Promise<void>
  close(): Promise<void>
  isMaximized(): Promise<boolean>
  /** Calls back on resize (maximize/restore change the icon). Returns an unsubscribe. */
  onResized(cb: () => void): Promise<() => void>
}

/**
 * How the window frame is drawn. `browser`: a tab, no frame. `custom`: frameless, the app draws
 * the caption buttons (Windows). `mac-overlay`: native traffic lights over the app's title bar.
 * `native`: the OS draws a regular title bar above the app (Linux).
 */
export type WindowChrome = 'browser' | 'custom' | 'mac-overlay' | 'native'

export interface PlatformCapabilities {
  /** Speech-to-text runs on the device. */
  localTranscription: boolean
  /** Notes never leave the device; sync and LLM proxy are off, LLM runs via Ollama. */
  localOnlyMode: boolean
  /** Local stdio MCP server over the same database. */
  localMcp: boolean
  /** System-wide hotkey and tray icon. */
  globalShortcut: boolean
}

export interface AvailableUpdate {
  version: string
  /** Release notes, if any. */
  notes: string | null
  /** Optional localized release copy from the updater manifest. Validate before display. */
  announcement?: unknown
  /** Downloads and installs, reporting progress 0…1 when the size is known, then restarts. */
  install(onProgress?: (fraction: number | null) => void): Promise<void>
}

export interface AppUpdater {
  /**
   * This build's version, whether it can install updates (release builds are signed), and whether
   * a store installs them instead (the Microsoft Store build).
   */
  info(): Promise<{ version: string; enabled: boolean; store: boolean }>
  /** The newer version, or null when this one is the latest (or updates are not enabled). */
  check(): Promise<AvailableUpdate | null>
}

/**
 * Reads the text in an image on the device (OCR), so photos of pages, receipts and whiteboards
 * can be found by what they say. The language data downloads once, on first use.
 */
export interface TextRecognizer {
  readonly modelId: string
  ready(onProgress?: ProgressListener): Promise<void>
  /** The text found in the image ('' when there is none). */
  recognize(image: Blob): Promise<string>
  /** Terminates the idle worker to reclaim WASM memory while keeping cached language data. */
  sleep?(): void
  /** Frees the model (after its files were removed); the next use loads it again. */
  unload?(): void
}

/** A folder of Apple Notes (macOS), for the import. */
export interface AppleNotesFolder {
  id: string
  /** Its name and the names of the folders around it, outermost first. */
  path: string[]
  account: string
  count: number
  /** The account's default folder ("Notes"): its notes come in without a folder. */
  home: boolean
}

/** A note of Apple Notes as the Notes app gives it: HTML, with images inline as data URIs. */
export interface AppleNote {
  id: string
  title: string
  /** Empty for a locked note. */
  html: string
  created: number
  modified: number
  locked: boolean
  /** Attachments of the note (images, scans, files, drawings). */
  files: number
}

/**
 * Apple Notes on this Mac (desktop app on macOS only). Errors with "denied" when the user has not
 * let Fixnote control Notes (System Settings → Privacy & Security → Automation).
 */
export interface AppleNotesSource {
  folders(): Promise<AppleNotesFolder[]>
  /** Notes `from`..`from + count` of a folder. */
  read(folderId: string, from: number, count: number): Promise<AppleNote[]>
}

/**
 * What the computer plays: the other people on a call, for call notes. Desktop only (Windows, and
 * macOS 14.2 or later). Nothing is stored; the audio is transcribed on the device like dictation.
 */
export interface SystemAudio {
  /** This computer can record what it plays (false on an older macOS). */
  supported(): Promise<boolean>
  /**
   * Starts recording; resolves once it runs. `onAudio` gets 16 kHz mono PCM as it comes, with
   * pauses kept (up to a second each); `onError` when recording stops on its own.
   */
  start(onAudio: (pcm: Float32Array) => void, onError: (message: string) => void): Promise<void>
  stop(): Promise<void>
}

export type LocalLlmStage =
  | 'connecting'
  | 'downloading'
  | 'compiling'
  | 'probing'
  | 'fallback'
  | 'measuring'

export interface LocalLlmStatus {
  stage: LocalLlmStage
  progress: number
  loadedBytes?: number | undefined
  totalBytes?: number | undefined
  device?: 'webgpu' | 'wasm' | undefined
}

export interface LocalLlmRuntime {
  /** Model ID currently loaded or loading in the worker, or null when no worker is running. */
  modelId: string | null
  /** True while a load, benchmark, or generation request is actively executing. */
  busy: boolean
}

/**
 * A language model running in the app itself (models.ts, LOCAL_LLM_MODELS): downloaded once
 * from Settings, then it works without the internet.
 */
export interface LocalLlm {
  /** Downloads (the first time) and loads `model`. */
  load(
    model: string,
    onProgress?: ProgressListener,
    onStatus?: (status: LocalLlmStatus) => void,
  ): Promise<void>
  /** Subscribes to load/compile status events (e.g. cold reloads during chat); returns unsubscribe. */
  onStatus?(cb: (status: LocalLlmStatus) => void): () => void
  /** Current worker state (loaded model and whether an operation is running). */
  runtime?(): LocalLlmRuntime
  /** Subscribes to worker runtime state changes; returns unsubscribe. */
  onRuntime?(cb: (state: LocalLlmRuntime) => void): () => void
  /** Frees the model (after it was removed or force-stopped). */
  unload(): void
  /** Generation speed here, in tokens per second (a short answer of the loaded model). */
  benchmark(model: string): Promise<number>
  /** What the app can tell of this device's hardware, for the fit badge (device-fit.ts). */
  hardware(): Promise<DeviceHardware>
  /** Answers like an OpenAI chat completions endpoint (streamed), for the app's LLM client. */
  fetch: typeof fetch
}

/** The desktop app's icons to pick from (Settings → General); orange is the installed one. */
export const APP_ICONS = ['orange', 'dark', 'light'] as const
export type AppIcon = (typeof APP_ICONS)[number]

/** A line of the tray menu; one without `id` is a separator. */
export type TrayMenuItem = { id: string; text: string; enabled?: boolean } | { id?: undefined }

/**
 * The desktop app's tray (menu bar) icon: closing the window hides the app there. Its menu opens
 * the app, has quick actions and quits, asking first while a call is being recorded.
 */
export interface DesktopTray {
  /** The menu in the app's language ("open" and "quit" are handled by the app shell). */
  menu(items: TrayMenuItem[], tooltip: string): Promise<void>
  /** Another item was chosen; returns the unsubscribe. */
  onAction(cb: (id: string) => void): Promise<() => void>
  /** Quitting was asked for during a call; returns the unsubscribe. */
  onQuitRequested(cb: () => void): Promise<() => void>
  quit(): Promise<void>
  /**
   * System-wide shortcuts, replacing the earlier set (empty: none). A press runs the tray action
   * with that `id` (it arrives through `onAction`), or shows/hides the window (`toggle`). `keys`
   * as the global-shortcut plugin reads them ("Control+Alt+KeyN"). Returns the ones the OS
   * refused, e.g. because another app holds them.
   */
  shortcuts(items: GlobalShortcut[]): Promise<{ id: string; error: string }[]>
}

export interface GlobalShortcut {
  id: string
  keys: string
}

/**
 * fixnote:// links that reached the desktop app: after paying, the browser hands back to it with
 * `fixnote://billing/success`; the connect page asks it to let an AI app in with
 * `fixnote://connect?authorization_id=…`. Any page can open such a link, so it only ever triggers
 * a check or a question.
 */
export interface DeepLinks {
  /** Calls `cb` with each link, also those that came before (the one that started the app). */
  listen(cb: (url: string) => void): Promise<() => void>
}

export interface LocalModelStatus {
  /** Whether at least one real model weight file is cached on this device. */
  installed: boolean
  /** Measured size on disk in bytes, or null if installed but size wasn't available cheaply. */
  bytes: number | null
}

/** The files of on-device models (`models.ts`), cached by the webview. */
export interface LocalModels {
  /** Whether any cached file for `modelId` exists on this device (cheap, never reads blobs). */
  has?(modelId: string): Promise<boolean>
  /** Inspects multiple models in one cache scan without blocking on large blob reads. */
  inspect?(modelIds: readonly string[]): Promise<Record<string, LocalModelStatus>>
  /** Bytes of the model's files on this device; 0 when it is not downloaded. */
  size(modelId: string): Promise<number>
  /** Removes the model's files; it downloads again when next needed. */
  remove(modelId: string): Promise<void>
}

export interface Platform {
  readonly kind: PlatformKind
  readonly chrome: WindowChrome
  readonly window?: WindowControls
  /** The app drew its first real frame: the desktop window, hidden until then, may appear. */
  readonly shown?: () => void
  /** Desktop only: syncs the native window chrome/backdrop theme and persists it for next launch. */
  readonly setWindowTheme?: (theme: 'system' | 'light' | 'dark') => void
  readonly capabilities: PlatformCapabilities
  readonly sql: () => Promise<SqlDriver>
  readonly embedder: () => Promise<Embedder>
  readonly transcriber: () => Promise<Transcriber>
  readonly models?: LocalModels
  /** A language model on the device (missing where it cannot run). */
  readonly localLlm?: () => LocalLlm
  /** Apple Notes to import from (the desktop app on macOS). */
  readonly appleNotes?: AppleNotesSource
  /** The sound the computer plays, for call notes (the desktop app on Windows and macOS). */
  readonly systemAudio?: SystemAudio
  readonly tray?: DesktopTray
  /** Desktop only: launch Fixnote automatically at OS login (Windows / macOS / Linux). */
  readonly autostart?: {
    isEnabled(): Promise<boolean>
    setEnabled(enabled: boolean): Promise<void>
  }
  /** Desktop only: floating always-on-top call recording pill shown when Fixnote is minimized/hidden. */
  readonly callPill?: {
    update(state: {
      active: boolean
      startedAt: number
      status: string
      left?: number
      theme: string
    }): Promise<void>
    onStop(cb: () => void): Promise<() => void>
  }
  /** Sets the running app's icon (the desktop app: taskbar, Alt+Tab, the macOS Dock). */
  readonly appIcon?: (variant: AppIcon) => Promise<void>
  readonly deepLinks?: DeepLinks
  /** Text from images, on the device (missing where it cannot run). */
  readonly ocr?: () => Promise<TextRecognizer>
  readonly keyStore: KeyStore
  readonly secrets: SecretStore
  /**
   * fetch without browser limits (CORS, plain-http localhost), streaming. Desktop only: used for
   * the user's own LLM endpoint and Ollama. The web app uses the browser's fetch.
   */
  readonly httpFetch?: typeof fetch
  readonly blobs: BlobStore
  /**
   * Reads a web page for a link card, from the device itself. Desktop only: browsers cannot read
   * other sites (CORS), so the web app goes through the `unfurl` edge function when signed in.
   */
  readonly fetchPage?: PageFetcher
  /**
   * The local MCP server shipped with the desktop app, and adding it to MCP clients' configs.
   * Absent on the web: a page cannot run a process for Claude Desktop to talk to.
   */
  readonly mcp?: {
    info(): Promise<{ command: string; built: boolean; configured: string[] }>
    /** Adds Fixnote to the client's config; resolves with the config file path. */
    connect(client: 'claude' | 'cursor' | 'codex'): Promise<string>
  }
  /**
   * Updates of the desktop app from signed releases. Absent on the web (it is always current) and
   * in builds without an update key.
   */
  readonly updater?: AppUpdater
  /** Opens a link in the system browser (desktop) or a new tab (web). */
  openExternal(url: string): Promise<void>
  /**
   * Desktop only: native live web-page preview (`link-peek`) aligned to CSS pixel bounds inside
   * the main window while holding a saved link, with hover preloading, wheel/trackpad scrolling,
   * and explicit resource disposal.
   */
  readonly linkPeek?: {
    preload(
      url: string,
      rect: { x: number; y: number; width: number; height: number },
    ): Promise<boolean>
    show(
      url: string,
      rect: { x: number; y: number; width: number; height: number },
    ): Promise<boolean>
    scroll(dx: number, dy: number, smooth: boolean): Promise<void>
    hide(): Promise<void>
    dispose(): Promise<void>
    onReady(cb: (url: string) => void): Promise<() => void>
  }
  /** Lets the user save a file. Desktop: native "Save as" dialog. Web: a download. */
  saveFile(name: string, data: Uint8Array, mime: string): Promise<'saved' | 'cancelled'>
  /** Desktop only: checks whether a linked project path exists on disk and has the skills snippet. */
  readonly checkProjectLink?: (path: string) => Promise<ProjectLinkStatus>
  /** Desktop only: opens a folder picker and writes the skills snippet into AGENTS.md. */
  readonly linkProjectFolder?: (snippet: string) => Promise<LinkedProjectResult | null>
  /** Desktop only: syncs active folder skills into `<project>/.agents/skills/<slug>/SKILL.md`. */
  readonly syncProjectSkills?: (
    path: string,
    folderId: string,
    skills: ProjectSkillFile[],
  ) => Promise<SyncProjectSkillsResult>
}

export interface ProjectLinkStatus {
  exists: boolean
  configured: boolean
  file?: string | null
}

export interface LinkedProjectResult {
  path: string
  file: string
  added: boolean
}

export interface ProjectSkillFile {
  slug: string
  content: string
}

export interface SyncProjectSkillsResult {
  written: string[]
  removed: string[]
  excluded: boolean
}

/** Thrown by adapters for features scheduled in a later milestone. */
export class NotImplementedError extends Error {
  constructor(feature: string, milestone: string) {
    super(`${feature} is not implemented yet (planned for ${milestone})`)
    this.name = 'NotImplementedError'
  }
}
