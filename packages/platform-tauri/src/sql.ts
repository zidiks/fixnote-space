import { createSqlDriver, type SqlDriver, type SqlRow, type SqlValue } from '@fixnote/core'
import { invoke } from '@tauri-apps/api/core'

type Wire = string | number | null | { $blob64: string } | { $blob: number[] }

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(bin)
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const toWire = (v: SqlValue): Wire => {
  if (v instanceof Uint8Array) return { $blob64: bytesToBase64(v) }
  if (typeof v === 'bigint') {
    if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new RangeError('bigint parameter exceeds the safe integer range')
    }
    return Number(v)
  }
  return v
}

const fromWire = (v: unknown): SqlValue => {
  if (v !== null && typeof v === 'object') {
    if ('$blob64' in v && typeof (v as { $blob64: unknown }).$blob64 === 'string') {
      return base64ToBytes((v as { $blob64: string }).$blob64)
    }
    if ('$blob' in v && Array.isArray((v as { $blob: unknown }).$blob)) {
      return Uint8Array.from((v as { $blob: number[] }).$blob)
    }
  }
  return v as SqlValue
}

/** SQLite in the Rust process (rusqlite, one connection) via Tauri commands. */
export function openTauriSqlDriver(): SqlDriver {
  return createSqlDriver(
    {
      execute: (sql, params) => invoke<number>('db_execute', { sql, params: params.map(toWire) }),
      query: async (sql, params) => {
        const rows = await invoke<Record<string, unknown>[]>('db_query', {
          sql,
          params: params.map(toWire),
        })
        return rows.map((row) => {
          const out: SqlRow = {}
          for (const key in row) out[key] = fromWire(row[key])
          return out
        })
      },
      // The connection belongs to the app process and closes with it.
      close: async () => undefined,
    },
    { persistent: true },
  )
}
