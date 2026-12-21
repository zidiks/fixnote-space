import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { BlobStore } from '@fixnote/core'

/**
 * "att/<id>" → "att_<id>", exactly as the desktop app names its files (src-tauri/src/blobs.rs), so
 * both read and write the same ones.
 */
export function blobFileName(key: string): string {
  if (!key || key.length > 200) throw new Error('bad blob key')
  const name = key.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '')
  if (!name) throw new Error('bad blob key')
  return name
}

/** The app's attachment folder: `blobs/` next to the database. */
export const blobsDirFor = (databasePath: string) => join(dirname(databasePath), 'blobs')

const blobStoreDirs = new WeakMap<BlobStore, string>()

/** Returns the directory backing a `fileBlobStore` instance, if known. */
export function blobStoreDir(blobs: BlobStore | undefined): string | undefined {
  return blobs ? blobStoreDirs.get(blobs) : undefined
}

/** Attachment bytes in the desktop app's folder. */
export function fileBlobStore(dir: string): BlobStore {
  const path = (key: string) => join(dir, blobFileName(key))
  const store: BlobStore = {
    async put(key, data) {
      mkdirSync(dir, { recursive: true })
      const target = path(key)
      // Write to a unique temp file then rename atomically so concurrent writers never collide.
      const tmp = `${target}.${process.pid}.${randomUUID()}.part`
      try {
        writeFileSync(tmp, new Uint8Array(await data.arrayBuffer()))
        renameSync(tmp, target)
      } catch (err) {
        rmSync(tmp, { force: true })
        throw err
      }
    },
    async get(key) {
      try {
        return new Blob([readFileSync(path(key))])
      } catch {
        return null
      }
    },
    async delete(key) {
      rmSync(path(key), { force: true })
    },
  }
  blobStoreDirs.set(store, dir)
  return store
}
