import { closeSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  parse as parsePath,
  relative,
  resolve,
} from 'node:path'
import {
  AccessError,
  Attachments,
  AuditLog,
  type BlobStore,
  fileSize,
  MAX_ATTACHMENT_BYTES,
  MCP_ACCESS_KEY,
  MCP_SCOPE_KEY,
  type McpAccess,
  mcpAllows,
  NotesRepo,
  NoteTools,
  parseMcpAccess,
  parseMcpScope,
  recordMcpSavings,
  type SqlDriver,
  type ToolGate,
} from '@fixnote/core'
import { blobStoreDir } from './blobs'
import { createLoopbackSemanticProvider } from './embed-bridge'
import { defaultDatabasePath } from './paths'

export type { McpAccess }
export { AccessError, fileSize }
export const ACCESS_KEY = MCP_ACCESS_KEY
export const SCOPE_KEY = MCP_SCOPE_KEY

/** What a tool returns to the client: text, an image it can look at, or a file. */
export type ToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'resource'; resource: { uri: string; mimeType: string; blob: string } }

/** Images the client can look at (MCP image content); others come back as files. */
const VIEWABLE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
/** Bigger images than this come back as a file: clients refuse larger ones. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
/** Text files up to this size come back as text. */
const MAX_TEXT_BYTES = 512 * 1024

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.html': 'text/html',
  '.xml': 'application/xml',
  '.zip': 'application/zip',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
}

const isText = (mime: string) =>
  mime.startsWith('text/') || /^application\/(json|xml|x-yaml|yaml)$/.test(mime)

const SETTINGS = 'Fixnote → Settings → AI → Connected apps'

const kv = async (db: SqlDriver, key: string): Promise<string | null> => {
  const [row] = await db.query<{ value: string }>('SELECT value FROM kv WHERE key = ?', [key])
  return row?.value ?? null
}

/** What the user allowed connected apps in Fixnote, read again on every call. */
function settingsGate(db: SqlDriver): ToolGate {
  return {
    async need(level) {
      const access = parseMcpAccess(await kv(db, ACCESS_KEY))
      if (mcpAllows(access, level)) return
      if (access === 'off') throw new AccessError(`Access to notes is turned off in ${SETTINGS}.`)
      throw new AccessError(
        level === 'write'
          ? `Fixnote allows reading only. To let this app add and change notes, open ${SETTINGS} and allow writing.`
          : `Fixnote does not let connected apps delete. To allow it, open ${SETTINGS} and choose full access.`,
      )
    },
    scope: async () => parseMcpScope(await kv(db, SCOPE_KEY)),
    dailyHidden: `Daily notes are not shared with this app (see ${SETTINGS}).`,
  }
}

/**
 * The notes tools behind the MCP server (`NoteTools` in core, shared with the assistant) plus what
 * only a program on this computer does: reading files from disk and handing files back as base64.
 * Every call re-reads the access level and the scope, so a change in the app applies right away.
 */
export class NotesTools extends NoteTools {
  private readonly blockedDirs: string[]

  constructor(db: SqlDriver, client: () => string, blobs?: BlobStore, dataDir?: string) {
    const repo = new NotesRepo(db)
    super(db, repo, new AuditLog(db, repo), {
      gate: settingsGate(db),
      provider: () => `${client()} (MCP)`,
      kinds: 'mcp',
      attachments: blobs ? new Attachments(db, blobs) : null,
      ...(dataDir ? { semantic: createLoopbackSemanticProvider(db, dataDir) } : {}),
      onSavings: (ev) => recordMcpSavings(db, ev).catch(() => undefined),
      attachmentTool: true,
    })
    this.blockedDirs = [
      dirname(defaultDatabasePath()),
      ...(dataDir ? [dataDir] : []),
      ...(blobStoreDir(blobs) ? [blobStoreDir(blobs) as string] : []),
    ].map((d) => resolve(d))
  }

  async access(): Promise<McpAccess> {
    return parseMcpAccess(await kv(this.db, ACCESS_KEY))
  }

  /** An image to look at, a text file as text, anything else as a file. */
  async getAttachment(id: string): Promise<ToolContent[]> {
    const { note, name, image, info, bytes } = await this.attachmentData(id)
    const label = `${image ? 'Image' : name || 'File'} from "${note.title || 'Untitled'}" (${info.mime}, ${fileSize(info.size)})`
    const text = { type: 'text' as const, text: label }
    if (VIEWABLE.has(info.mime) && bytes.length <= MAX_IMAGE_BYTES) {
      return [
        text,
        { type: 'image', data: Buffer.from(bytes).toString('base64'), mimeType: info.mime },
      ]
    }
    if (isText(info.mime) && bytes.length <= MAX_TEXT_BYTES) {
      return [text, { type: 'text', text: new TextDecoder().decode(bytes) }]
    }
    return [
      text,
      {
        type: 'resource',
        resource: {
          uri: `fixnote://attachment/${id}`,
          mimeType: info.mime,
          blob: Buffer.from(bytes).toString('base64'),
        },
      },
    ]
  }

  /**
   * Attaches a file to the end of a note: an image shows in it, any other file becomes a link. The
   * file comes from a path on this computer or as base64 `data` with a `name`.
   */
  async attach(
    id: string,
    file: { path?: string; data?: string; name?: string; mime?: string },
  ): Promise<string> {
    await this.need('write')
    if (!this.attachments) throw new Error('Files are not available: Fixnote was not found here.')
    await this.visibleNote(await this.reach(), id)
    let bytes: Uint8Array
    let name = file.name?.trim() ?? ''
    if (file.path) {
      if (file.path.includes('\0') || isUncOrDevicePath(file.path)) {
        throw new AccessError(RESTRICTED_PATH)
      }
      if (!isAbsolute(file.path)) throw new Error('Give the full path to the file.')
      if (isRestrictedPath(file.path, this.blockedDirs)) throw new AccessError(RESTRICTED_PATH)
      let resolved: string
      try {
        resolved = (realpathSync.native ?? realpathSync)(file.path)
      } catch {
        throw new Error(`No file at ${file.path}.`)
      }
      if (isUncOrDevicePath(resolved) || isRestrictedPath(resolved, this.blockedDirs)) {
        throw new AccessError(RESTRICTED_PATH)
      }
      bytes = readBoundedRegularFile(resolved, file.path, MAX_ATTACHMENT_BYTES)
      name ||= basename(file.path)
    } else if (file.data) {
      const approxBytes = Math.ceil((file.data.length * 3) / 4)
      if (approxBytes > MAX_ATTACHMENT_BYTES + 4) {
        throw new Error(tooBig(approxBytes))
      }
      bytes = new Uint8Array(Buffer.from(file.data, 'base64'))
      if (!name) throw new Error('Give the file a `name` (like "plan.pdf").')
    } else {
      throw new Error('Pass `path` (a file on this computer) or `data` (base64) with a `name`.')
    }
    if (!bytes.length) throw new Error('The file is empty.')
    if (bytes.length > MAX_ATTACHMENT_BYTES) throw new Error(tooBig(bytes.length))
    const mime =
      file.mime?.trim() || MIME_BY_EXT[extname(name).toLowerCase()] || 'application/octet-stream'
    return this.attachBytes(id, bytes, name, mime)
  }
}

const tooBig = (size: number) =>
  `The file is ${fileSize(size)}; Fixnote takes files up to ${fileSize(MAX_ATTACHMENT_BYTES)}.`

const RESTRICTED_PATH =
  'This file cannot be attached because it is in a restricted or sensitive location.'
const BLOCKED_SEGMENTS = new Set(['appdata', 'programdata', 'windows', 'system32', 'syswow64'])
const BLOCKED_ROOTS = new Set(['etc', 'proc', 'sys'])

function isUncOrDevicePath(p: string): boolean {
  const trimmed = p.trim()
  // Block Windows UNC shares (\\server\share, //server/share), Win32 device namespaces (\\?\, \\.\),
  // and POSIX /dev/ paths before any filesystem syscall runs.
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) return true
  if (/^\/dev(?:\/|$)/i.test(trimmed)) return true
  return false
}

function readBoundedRegularFile(
  resolved: string,
  originalPath: string,
  maxBytes: number,
): Uint8Array {
  let fd: number
  try {
    fd = openSync(resolved, 'r')
  } catch {
    throw new Error(`No file at ${originalPath}.`)
  }
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) throw new Error(`No file at ${originalPath}.`)
    if (stat.size > maxBytes) throw new Error(tooBig(stat.size))
    const buf = Buffer.allocUnsafe(stat.size + 1)
    let offset = 0
    while (offset < buf.length) {
      const n = readSync(fd, buf, offset, buf.length - offset, null)
      if (n === 0) break
      offset += n
      if (offset > maxBytes) throw new Error(tooBig(offset))
    }
    return new Uint8Array(buf.buffer, buf.byteOffset, offset)
  } finally {
    closeSync(fd)
  }
}

function safeRealpath(p: string): string | null {
  try {
    return (realpathSync.native ?? realpathSync)(p)
  } catch {
    return null
  }
}

function isInsideDir(target: string, dir: string): boolean {
  const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p)
  const rel = relative(norm(dir), norm(target))
  return (
    rel === '' ||
    (rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !isAbsolute(rel))
  )
}

function pathSegments(p: string): string[] {
  const { root } = parsePath(p)
  return p
    .slice(root.length)
    .split(/[\\/]+/)
    .filter(Boolean)
}

function isRestrictedPath(candidate: string, blockedDirs: readonly string[]): boolean {
  const normCandidate = resolve(candidate)
  if (basename(normCandidate).toLowerCase().startsWith('fixnote.db')) return true

  for (const dir of blockedDirs) {
    if (isInsideDir(normCandidate, dir)) return true
    const realDir = safeRealpath(dir)
    if (realDir && isInsideDir(normCandidate, realDir)) return true
  }

  const rootSegments = pathSegments(normCandidate)
  let segmentsToCheck = rootSegments
  if (process.platform === 'win32') {
    const tmpCandidates = [resolve(tmpdir()), safeRealpath(tmpdir())].filter((v): v is string =>
      Boolean(v),
    )
    const matchedTmp = tmpCandidates.find((t) => isInsideDir(normCandidate, t))
    if (matchedTmp) {
      const rel = relative(matchedTmp.toLowerCase(), normCandidate.toLowerCase())
      segmentsToCheck = rel ? rel.split(/[\\/]+/).filter(Boolean) : []
    }
  }

  const lowerRoot = rootSegments.map((s) => s.toLowerCase())
  if (lowerRoot[0] && BLOCKED_ROOTS.has(lowerRoot[0])) return true
  if (lowerRoot[0] === 'private' && lowerRoot[1] && BLOCKED_ROOTS.has(lowerRoot[1])) return true

  const lower = segmentsToCheck.map((s) => s.toLowerCase())
  for (let i = 0; i < segmentsToCheck.length; i++) {
    const seg = segmentsToCheck[i] as string
    const low = lower[i] as string
    if (seg.startsWith('.')) return true
    if (BLOCKED_SEGMENTS.has(low)) return true
    if (low === 'library') return true
  }
  return false
}
