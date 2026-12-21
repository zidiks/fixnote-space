import { createSqlDriver, type SqlDriver, type SqlRow, type SqlValue } from '@fixnote/core'
import type { OpenResult, Request, Response } from './protocol'

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void }
type Body = Request extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never

/** SQLite (wasm) in a dedicated worker, persisted in OPFS. */
export async function openWebSqlDriver(name = 'fixnote.db'): Promise<SqlDriver> {
  const pending = new Map<number, Pending>()
  let nextId = 1
  let worker: Worker | null = null
  let ready: Promise<OpenResult> | null = null
  let closed = false

  const callOn = <T>(w: Worker, body: Body): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      w.postMessage({ ...body, id })
    })

  const startWorker = (): Promise<OpenResult> => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
      name: 'fixnote-sqlite',
    })
    worker = w
    w.onmessage = (e: MessageEvent<Response>) => {
      const p = pending.get(e.data.id)
      if (!p) return
      pending.delete(e.data.id)
      if (e.data.ok) p.resolve(e.data.result)
      else p.reject(new Error(e.data.error))
    }
    w.onerror = (e) => {
      if (worker === w) {
        worker = null
        ready = null
      }
      w.terminate()
      for (const p of pending.values()) p.reject(new Error(e.message || 'SQLite worker failed'))
      pending.clear()
    }
    const opening = callOn<OpenResult>(w, { op: 'open', name }).catch((err) => {
      if (worker === w) {
        worker = null
        ready = null
      }
      w.terminate()
      throw err
    })
    ready = opening
    return opening
  }

  const call = async <T>(body: Body): Promise<T> => {
    if (closed) throw new Error('SQLite driver is closed')
    if (!worker || !ready) {
      await startWorker()
    } else {
      await ready
    }
    if (!worker) throw new Error('SQLite worker unavailable')
    return callOn<T>(worker, body)
  }

  const opened = await startWorker()
  return createSqlDriver(
    {
      execute: (sql, params) => call<number>({ op: 'execute', sql, params: params as SqlValue[] }),
      query: (sql, params) => call<SqlRow[]>({ op: 'query', sql, params: params as SqlValue[] }),
      close: async () => {
        closed = true
        const w = worker
        worker = null
        ready = null
        if (w) {
          await callOn(w, { op: 'close' }).catch(() => undefined)
          w.terminate()
        }
      },
    },
    { persistent: opened.persistent, detail: opened.detail },
  )
}
