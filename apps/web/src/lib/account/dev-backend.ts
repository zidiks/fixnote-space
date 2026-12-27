import {
  AGENT_MARKER,
  CALL_MARKER,
  EDIT_MARKER,
  EXPANSION_MARKER,
  LINK_MARKER,
  SUMMARY_MARKER,
  TIDY_MARKER,
} from '@fixnote/ai'
import {
  type InboxItem,
  type PushResult,
  type RemoteFolder,
  type RemoteFolderOrder,
  type RemoteFolderOrderWrite,
  type RemoteFolderWrite,
  type RemoteLinkFolder,
  type RemoteLinkFolderItem,
  type RemoteLinkFolderItemWrite,
  type RemoteLinkFolderWrite,
  type RemoteNote,
  type RemoteNoteRevision,
  type RemoteNoteWrite,
  type SyncRemote,
  sealToPublicKey,
} from '@fixnote/core'
import { broadcastChannelTransport } from '../collab/transport'
import { devRemoteMcp } from '../remote-mcp/dev'
import { devRegisterUser, devSharedChanges, devSharedRemote } from '../shared/dev-remote'
import type {
  AccountBackend,
  CaptureLink,
  PairingRequest,
  Session,
  ShareRow,
  UserKeysRow,
} from './backend'
import {
  devAiRecord,
  devAiRefusal,
  devBilling,
  devCheckout,
  devIsPro,
  devMyPlan,
  devRequirePro,
  devStartTrial,
} from './dev-plan'

/**
 * Development-only stand-in for Supabase, enabled with `?dev-backend` in `pnpm dev`. The "server"
 * lives in localStorage, which all tabs share, so two tabs behave like two devices. The sign-in
 * code is always 123456. Never included in production builds.
 */
const KEY = 'fixnote.dev-server'

interface ServerState {
  seq: number
  notes: Record<string, RemoteNote>
  folders: Record<string, RemoteFolder>
  linkFolders?: Record<string, RemoteLinkFolder>
  linkFolderItems?: Record<string, RemoteLinkFolderItem>
  folderOrder?: Record<string, RemoteFolderOrder>
  revisions?: Record<string, RemoteNoteRevision[]>
  keys: Record<string, UserKeysRow>
  session: Session | null
}

const load = (): ServerState =>
  JSON.parse(
    localStorage.getItem(KEY) ?? '{"seq":0,"notes":{},"folders":{},"keys":{},"session":null}',
  )
const save = (s: ServerState) => {
  localStorage.setItem(KEY, JSON.stringify(s))
  channel.postMessage('changed')
}
const channel = new BroadcastChannel(KEY)
const userIdFor = (email: string) =>
  `00000000-0000-4000-8000-${email.length.toString(16).padStart(12, '0')}`

// ── Fake Telegram bot ────────────────────────────────────────────────────────
// In the dev console: __devTelegram.start(code) links a chat as the bot would after /start;
// __devTelegram.send({ kind: 'text', text: '…' }) seals a message to the account like the bot.

const CAPTURE = 'fixnote.dev-capture'
interface CaptureState {
  codes: Record<string, string>
  links: (CaptureLink & { userId: string })[]
  inbox: (InboxItem & { userId: string })[]
  /** Browser extensions asking to connect (`__devCapture.extensionRequest()`). */
  requests?: Record<string, { label: string; code: string; status: string; userId?: string }>
}
const loadCapture = (): CaptureState =>
  JSON.parse(localStorage.getItem(CAPTURE) ?? '{"codes":{},"links":[],"inbox":[]}')
const saveCapture = (c: CaptureState) => {
  localStorage.setItem(CAPTURE, JSON.stringify(c))
  channel.postMessage('changed')
}

// ── Device pairing requests (shared by tabs, like the rest of the fake server) ──
const PAIRINGS = 'fixnote.dev-pairings'
type DevPairing = PairingRequest & {
  userId: string
  sealedSecret: string | null
  expiresAt: number
}
const loadPairings = (): DevPairing[] => JSON.parse(localStorage.getItem(PAIRINGS) ?? '[]')
const savePairings = (p: DevPairing[]) => {
  localStorage.setItem(PAIRINGS, JSON.stringify(p))
  channel.postMessage('changed')
}

// ── Shared links (readable by any tab, like a public link) ──
const SHARES = 'fixnote.dev-shares'
type DevShare = ShareRow & { userId: string; payload: string }
const loadShares = (): DevShare[] => JSON.parse(localStorage.getItem(SHARES) ?? '[]')
const saveShares = (all: DevShare[]) => localStorage.setItem(SHARES, JSON.stringify(all))
const signedIn = () => {
  const userId = load().session?.userId
  if (!userId) throw new Error('not authenticated')
  return userId
}

/** BroadcastChannel skips the tab that posts, so the fake bot also wakes this tab directly. */
const localListeners = new Set<() => void>()

/**
 * Any capture channel: `channel` is 'telegram' (default), 'discord' or 'extension'.
 * `__devCapture.send({ kind: 'link', url, title, text }, 'extension')` is a page from the browser.
 */
const devCapture = {
  /** Without a code: the one the app just created, as if the user pressed Start / Connect. */
  start(code?: string, label = '@dev_user', channel = 'telegram') {
    const c = loadCapture()
    const pending = code ?? Object.keys(c.codes)[0] ?? ''
    const userId = c.codes[pending]
    if (!userId) return 'bad code'
    delete c.codes[pending]
    const externalId = channel === 'telegram' ? 'dev-chat' : `dev-${channel}`
    c.links = c.links.filter((l) => l.externalId !== externalId)
    c.links.push({ channel, externalId, label, createdAt: new Date().toISOString(), userId })
    saveCapture(c)
    return 'linked'
  },
  send(payload: Record<string, unknown>, channel = 'telegram') {
    if (!devIsPro()) return 'needs pro'
    const c = loadCapture()
    const link = c.links.find((l) => l.channel === channel)
    const key = link && load().keys[link.userId]
    if (!link || !key) return 'not linked'
    const sealed = sealToPublicKey(
      key.publicKey,
      JSON.stringify({ v: 1, receivedAt: Date.now(), ...payload }),
    )
    c.inbox.push({ id: crypto.randomUUID(), channel, sealed, userId: link.userId })
    saveCapture(c)
    for (const l of localListeners) l()
    return 'queued'
  },
  /**
   * The extension's "Connect": a request, as capture-extension /request makes it. Open
   * `?dev-backend&extension=<id>` (or this tab gets it now) to see the app's dialog; once it is
   * approved, the browser is linked like after /poll.
   */
  extensionRequest(label = 'Chrome · Windows', open = true) {
    const c = loadCapture()
    const id = crypto.randomUUID()
    c.requests = { ...c.requests, [id]: { label, code: 'K7QM', status: 'pending' } }
    saveCapture(c)
    if (open) void import('../extension-connect').then((m) => m.askExtension(id))
    return id
  },
}
const devTelegram = {
  start: (code?: string, label?: string) => devCapture.start(code, label),
  send: (payload: Record<string, unknown>) => devCapture.send(payload),
}
Object.assign(window, { __devTelegram: devTelegram, __devCapture: devCapture })

function write<T extends { version: number; seq: number }>(
  table: 'notes' | 'folders',
  row: { id: string },
  base: number,
): PushResult<T> {
  const s = load()
  const current = s[table][row.id] as unknown as T | undefined
  if ((current?.version ?? 0) !== base && current) return { ok: false, current }
  const next = { ...row, version: base + 1, seq: ++s.seq }
  ;(s[table] as Record<string, unknown>)[row.id] = next
  save(s)
  return { ok: true, version: next.version, seq: next.seq }
}

const read = <T extends { seq: number }>(rows: Record<string, T>, after: number, limit: number) =>
  Object.values(rows)
    .filter((r) => r.seq > after)
    .sort((a, b) => a.seq - b.seq)
    .slice(0, limit)

const remote: SyncRemote = {
  pullNotes: async (after, limit) => read(load().notes, after, limit),
  pullFolders: async (after, limit) => read(load().folders, after, limit),
  // Pushing needs Pro, like the real server's triggers; pulling never does.
  pushNote: async (row: RemoteNoteWrite, base) => {
    devRequirePro()
    return write<RemoteNote>('notes', row, base)
  },
  pushFolder: async (row: RemoteFolderWrite, base) => {
    devRequirePro()
    return write<RemoteFolder>('folders', row, base)
  },
  pullLinkFolders: async (after, limit) => read(load().linkFolders ?? {}, after, limit),
  pushLinkFolder: async (row: RemoteLinkFolderWrite, base) => {
    devRequirePro()
    const s = load()
    const map = s.linkFolders ?? {}
    const current = map[row.id]
    if ((current?.version ?? 0) !== base && current) return { ok: false, current }
    const next: RemoteLinkFolder = { ...row, version: base + 1, seq: ++s.seq }
    map[row.id] = next
    s.linkFolders = map
    save(s)
    return { ok: true, version: next.version, seq: next.seq }
  },
  pullLinkFolderItems: async (after, limit) => read(load().linkFolderItems ?? {}, after, limit),
  pushLinkFolderItem: async (row: RemoteLinkFolderItemWrite, base) => {
    devRequirePro()
    const s = load()
    const map = s.linkFolderItems ?? {}
    const current = map[row.noteId]
    if ((current?.version ?? 0) !== base && current) return { ok: false, current }
    const next: RemoteLinkFolderItem = { ...row, version: base + 1, seq: ++s.seq }
    map[row.noteId] = next
    s.linkFolderItems = map
    save(s)
    return { ok: true, version: next.version, seq: next.seq }
  },
  pullFolderOrder: async (after, limit) => read(load().folderOrder ?? {}, after, limit),
  pushFolderOrder: async (row: RemoteFolderOrderWrite, base) => {
    devRequirePro()
    const s = load()
    const map = s.folderOrder ?? {}
    const current = map[row.folderKey]
    if ((current?.version ?? 0) !== base && current) return { ok: false, current }
    const next: RemoteFolderOrder = { ...row, version: base + 1, seq: ++s.seq }
    map[row.folderKey] = next
    s.folderOrder = map
    save(s)
    return { ok: true, version: next.version, seq: next.seq }
  },
  pushRevision: async (row: RemoteNoteRevision) => {
    devRequirePro()
    const s = load()
    const map = s.revisions ?? {}
    const list = map[row.noteId] ?? []
    const idx = list.findIndex((r) => r.id === row.id)
    if (idx >= 0) list[idx] = row
    else list.push(row)
    list.sort((a, b) => b.createdAt - a.createdAt)
    map[row.noteId] = list.slice(0, 50)
    s.revisions = map
    save(s)
  },
  pullRevisions: async (noteId: string, limit = 50) => {
    const s = load()
    return (s.revisions?.[noteId] ?? []).slice(0, limit)
  },
}

/**
 * Stand-in for DeepSeek: answers from the first note fragment in the prompt, cites it, and streams
 * the text word by word like a real model.
 */
// A tiny stand-in for the model's multilingual knowledge in query expansion.
const DEV_SYNONYMS: Record<string, string[]> = {
  розыгрыш: ['giveaway', 'sorteo', 'raffle'],
  гивевей: ['giveaway', 'розыгрыш'],
  giveaway: ['розыгрыш', 'гивевей', 'sorteo'],
  телега: ['telegram'],
  покупки: ['shopping', 'compras'],
}

/**
 * The search plan for a message: keywords from the synonyms above; a short follow-up ("а что ещё?")
 * is resolved with the last question of the conversation, and "shorter", "translate" need no search.
 */
function devKeywords(prompt: string): string {
  const question = prompt.match(/Latest message: ([\s\S]*)$/)?.[1]?.trim() ?? prompt
  const lastUser = [...prompt.matchAll(/^User: (.*)$/gm)].at(-1)?.[1]?.trim()
  const short = question.split(/\s+/).length <= 4
  const query = short && lastUser ? `${lastUser} — ${question}` : question
  const search = !/^(короче|сократи|переведи|спасибо|shorter|translate|thanks)/i.test(question)
  const words = query.toLowerCase().split(/[^\p{L}\p{N}]+/u)
  const keywords = words.flatMap((w) =>
    Object.entries(DEV_SYNONYMS)
      .filter(([k]) => w.startsWith(k.slice(0, Math.max(4, k.length - 2))))
      .flatMap(([, v]) => v),
  )
  return JSON.stringify({ query, keywords: [...new Set(keywords)], search })
}

/** A summary in the shape the real prompt asks for, from the questions it was given. */
function devSummary(prompt: string): string {
  const previous = prompt.match(/^Summary so far:\n([\s\S]*?)\n\nConversation:/m)?.[1] ?? ''
  const asked = [...prompt.matchAll(/^User: (.*)$/gm)].map((m) => m[1]).join('; ')
  const before = previous.match(/## Goal\n([^\n]*)/)?.[1]
  return `## Goal\n${[before, asked].filter(Boolean).join('; ')}\n## Open questions\nNone.`
}

/** Predictable stand-ins for AI edits, enough to see the diff and accept flow. */
function devEdit(prompt: string): string {
  const task = prompt.match(/^Task: (.*)$/m)?.[1] ?? ''
  const text = prompt.match(/<<<\n([\s\S]*)\n>>>/)?.[1] ?? ''
  const items = text
    .split(/[,;.\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (task.startsWith('Make the fragment shorter')) return items[0] ?? text
  if (task.startsWith('Fix spelling'))
    return text.replace(/\s+/g, ' ').replace(/^./, (c) => c.toUpperCase())
  if (task.startsWith('This is a raw dump'))
    return `# ${items[0] ?? 'Note'}\n\n${items
      .slice(1)
      .map((s) => `- ${s}`)
      .join('\n')}`
  if (task.startsWith('Reformat') || task.startsWith('Do what the user asks'))
    return items.map((s) => `- ${s}`).join('\n')
  return text.replace(/(^|\s)очень\s+/giu, '$1').replace(/^./, (c) => c.toUpperCase())
}

/** Plausible tidy proposals from the prompt's note list: a folder, titles. */
function devTidy(prompt: string): string {
  const folders = [...(prompt.split('\n\nNotes:')[0] ?? '').matchAll(/^\[(\d+)\] (.+)$/gm)]
  const notes = (prompt.split('Notes:\n\n')[1] ?? '').split('\n\n').map((block) => {
    const [head = '', ...rest] = block.split('\n')
    const m = head.match(/^\[(\d+)\] (.*)$/)
    return {
      ref: Number(m?.[1]),
      title: m?.[2] ?? '',
      noFolder: rest.some((l) => l.trim() === 'no folder'),
      needsTitle: rest.some((l) => l.trim() === 'needs title'),
    }
  })
  const moves = notes
    .filter((n) => n.noFolder)
    .map((n) =>
      folders[0]
        ? { note: n.ref, folder: Number(folders[0][1]) }
        : { note: n.ref, newFolder: 'Разное' },
    )
  const titles = notes
    .filter((n) => n.needsTitle)
    .map((n) => ({
      note: n.ref,
      title: n.title.split(/\s+/).slice(0, 3).join(' ').replace(/[,.]$/, ''),
    }))
  return JSON.stringify({ moves, titles })
}

interface DevMessage {
  role: string
  content: string | null
}

type DevCall = { name: string; args: Record<string, unknown> }

/**
 * The agent's moves, from the message: "create a note: …", "create 6 notes", "delete …" and
 * "add to …: …" (about the first fragment); after tool results, a short report of them.
 */
function devAgent(messages: DevMessage[]): { text: string } | { calls: DevCall[] } {
  const last = messages.at(-1)
  if (last?.role === 'tool') {
    const results = []
    for (let i = messages.length - 1; messages[i]?.role === 'tool'; i--) {
      results.unshift(messages[i]?.content ?? '')
    }
    return { text: `Done. ${results.map((r) => r.split('\n')[0]).join(' ')}` }
  }
  const prompt = last?.content ?? ''
  const message = prompt.match(/Message: ([\s\S]*)$/)?.[1]?.trim() ?? ''
  const rest = message.includes(':') ? message.slice(message.indexOf(':') + 1).trim() : ''
  const first = prompt.match(/\[1\] "[^"]*" \(id: ([^,]+),/)?.[1]
  const remember = message.match(/^(?:запомни|remember)[,:]?\s+(?:что\s+|that\s+)?(.+)$/i)
  if (remember?.[1]) {
    return { calls: [{ name: 'remember', args: { fact: remember[1] } }] }
  }
  const many = message.match(/(?:создай|create)\s+(\d+)/i)
  if (many) {
    const n = Math.min(Number(many[1]), 12)
    return {
      calls: Array.from({ length: n }, (_, i) => ({
        name: 'create_note',
        args: { content: `# Заметка ${i + 1}` },
      })),
    }
  }
  if (/^(создай|create)/i.test(message)) {
    return { calls: [{ name: 'create_note', args: { content: `# ${rest || message}` } }] }
  }
  if (/^(удали|delete)/i.test(message) && first) {
    return { calls: [{ name: 'delete_note', args: { id: first } }] }
  }
  if (/^(добавь|допиши|append|add)/i.test(message) && first) {
    return { calls: [{ name: 'append_to_note', args: { id: first, content: rest || message } }] }
  }
  const found = prompt.match(/\[1\] "([^"]*)"[^\n]*\n([^\n]+)/)
  return {
    text: found
      ? `From your note "${found[1]}": ${found[2]} [1]`
      : "I couldn't find this in your notes. Try other words.",
  }
}

/** A call write-up with no decisions: the note should have no empty "Decisions" section. */
const DEV_CALL = JSON.stringify({
  summary: 'Обсудили покупки на выходные и звонок маме.',
  topics: [
    { title: 'Покупки', points: ['Молоко закончилось', 'Хлеб взять в пекарне у дома'] },
    { title: 'Мама', points: ['День рождения в субботу, подарок пока не выбран'] },
  ],
  decisions: [],
  tasks: ['Я: купить молоко и хлеб', 'Я: позвонить маме в пятницу'],
  questions: ['Что подарить маме?'],
})

/**
 * Link placement: a folder whose name the page mentions, else a new topic from the site
 * ("youtube.com" → "Youtube").
 */
function devLinkPlace(prompt: string): string {
  const page = prompt.split('\nPage:\n')[1]?.toLocaleLowerCase() ?? ''
  for (const m of prompt.matchAll(/^\[(\d+)\] (.+)$/gm)) {
    const name = (m[2] ?? '').split(' / ').at(-1)?.toLocaleLowerCase() ?? ''
    if (name && page.includes(name)) return JSON.stringify({ folder: Number(m[1]) })
  }
  const site = page.match(/\(([^)]+)\)/)?.[1]?.split('.')[0] ?? 'reading'
  return JSON.stringify({ newFolder: site.charAt(0).toUpperCase() + site.slice(1) })
}

const devLlm: typeof fetch = async (_url, init) => {
  const refusal = devAiRefusal()
  if (refusal) return refusal
  const body = JSON.parse(String(init?.body)) as { messages: DevMessage[]; tools?: unknown[] }
  const prompt = body.messages.at(-1)?.content ?? ''
  const system = body.messages[0]?.content ?? ''
  const expansion = system.includes(EXPANSION_MARKER)
  const edit = system.includes(EDIT_MARKER)
  const tidy = system.includes(TIDY_MARKER)
  const summary = system.includes(SUMMARY_MARKER)
  const call = system.includes(CALL_MARKER)
  const link = system.includes(LINK_MARKER)
  const agent = system.includes(AGENT_MARKER) ? devAgent(body.messages) : null
  const calls = agent && 'calls' in agent && body.tools?.length ? agent.calls : []
  const first = prompt.match(/\[1\] "([^"]*)"[^\n]*\n([^\n]+)/)
  const answer = calls.length
    ? ''
    : agent && 'text' in agent
      ? agent.text
      : link
        ? devLinkPlace(prompt)
        : call
          ? DEV_CALL
          : summary
            ? devSummary(prompt)
            : tidy
              ? devTidy(prompt)
              : expansion
                ? devKeywords(prompt)
                : edit
                  ? devEdit(prompt)
                  : first
                    ? `From your note "${first[1]}": ${first[2]} [1]`
                    : "I couldn't find this in your notes. Try other words."
  const words =
    expansion || tidy || call || link ? [answer] : answer.split(/(?<= )/).filter(Boolean)
  // What llm-proxy charges: about 3 characters per token, question and answer.
  devAiRecord(
    Math.ceil((String(init?.body).length + answer.length) / 3),
    body.messages.at(-1)?.role === 'tool' ? 0 : 1,
  )
  const send = (controller: ReadableStreamDefaultController<Uint8Array>, chunk: object) =>
    controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk)}\n\n`))
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const w of words) {
        if (init?.signal?.aborted) break
        await new Promise((r) => setTimeout(r, 40))
        send(controller, { choices: [{ delta: { content: w } }] })
      }
      if (calls.length) {
        await new Promise((r) => setTimeout(r, 300))
        send(controller, {
          choices: [
            {
              delta: {
                tool_calls: calls.map((c, index) => ({
                  index,
                  id: `dev_${Date.now()}_${index}`,
                  type: 'function',
                  function: { name: c.name, arguments: JSON.stringify(c.args) },
                })),
              },
            },
          ],
        })
      }
      controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'))
      controller.close()
    },
  })
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
}

export const devBackend: AccountBackend = {
  getSession: async () => load().session,
  sendCode: async () => undefined,
  verifyCode: async (email, code) => {
    if (code !== '123456') throw new Error('Invalid code')
    const s = load()
    s.session = { userId: userIdFor(email), email }
    save(s)
    return s.session
  },
  sendCheckCode: async () => undefined,
  checkCode: async (_email, code) => code === '123456',
  // No payment page on the fake server: "paying" starts the trial, or Pro after one.
  checkout: async (plan) => {
    signedIn()
    devCheckout(plan)
    return null
  },
  billing: devBilling,
  startTrial: async () => {
    signedIn()
    devStartTrial()
  },
  plan: async () => {
    const userId = signedIn()
    let used = 0
    const prefix = `fixnote.dev-attachment.${userId}.`
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith(prefix))
        used += Math.floor(((localStorage.getItem(key) ?? '').length * 3) / 4)
    }
    const notes = Object.values(load().notes).filter((n) => n.deletedAt === null).length
    return devMyPlan(used, notes)
  },
  signOut: async () => {
    const s = load()
    s.session = null
    save(s)
  },
  getUserKeys: async () => {
    const s = load()
    const row = s.session ? (s.keys[s.session.userId] ?? null) : null
    // Accounts made before shared notes existed become findable by email too.
    if (s.session && row) devRegisterUser(s.session.userId, s.session.email, row.publicKey)
    return row
  },
  createUserKeys: async (row) => {
    const s = load()
    if (!s.session) throw new Error('not authenticated')
    s.keys[s.session.userId] = row
    save(s)
    devRegisterUser(s.session.userId, s.session.email, row.publicKey)
  },
  remote,
  // Encrypted files in localStorage (base64), shared by tabs like the rest of the fake server.
  attachments: (userId) => {
    const key = (id: string) => `fixnote.dev-attachment.${userId}.${id}`
    return {
      upload: async (id, blob) => {
        devRequirePro()
        let bin = ''
        for (const b of blob) bin += String.fromCharCode(b)
        localStorage.setItem(key(id), btoa(bin))
      },
      download: async (id) => {
        const b64 = localStorage.getItem(key(id))
        return b64 ? Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) : null
      },
    }
  },
  chatTransport: async () =>
    load().session ? { url: 'dev://llm', headers: {}, fetch: devLlm } : null,
  inbox: () => ({
    list: async () => {
      const userId = load().session?.userId
      return loadCapture()
        .inbox.filter((i) => i.userId === userId)
        .map(({ id, channel: ch, sealed }) => ({ id, channel: ch, sealed }))
    },
    remove: async (id) => {
      const c = loadCapture()
      c.inbox = c.inbox.filter((i) => i.id !== id)
      saveCapture(c)
    },
  }),
  createCaptureCode: async () => {
    const userId = load().session?.userId
    if (!userId) throw new Error('not authenticated')
    const c = loadCapture()
    const code = crypto.randomUUID().slice(0, 8)
    c.codes = { [code]: userId }
    saveCapture(c)
    return code
  },
  captureLinks: async () => {
    const userId = load().session?.userId
    return loadCapture()
      .links.filter((l) => l.userId === userId)
      .map(({ userId: _u, ...l }) => l)
  },
  unlinkCapture: async (link) => {
    const c = loadCapture()
    c.links = c.links.filter((l) => l.externalId !== link.externalId)
    saveCapture(c)
  },
  extensionRequest: async (id) => {
    const r = loadCapture().requests?.[id]
    return r && r.status === 'pending' ? { label: r.label, code: r.code } : null
  },
  answerExtensionRequest: async (id, allow) => {
    const userId = load().session?.userId
    if (!userId) throw new Error('not authenticated')
    const c = loadCapture()
    const r = c.requests?.[id]
    if (r?.status !== 'pending') return false
    r.status = allow ? 'approved' : 'denied'
    if (allow) {
      // What /poll does next: the browser's link.
      c.links.push({
        channel: 'extension',
        externalId: `dev-extension-${id.slice(0, 8)}`,
        label: r.label,
        createdAt: new Date().toISOString(),
        userId,
      })
    }
    saveCapture(c)
    return true
  },
  createPairing: async (ephemeralKey, deviceLabel) => {
    const userId = load().session?.userId
    if (!userId) throw new Error('not authenticated')
    const id = crypto.randomUUID()
    savePairings([
      ...loadPairings(),
      {
        id,
        userId,
        ephemeralKey,
        deviceLabel,
        createdAt: new Date().toISOString(),
        sealedSecret: null,
        expiresAt: Date.now() + 10 * 60_000,
      },
    ])
    return id
  },
  getPairing: async (id) => {
    const p = loadPairings().find((x) => x.id === id)
    return p ? { sealedSecret: p.sealedSecret } : null
  },
  pendingPairings: async () => {
    const userId = load().session?.userId
    return loadPairings()
      .filter((p) => p.userId === userId && !p.sealedSecret && p.expiresAt > Date.now())
      .map(({ id, ephemeralKey, deviceLabel, createdAt }) => ({
        id,
        ephemeralKey,
        deviceLabel,
        createdAt,
      }))
  },
  approvePairing: async (id, sealedSecret) => {
    const all = loadPairings()
    const p = all.find((x) => x.id === id && !x.sealedSecret)
    if (!p) return false
    p.sealedSecret = sealedSecret
    savePairings(all)
    return true
  },
  deletePairing: async (id) => savePairings(loadPairings().filter((p) => p.id !== id)),
  // Any URL "resolves" to a small page, so link cards can be tried without a network.
  fetchPage: async (url) => {
    if (!load().session) return null
    await new Promise((r) => setTimeout(r, 200))
    const host = new URL(url).hostname.replace(/^www\./, '')
    if (/\.(png|jpe?g|gif|webp)$/i.test(url)) return { url, contentType: 'image/png' }
    return {
      url,
      contentType: 'text/html',
      html: `<head><title>${host}</title><meta property="og:title" content="A page on ${host}"><meta property="og:description" content="What ${host} says about itself, in one or two sentences."><meta property="og:site_name" content="${host}"></head>`,
    }
  },
  shares: {
    list: async () => {
      const userId = signedIn()
      return loadShares()
        .filter((r) => r.userId === userId)
        .map(({ id, noteId, createdAt, updatedAt }) => ({ id, noteId, createdAt, updatedAt }))
    },
    create: async (row) => {
      const userId = signedIn()
      devRequirePro()
      const now = new Date().toISOString()
      saveShares([...loadShares(), { ...row, userId, createdAt: now, updatedAt: now }])
    },
    update: async (id, payload) => {
      const userId = signedIn()
      saveShares(
        loadShares().map((r) =>
          r.id === id && r.userId === userId
            ? { ...r, payload, updatedAt: new Date().toISOString() }
            : r,
        ),
      )
    },
    remove: async (id) => {
      const userId = signedIn()
      saveShares(loadShares().filter((r) => !(r.id === id && r.userId === userId)))
    },
  },
  getShare: async (id) => {
    const row = loadShares().find((r) => r.id === id)
    return row ? { payload: row.payload, updatedAt: row.updatedAt } : null
  },
  collab: (sharedId) => broadcastChannelTransport(sharedId),
  shared: (userId) => devSharedRemote(userId),
  remoteMcp: devRemoteMcp(() => load().session?.email ?? null),
  subscribe: (_userId, onChange, onLive) => {
    onLive?.(true)
    const listener = () => onChange()
    channel.addEventListener('message', listener)
    localListeners.add(listener)
    const stopShared = devSharedChanges(onChange)
    return () => {
      channel.removeEventListener('message', listener)
      localListeners.delete(listener)
      stopShared()
    }
  },
}
