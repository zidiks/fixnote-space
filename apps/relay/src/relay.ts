import { DurableObject } from 'cloudflare:workers'
import {
  isReadCall,
  type McpAccess,
  PING,
  PONG,
  parseScope,
  RELAY_CLOSE,
  RELAY_PROTOCOL,
  type RemoteScope,
} from '@fixnote/core/remote-mcp'
import type { DemoDevice } from './demo'
import {
  type DeviceInfo,
  type DeviceSocket,
  Hub,
  MCP_RATE_LIMIT,
  MCP_RATE_WINDOW_MS,
  newDeviceInfo,
  RateLimiter,
} from './hub'

export interface RelayEnv {
  RELAY: DurableObjectNamespace<UserRelay>
  /** Demo devices of the accounts in `DEMO_ACCOUNTS` (demo.ts). */
  DEMO: DurableObjectNamespace<DemoDevice>
}

/** An AI app connected to the account, as the app lists it. No note content, ever. */
export interface ClientRow {
  id: string
  name: string
  lastUsed: number
}

/** Writes "last used" at most this often per client (rows written are what the plan counts). */
const LAST_USED_EVERY_MS = 5 * 60_000
/** Maximum concurrent device WebSockets per account (oldest are closed when exceeded). */
const MAX_DEVICE_SOCKETS = 10

export interface PreflightResult {
  revoked: boolean
  allowed: boolean
  clientName: string
  access: McpAccess | undefined
}

/**
 * One account's relay (Durable Object named by the user id, SQLite-backed so it runs on the
 * Workers Free plan). Holds its devices' WebSockets with the Hibernation API: an idle connection
 * costs no duration, and keep-alive pings are answered by the runtime without waking it. Its
 * storage keeps only which AI apps connected, when they were last used, which were revoked and
 * which folder and note ids remote apps may see.
 */
export class UserRelay extends DurableObject<RelayEnv> {
  private readonly wrapped = new WeakMap<WebSocket, DeviceSocket>()
  private readonly limiter = new RateLimiter(MCP_RATE_LIMIT, MCP_RATE_WINDOW_MS)
  private revokedCache: Map<string, number> | null = null
  private clientsCache: Map<string, { name: string; lastUsed: number }> | null = null
  private scopeCache: RemoteScope | undefined = undefined
  private accessCache: McpAccess | null | undefined = undefined
  private readonly hub = new Hub(() => this.ctx.getWebSockets().map((ws) => this.wrap(ws)), {
    onScope: (scope) => this.setScope(scope),
    onAccess: (access) => this.setAccess(access),
  })

  constructor(ctx: DurableObjectState, env: RelayEnv) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG))
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', last_used INTEGER NOT NULL DEFAULT 0);
       CREATE TABLE IF NOT EXISTS revoked (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
       CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
    )
  }

  private wrap(ws: WebSocket): DeviceSocket {
    let s = this.wrapped.get(ws)
    if (!s) {
      s = {
        send: (text) => ws.send(text),
        info: () => (ws.deserializeAttachment() as DeviceInfo | null) ?? newDeviceInfo(0, 0),
        setInfo: (info) => ws.serializeAttachment(info),
        close: (code, reason) => {
          try {
            ws.close(code, reason)
          } catch {
            // Already closed.
          }
        },
      }
      this.wrapped.set(ws, s)
    }
    return s
  }

  /** A device connects (the Worker checked its session, plan, and token expiry). */
  private acceptDevice(expiresAt: number): Response {
    const now = Date.now()
    const { 0: client, 1: server } = new WebSocketPair()
    if (!Number.isFinite(expiresAt) || expiresAt <= now) {
      server.accept()
      server.close(RELAY_CLOSE.unauthorized, 'token expired')
      return new Response(null, {
        status: 101,
        webSocket: client,
        headers: { 'Sec-WebSocket-Protocol': RELAY_PROTOCOL },
      })
    }
    const existing = this.ctx.getWebSockets()
    if (existing.length >= MAX_DEVICE_SOCKETS) {
      const oldest = [...existing].sort((a, b) => {
        const ai = (a.deserializeAttachment() as DeviceInfo | null)?.connectedAt ?? 0
        const bi = (b.deserializeAttachment() as DeviceInfo | null)?.connectedAt ?? 0
        return ai - bi
      })
      for (const ws of oldest.slice(0, existing.length - MAX_DEVICE_SOCKETS + 1)) {
        this.hub.onClose(this.wrap(ws))
        try {
          ws.close(1008, 'too many connections')
        } catch {
          // Already closed.
        }
      }
    }
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment(newDeviceInfo(now, expiresAt))
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { 'Sec-WebSocket-Protocol': RELAY_PROTOCOL },
    })
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const exp = Number(new URL(request.url).searchParams.get('exp'))
      return this.acceptDevice(exp)
    }
    return new Response('Not found', { status: 404 })
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message === 'string') this.hub.onMessage(this.wrap(ws), message)
  }

  override webSocketClose(ws: WebSocket, code: number) {
    this.hub.onClose(this.wrap(ws))
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye')
    } catch {
      // Already closed.
    }
  }

  override webSocketError(ws: WebSocket) {
    this.hub.onClose(this.wrap(ws))
  }

  private getRevoked(): Map<string, number> {
    if (!this.revokedCache) {
      const rows = this.ctx.storage.sql
        .exec<{ id: string; at: number }>('SELECT id, at FROM revoked')
        .toArray()
      this.revokedCache = new Map(rows.map((r) => [r.id, r.at]))
    }
    return this.revokedCache
  }

  private getClients(): Map<string, { name: string; lastUsed: number }> {
    if (!this.clientsCache) {
      const rows = this.ctx.storage.sql
        .exec<{ id: string; name: string; last_used: number }>(
          'SELECT id, name, last_used FROM clients',
        )
        .toArray()
      this.clientsCache = new Map(rows.map((r) => [r.id, { name: r.name, lastUsed: r.last_used }]))
    }
    return this.clientsCache
  }

  /** Per-user rate limit for POST /mcp (sliding window in DO memory). */
  allowRequest(cost = 1): boolean {
    return this.limiter.allow(Date.now(), cost)
  }

  /** Whether a client's token predates its revocation (then it must sign in again). */
  revokedSince(clientId: string, issuedAt: number): boolean {
    const at = this.getRevoked().get(clientId)
    return at !== undefined && issuedAt <= at
  }

  /** Combined preflight for POST /mcp: revocation check, rate limit, client lookup, and access level. */
  preflight(clientId: string, issuedAt: number, cost = 1): PreflightResult {
    if (this.revokedSince(clientId, issuedAt)) {
      return { revoked: true, allowed: false, clientName: '', access: undefined }
    }
    if (!this.allowRequest(cost)) {
      return { revoked: false, allowed: false, clientName: '', access: undefined }
    }
    const clientName = this.getClients().get(clientId)?.name ?? ''
    return { revoked: false, allowed: true, clientName, access: this.access() }
  }

  /** `initialize`: remember the client's name for the app and the device's log. */
  hello(clientId: string, name: string) {
    const clients = this.getClients()
    const existing = clients.get(clientId)
    if (existing && existing.name === name) return
    this.ctx.storage.sql.exec(
      `INSERT INTO clients (id, name) VALUES (?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name WHERE clients.name <> excluded.name`,
      clientId,
      name,
    )
    clients.set(clientId, { name, lastUsed: existing?.lastUsed ?? 0 })
  }

  /**
   * Runs a tool on the newest device of the account; for a demo account (`demo` = its user id)
   * with no device online, on its demo device.
   */
  async call(
    clientId: string,
    tool: string,
    args: Record<string, unknown>,
    demo: string | null = null,
  ) {
    const now = Date.now()
    const clients = this.getClients()
    const row = clients.get(clientId)
    if (!row || now - row.lastUsed > LAST_USED_EVERY_MS) {
      this.ctx.storage.sql.exec(
        `INSERT INTO clients (id, last_used) VALUES (?, ?)
         ON CONFLICT (id) DO UPDATE SET last_used = excluded.last_used`,
        clientId,
        now,
      )
      clients.set(clientId, { name: row?.name ?? '', lastUsed: now })
    }
    const client = { id: clientId, name: row?.name ?? '' }
    if (demo && !this.hub.devices().some((d) => d.serving)) {
      const device = this.env.DEMO.get(this.env.DEMO.idFromName(demo))
      return device.run({
        type: 'call',
        id: crypto.randomUUID(),
        client,
        tool,
        args,
        scope: this.scope(),
      })
    }
    return this.hub.call(client, tool, args, {
      scope: this.scope(),
      retry: isReadCall(tool, args),
    })
  }

  /**
   * Which notes remote apps may see (ids only), as last set on one of the account's devices; null =
   * everything. The device that answers applies its own settings on top.
   */
  private scope(): RemoteScope {
    if (this.scopeCache !== undefined) return this.scopeCache
    const row = this.ctx.storage.sql
      .exec<{ value: string }>("SELECT value FROM settings WHERE key = 'scope'")
      .toArray()[0]
    if (!row) {
      this.scopeCache = null
      return null
    }
    try {
      this.scopeCache = parseScope(JSON.parse(row.value))
    } catch {
      this.scopeCache = null
    }
    return this.scopeCache
  }

  private setScope(scope: RemoteScope) {
    if (scope) {
      this.ctx.storage.sql.exec(
        `INSERT INTO settings (key, value) VALUES ('scope', ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE settings.value <> excluded.value`,
        JSON.stringify(scope),
      )
    } else {
      this.ctx.storage.sql.exec("DELETE FROM settings WHERE key = 'scope'")
    }
    this.scopeCache = scope
  }

  /** Access level for filtering `tools/list`: online top device first, else last saved value. */
  access(): McpAccess | undefined {
    const live = this.hub.access()
    if (live) return live
    if (this.accessCache !== undefined) return this.accessCache ?? undefined
    const row = this.ctx.storage.sql
      .exec<{ value: string }>("SELECT value FROM settings WHERE key = 'access'")
      .toArray()[0]
    const v = row?.value
    this.accessCache = v === 'off' || v === 'read' || v === 'write' || v === 'full' ? v : null
    return this.accessCache ?? undefined
  }

  private setAccess(access: McpAccess) {
    if (this.accessCache === access) return
    this.ctx.storage.sql.exec(
      `INSERT INTO settings (key, value) VALUES ('access', ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE settings.value <> excluded.value`,
      access,
    )
    this.accessCache = access
  }

  /** For the app's settings: connected apps and the devices online now. */
  overview(): { clients: ClientRow[]; devices: DeviceInfo[]; scoped: boolean } {
    const clients = [...this.getClients().entries()]
      .map(([id, c]) => ({ id, name: c.name, lastUsed: c.lastUsed }))
      .sort((a, b) => b.lastUsed - a.lastUsed)
    return { clients, devices: this.hub.devices(), scoped: this.scope() !== null }
  }

  /**
   * The app revoked a client's grant (Supabase `revokeGrant`): tokens it already holds stop here
   * right away instead of at their expiry.
   */
  revoke(clientId: string) {
    const at = Math.floor(Date.now() / 1000)
    this.ctx.storage.sql.exec(
      'INSERT INTO revoked (id, at) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at',
      clientId,
      at,
    )
    this.ctx.storage.sql.exec('DELETE FROM clients WHERE id = ?', clientId)
    this.getRevoked().set(clientId, at)
    this.getClients().delete(clientId)
  }
}
