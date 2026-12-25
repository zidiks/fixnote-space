import type {
  PushResult,
  RemoteFolder,
  RemoteFolderOrder,
  RemoteFolderOrderWrite,
  RemoteFolderWrite,
  RemoteLinkFolder,
  RemoteLinkFolderItem,
  RemoteLinkFolderItemWrite,
  RemoteLinkFolderWrite,
  RemoteNote,
  RemoteNoteWrite,
  SyncRemote,
} from '../sync/types'

/** In-memory server with the same rules as the Supabase RPCs, for tests. */
export class MemoryRemote implements SyncRemote {
  seq = 0
  readonly notes = new Map<string, RemoteNote>()
  readonly folders = new Map<string, RemoteFolder>()
  readonly linkFolders = new Map<string, RemoteLinkFolder>()
  readonly linkFolderItems = new Map<string, RemoteLinkFolderItem>()
  readonly folderOrder = new Map<string, RemoteFolderOrder>()
  /** Called before a push is applied; lets tests simulate edits racing the network. */
  beforePush?: () => Promise<void>

  private async writeByKey<T extends { version: number; seq: number }, W extends object>(
    table: Map<string, T>,
    key: string,
    row: W,
    baseVersion: number,
  ): Promise<PushResult<T>> {
    await this.beforePush?.()
    const current = table.get(key)
    if ((current?.version ?? 0) !== baseVersion) {
      if (!current) throw new Error(`push of unknown ${key} with base ${baseVersion}`)
      return { ok: false, current: structuredClone(current) }
    }
    const next = { ...row, version: baseVersion + 1, seq: ++this.seq } as unknown as T
    table.set(key, next)
    return { ok: true, version: next.version, seq: next.seq }
  }

  private async read<T extends { seq: number }>(
    table: Map<string, T>,
    after: number,
    limit: number,
  ) {
    return [...table.values()]
      .filter((r) => r.seq > after)
      .sort((a, b) => a.seq - b.seq)
      .slice(0, limit)
      .map((r) => structuredClone(r))
  }

  pullNotes = (after: number, limit: number) => this.read(this.notes, after, limit)
  pullFolders = (after: number, limit: number) => this.read(this.folders, after, limit)
  pullLinkFolders = (after: number, limit: number) => this.read(this.linkFolders, after, limit)
  pullLinkFolderItems = (after: number, limit: number) =>
    this.read(this.linkFolderItems, after, limit)
  pullFolderOrder = (after: number, limit: number) => this.read(this.folderOrder, after, limit)
  pushNote = (row: RemoteNoteWrite, base: number) => this.writeByKey(this.notes, row.id, row, base)
  pushFolder = (row: RemoteFolderWrite, base: number) =>
    this.writeByKey(this.folders, row.id, row, base)
  pushLinkFolder = (row: RemoteLinkFolderWrite, base: number) =>
    this.writeByKey(this.linkFolders, row.id, row, base)
  pushLinkFolderItem = (row: RemoteLinkFolderItemWrite, base: number) =>
    this.writeByKey(this.linkFolderItems, row.noteId, row, base)
  pushFolderOrder = (row: RemoteFolderOrderWrite, base: number) =>
    this.writeByKey(this.folderOrder, row.folderKey, row, base)
}
