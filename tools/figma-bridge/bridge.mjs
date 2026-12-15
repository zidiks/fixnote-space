#!/usr/bin/env node
/**
 * Figma Bridge: read and write the Figma file open on this computer, with no API token and no rate
 * limits. A small plugin (./plugin, imported once into Figma desktop) asks this bridge for jobs and
 * runs them through the Plugin API; the commands below (or the MCP tools of `mcp`) queue the jobs.
 * Writing: variables, styles and layers from JSON specs, upserted by key; `push-kit` builds the
 * Fixnote UI kit from the repository (kit.mjs). `node bridge.mjs help` lists every command.
 *
 *   node bridge.mjs serve                 keep running in a terminal (localhost:7331 only)
 *   node bridge.mjs mcp                   MCP server on stdio; starts the bridge when none runs
 *   node bridge.mjs info                  file, page and selection the plugin sees
 *   node bridge.mjs tree [ids] [--depth 2]
 *   node bridge.mjs nodes [ids] [--depth N]
 *   node bridge.mjs render [ids] [--format png|jpg|svg|pdf] [--scale 2]
 *   node bridge.mjs originals [ids]       photos as they were uploaded (image fills)
 *   node bridge.mjs find <text>           layers on the current page by name or text
 *
 * Ids: 279:51, 279-51 or a whole Figma link with ?node-id=…; none means the current selection.
 * Files go to --out (default ./.figma). The plugin's "Send selection" button drops files into
 * <out>/inbox/ of the running bridge. No dependencies: Node 18 or newer.
 *
 * `node pack.mjs` packs this file with the plugin for other people (no kit there: kit.mjs needs the
 * repository); `install` copies them to ~/Figma Bridge and adds the MCP server to Claude Code/Cursor.
 */
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const VERSION = '2.3.0' // pack.mjs reads it for the archive and the .mcpb manifest
const HERE = dirname(fileURLToPath(import.meta.url))
/** The Fixnote UI kit: only inside the repository (kit.mjs reads its sources), none when packed. */
const kit = existsSync(join(HERE, 'kit.mjs'))
  ? await import('./kit.mjs').then((m) => (m.KIT_READY ? m : null))
  : null
const PORT = 7331 // plugin/manifest.json allows exactly this one
const URL_BASE = `http://127.0.0.1:${PORT}`
const JOB_TIMEOUT = 180_000

/** Stops with a message (thrown: Node on Windows can crash on process.exit mid-request). */
class Stop extends Error {}
const fail = (message) => {
  throw new Stop(message)
}

function parse(argv) {
  const flags = {}
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) flags[a.slice(2)] = argv[i + 1]?.startsWith('--') ? true : argv[++i]
    else rest.push(a)
  }
  return { flags, rest }
}

/** 279:51, 279-51, I12:3;4:5, or a Figma link with node-id. */
function toId(raw) {
  const fromUrl = /node-id=([^&#]+)/.exec(raw)
  const id = decodeURIComponent(fromUrl ? fromUrl[1] : raw)
  return /^I?\d+[-:]\d+/.test(id)
    ? id.replace(/^(I?\d+)-(\d+)/, '$1:$2')
    : fail(`Not a layer id: ${raw}`)
}

function save(out, files) {
  mkdirSync(out, { recursive: true })
  const paths = []
  for (const f of files) {
    const path = join(out, f.name)
    writeFileSync(path, f.base64 ? Buffer.from(f.base64, 'base64') : f.text)
    paths.push(path)
  }
  return paths
}

/** Extracts a Figma fileKey from a Figma URL (design/file/board), or null. */
function extractFileKey(raw) {
  if (typeof raw !== 'string') return null
  const m = /figma\.com\/(?:file|design|board)\/([a-zA-Z0-9]+)/.exec(raw)
  return m ? m[1] : null
}

/** When no `file` is given, infer a target fileKey if any layer id is a full Figma URL. */
function fileKeyFromIds(rawIds) {
  if (!Array.isArray(rawIds)) return undefined
  for (const raw of rawIds) {
    const key = extractFileKey(raw)
    if (key) return key
  }
  return undefined
}

function formatClientLine(c) {
  const name = c.file || '(unnamed)'
  const page = c.page ? ` (page: ${c.page})` : ''
  const sel = c.selection ? ` · ${c.selection} selected` : ''
  return `  - [${c.id}] "${name}"${page}${sel}`
}

// ---------------------------------------------------------------------------------------------
// The bridge: per-tab queues between commands and each open Figma plugin window.

/** Bridge messages: stderr while stdout carries MCP. */
let say = (...a) => console.log(...a)

function serve(out) {
  /** @type {Map<string, {id: string, file: string, fileKey: string | null, page: string, selection: number, seen: number, queue: any[], poller: {send: (job: any) => void, close: () => void} | null}>} */
  const clients = new Map()
  const pending = new Map()
  let next = 1

  const send = (res, code, body, type = 'application/json') => {
    res.writeHead(code, {
      'content-type': type,
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type',
      'access-control-allow-private-network': 'true',
    })
    res.end(typeof body === 'string' ? body : JSON.stringify(body))
  }
  const body = (req) =>
    new Promise((ok, no) => {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        try {
          ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {})
        } catch (e) {
          no(e)
        }
      })
      req.on('error', no)
    })

  const upsertClient = (meta) => {
    const id = typeof meta?.id === 'string' && meta.id.trim() ? meta.id.trim() : 'default'
    let c = clients.get(id)
    if (!c) {
      c = {
        id,
        file: '',
        fileKey: null,
        page: '',
        selection: 0,
        seen: Date.now(),
        queue: [],
        poller: null,
      }
      clients.set(id, c)
    }
    c.seen = Date.now()
    if (typeof meta?.file === 'string' && meta.file) c.file = meta.file
    if (typeof meta?.fileKey === 'string' && meta.fileKey) c.fileKey = meta.fileKey
    if (typeof meta?.page === 'string' && meta.page) c.page = meta.page
    if (typeof meta?.selection === 'number') c.selection = meta.selection
    return c
  }

  const liveClients = () => {
    const now = Date.now()
    const live = []
    for (const [id, c] of clients) {
      if (c.poller || now - c.seen < 25_000) live.push(c)
      else if (now - c.seen > 60_000) clients.delete(id)
    }
    return live
  }

  const resolveClient = (rawTarget) => {
    const live = liveClients()
    if (!live.length) {
      return {
        status: 503,
        error: 'The plugin is not running: open Plugins → Development → Figma Bridge in Figma.',
      }
    }
    const target = typeof rawTarget === 'string' ? rawTarget.trim() : ''
    if (!target) {
      if (live.length === 1) return { client: live[0] }
      return {
        status: 409,
        error:
          `Multiple Figma files are connected (${live.length}). Pass \`file\` (name, id, or Figma URL) to target one:\n` +
          live.map(formatClientLine).join('\n'),
      }
    }
    const q = target.toLowerCase()
    const urlKey = extractFileKey(target)
    const byId = live.filter((c) => c.id.toLowerCase() === q)
    if (byId.length === 1) return { client: byId[0] }
    const byKey = live.filter(
      (c) => c.fileKey && (c.fileKey === target || (urlKey && c.fileKey === urlKey)),
    )
    if (byKey.length === 1) return { client: byKey[0] }
    const byExact = live.filter((c) => c.file.toLowerCase() === q)
    if (byExact.length === 1) return { client: byExact[0] }
    const bySub = live.filter((c) => c.file.toLowerCase().includes(q))
    if (bySub.length === 1) return { client: bySub[0] }
    const ambiguous = byExact.length > 1 ? byExact : bySub.length > 1 ? bySub : null
    if (ambiguous) {
      return {
        status: 409,
        error:
          `Multiple Figma files match "${target}". Pass the exact file id:\n` +
          ambiguous.map(formatClientLine).join('\n'),
      }
    }
    return {
      status: 404,
      error:
        `No connected Figma file matches "${target}". Connected files:\n` +
        live.map(formatClientLine).join('\n'),
    }
  }

  const hand = (c) => {
    if (c.queue.length && c.poller) {
      const p = c.poller
      c.poller = null
      p.send(c.queue.shift())
    }
  }

  const server = createServer(async (req, res) => {
    if (req.method === 'OPTIONS') return send(res, 204, '')
    try {
      const path = req.url.split('?')[0]

      // Each plugin tab asks for its own work; held up to 20 s when there is none.
      if (path === '/next' && req.method === 'POST') {
        const meta = await body(req).catch(() => ({}))
        const c = upsertClient(meta)
        if (c.poller) {
          c.poller.close()
          c.poller = null
        }
        if (c.queue.length) return send(res, 200, c.queue.shift())
        const poller = {
          send: (job) => {
            clearTimeout(timer)
            send(res, 200, job)
          },
          close: () => {
            clearTimeout(timer)
            if (!res.writableEnded) send(res, 204, '')
          },
        }
        const timer = setTimeout(() => {
          if (c.poller === poller) c.poller = null
          c.seen = Date.now()
          if (!res.writableEnded) send(res, 204, '')
        }, 20_000)
        c.poller = poller
        req.on('close', () => {
          clearTimeout(timer)
          if (c.poller === poller) c.poller = null
        })
        return
      }

      if (path.startsWith('/result/') && req.method === 'POST') {
        const id = path.slice('/result/'.length)
        const payload = await body(req)
        if (payload?.meta) upsertClient(payload.meta)
        const wait = pending.get(id)
        pending.delete(id)
        wait?.(payload)
        return send(res, 200, { ok: true })
      }

      if (path === '/inbox' && req.method === 'POST') {
        const { files = [], meta } = await body(req)
        if (meta) upsertClient(meta)
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
        const paths = save(join(out, 'inbox', stamp), files)
        say(`inbox: ${paths.length} files → ${join(out, 'inbox', stamp)}`)
        return send(res, 200, { ok: true, paths })
      }

      if (path === '/status') {
        const live = liveClients()
        return send(res, 200, {
          plugin: live.length > 0,
          out,
          files: live.map((c) => ({
            id: c.id,
            file: c.file || '(unnamed)',
            fileKey: c.fileKey,
            page: c.page,
            selection: c.selection,
          })),
        })
      }

      // web/capture.js for pages: `await import('http://127.0.0.1:7331/web/capture.js')`.
      if (path.startsWith('/web/') && req.method === 'GET') {
        const name = path.slice('/web/'.length)
        if (!/^[\w-]+\.js$/.test(name)) return send(res, 404, { error: 'Not found' })
        try {
          const code = readFileSync(join(HERE, 'web', name), 'utf8')
          return send(res, 200, code, 'text/javascript; charset=utf-8')
        } catch {
          return send(res, 404, { error: 'Not found' })
        }
      }

      // A command queues a job for the resolved tab and waits for its answer.
      if (path === '/job' && req.method === 'POST') {
        const { target, ...restJob } = await body(req)
        const resolved = resolveClient(target)
        if (resolved.error) return send(res, resolved.status, { error: resolved.error })
        const client = resolved.client
        const job = { id: String(next++), ...restJob }
        const answer = await new Promise((ok) => {
          const timer = setTimeout(() => {
            pending.delete(job.id)
            ok({ error: 'Figma did not answer in time (is the plugin window still open?)' })
          }, JOB_TIMEOUT)
          pending.set(job.id, (r) => {
            clearTimeout(timer)
            ok(r)
          })
          client.queue.push(job)
          hand(client)
        })
        const tag = client.file ? `[${client.file}] ` : ''
        say(`${tag}${answer.error ? '✗' : '✓'} ${job.kind}${job.label ? ` ${job.label}` : ''}`)
        return send(res, answer.error ? 422 : 200, {
          ...answer,
          client: { id: client.id, file: client.file, page: client.page },
        })
      }

      send(res, 404, { error: 'Not found' })
    } catch (e) {
      send(res, 500, { error: String(e.message || e) })
    }
  })
  return new Promise((ok, no) => {
    server.on('error', (e) => {
      say(
        e.code === 'EADDRINUSE'
          ? `Port ${PORT} is busy: a bridge is probably running already.`
          : e.message,
      )
      process.exitCode = 1
      no(e)
    })
    // Only this computer: nothing on the network can reach it.
    server.listen(PORT, '127.0.0.1', () => {
      say(`Figma Bridge on ${URL_BASE}, files in ${out}`)
      say('Open Plugins → Development → Figma Bridge in Figma and keep its window open.')
      ok(server)
    })
  })
}

// ---------------------------------------------------------------------------------------------
// Commands.

const PLUGIN_CODE = join(HERE, 'plugin', 'code.js')
let sentCode = null
const syncedClients = new Set()

/**
 * The plugin reads code.js only when it starts; when the file is newer than what this process last
 * sent to a given tab, send it (`reload`), so edits take effect without restarting the plugin.
 */
async function syncPlugin(target) {
  let code
  try {
    code = readFileSync(PLUGIN_CODE, 'utf8')
  } catch {
    return
  }
  if (code !== sentCode) {
    sentCode = code
    syncedClients.clear()
  }
  const key = target ? String(target).trim().toLowerCase() : '__single__'
  if (syncedClients.has(key)) return
  try {
    const res = await sendRaw('reload', { code }, 'plugin code', target)
    syncedClients.add(key)
    if (res.client?.id) syncedClients.add(res.client.id.toLowerCase())
  } catch (e) {
    // A plugin from before `reload` existed: it runs what it has until it is restarted.
    if (!(e instanceof Stop) || !/Unknown job reload/.test(e.message)) throw e
    syncedClients.add(key)
  }
}

async function job(kind, params, label, target) {
  await syncPlugin(target)
  return (await sendRaw(kind, params, label, target)).result
}

async function sendRaw(kind, params, label, target) {
  let res
  try {
    res = await fetch(`${URL_BASE}/job`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, params, label, ...(target ? { target } : {}) }),
    })
  } catch {
    fail('The bridge is not running: start `node bridge.mjs serve` in another terminal.')
  }
  const data = await res.json()
  if (data.error) fail(data.error)
  return data
}

const readJson = (file) => {
  if (!file) fail('Which file? e.g. build spec.json')
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    fail(`Cannot read ${file}: ${e.message}`)
  }
}

/**
 * Runs a bundle: `{format: 'figma-bridge/bundle@1', name, page, steps: [{kind, params, label,
 * id?, unless?: {step, mode}}]}` (kit.mjs makes one of the Fixnote kit). `page` moves every build
 * step to another page. A step with `unless` is skipped when the step `id` it names created that
 * mode (the Dark collection for plans with one mode). Returns one line per step.
 */
async function applyBundle(bundle, { page, file, log = () => {} } = {}) {
  if (bundle?.format !== 'figma-bridge/bundle@1' || !Array.isArray(bundle.steps))
    fail('Not a Figma Bridge bundle (format figma-bridge/bundle@1).')
  const done = new Map()
  const lines = []
  const say = (line) => {
    lines.push(line)
    log(line)
  }
  for (const step of bundle.steps) {
    const before = step.unless && done.get(step.unless.step)
    if (before?.modes?.includes(step.unless.mode)) continue
    const params = page && 'page' in step.params ? { ...step.params, page } : step.params
    const r = await job(step.kind, params, step.label ?? step.kind, file)
    if (step.id) done.set(step.id, r)
    if (step.kind === 'variables') {
      say(
        `variables ${r.collection}: ${r.made} new, ${r.updated} updated; modes ${r.modes.join(', ')}`,
      )
      for (const n of r.notes ?? []) say(`  ${n}`)
    } else if (step.kind === 'styles') say(`styles: ${r.text} text, ${r.effect} effect`)
    else if (step.kind === 'build' && step.label !== 'kit')
      say(`${step.label ?? 'build'}: ${r.made} layers new, ${r.updated} updated`)
  }
  return lines
}

/**
 * A page of the open file as a bundle: each top-level layer exported by the plugin (`export` job,
 * one per layer so big pages fit) and rebuilt by a build step. Components it uses by key (a kit)
 * must be applied before it in the other file.
 */
async function exportPage(page, log = () => {}, file) {
  const list = await job('export', { page }, page, file)
  const steps = []
  for (const t of list.top) {
    const r = await job('export', { page, ids: [t.id] }, t.name, file)
    for (const n of r.nodes)
      steps.push({
        kind: 'build',
        label: n.name,
        params: { page: list.page, nodes: [n], show: false },
      })
    log(`  ${t.name}`)
  }
  return {
    format: 'figma-bridge/bundle@1',
    name: `Page ${list.page}`,
    page: list.page,
    made: new Date().toISOString(),
    steps,
  }
}

/** How a layer spec looks: the same text goes to MCP clients in the figma_build description. */
const SPEC = `A layer spec is JSON:
{ type: FRAME | COMPONENT | COMPONENT_SET | INSTANCE | TEXT | RECTANGLE | ELLIPSE | SVG,
  key (required at the top level: the same key updates the same layer on the next push),
  name, hidden, opacity, x, y, w, h (number | "hug" | "fill"), minW, maxW, minH, maxH,
  layout: "row" | "col", gap, rowGap, wrap, pad (n | [v, h] | [t, r, b, l]),
  justify: start|center|end|between, align: start|center|end|baseline,
  fill, stroke: "$variable" | "#hex" | {var, opacity} | {color, opacity} | [..] | null,
  strokeWidth (n | [t, r, b, l]), strokeAlign, radius (n | [tl, tr, br, bl]),
  effects: "effect style name" | [{type: DROP_SHADOW|INNER_SHADOW, x, y, blur, spread, color}],
  clip, absolute, center (centred absolute child), constraints {h, v},
  children: [specs] (FRAME, COMPONENT),
  TEXT: text, textStyle ("text/sm") or size, weight ("Medium"), family, lineHeight (px | "150%"),
    letterSpacing, upper, underline, textAlign, maxLines, fill (text colour),
  COMPONENT: props {Label: "Button", Icon: false} (TEXT/BOOLEAN properties), description,
  COMPONENT_SET: variants: [component specs with variant {size: "sm", state: "hover"}], props,
  inside components: bind {characters: "Label", visible: "Icon"},
  INSTANCE: of (key or id of a component or set), variant {..}, props {Label: "Save"},
    color (paints the vectors inside, e.g. an icon),
  SVG: svg (markup), color }
Numbers such as gap, pad, radius and strokeWidth can be "$variable" to bind a FLOAT variable.
Children are matched by key, else by type + name, so layers keep their ids across pushes.`

const FILE_PARAM = {
  type: 'string',
  description: 'Target Figma file (name, id, or Figma URL). Required when multiple files are open.',
}

/** The tools an MCP client sees; each runs one or more plugin jobs. */
const TOOLS = [
  {
    name: 'figma_status',
    description: 'Is the bridge up and which Figma files/tabs are connected.',
    input: {},
    run: async () => {
      const s = await fetch(`${URL_BASE}/status`).then((r) => r.json())
      if (!s.plugin) {
        return 'Bridge running, plugin not connected: open Plugins → Development → Figma Bridge (local) in Figma.'
      }
      const files = Array.isArray(s.files) ? s.files : []
      if (!files.length) return 'Bridge running, plugin connected.'
      const header =
        files.length === 1
          ? 'Bridge running, 1 Figma file connected:'
          : `Bridge running, ${files.length} Figma files connected (pass \`file\` on tool calls to target one):`
      return `${header}\n${files.map(formatClientLine).join('\n')}`
    },
  },
  {
    name: 'figma_info',
    description: 'The open file, current page and selection.',
    input: {},
    run: async (a) => JSON.stringify(await job('info', {}, '', a.file), null, 2),
  },
  {
    name: 'figma_tree',
    description: 'Outline of layers: id, type, name, size, text. No ids = the selection.',
    input: { ids: { type: 'array', items: { type: 'string' } }, depth: { type: 'number' } },
    run: async (a) =>
      (
        await job(
          'tree',
          { ids: (a.ids ?? []).map(toId), depth: a.depth ?? 2 },
          'mcp',
          a.file ?? fileKeyFromIds(a.ids),
        )
      ).text,
  },
  {
    name: 'figma_find',
    description: 'Layers on the current page whose name or text contains the query.',
    input: { query: { type: 'string' } },
    required: ['query'],
    run: async (a) => (await job('find', { query: a.query }, a.query, a.file)).text,
  },
  {
    name: 'figma_nodes',
    description:
      'Full JSON of layers (fills, auto layout, text runs, variables). No ids = selection.',
    input: { ids: { type: 'array', items: { type: 'string' } }, depth: { type: 'number' } },
    run: async (a) => {
      const params = { ids: (a.ids ?? []).map(toId) }
      if (a.depth !== undefined) params.depth = a.depth
      const r = await job('nodes', params, 'mcp', a.file ?? fileKeyFromIds(a.ids))
      const text = r.files.map((f) => f.text).join('\n')
      return text.length > 120_000
        ? `${text.slice(0, 120_000)}\n… (cut; ask for a smaller depth)`
        : text
    },
  },
  {
    name: 'figma_render',
    description:
      'Picture of layers (png, jpg, svg, pdf); saved to the bridge folder, PNG/JPG shown.',
    input: {
      ids: { type: 'array', items: { type: 'string' } },
      format: { type: 'string', enum: ['png', 'jpg', 'svg', 'pdf'] },
      scale: { type: 'number' },
    },
    run: async (a, out) => {
      const format = a.format ?? 'png'
      const r = await job(
        'render',
        { ids: (a.ids ?? []).map(toId), format, scale: a.scale ?? 1 },
        'mcp',
        a.file ?? fileKeyFromIds(a.ids),
      )
      const paths = save(out, r.files)
      const content = [{ type: 'text', text: paths.join('\n') }]
      for (const f of r.files)
        if ((format === 'png' || format === 'jpg') && f.base64.length < 1_400_000)
          content.push({
            type: 'image',
            data: f.base64,
            mimeType: format === 'png' ? 'image/png' : 'image/jpeg',
          })
      return content
    },
  },
  {
    name: 'figma_variables',
    description:
      'Create or update one variable collection by name: modes (e.g. ["Light","Dark"]) and variables ' +
      '{name: "color/primary", type: COLOR|FLOAT|STRING|BOOLEAN, values: {Light: "#fff", Dark: {alias: "color/foreground"}} ' +
      'or value (all modes), scopes, code (CSS syntax), description}. prune removes variables not listed. ' +
      'On plans with fewer modes the result says which modes were not added.',
    input: {
      collection: { type: 'string' },
      modes: { type: 'array', items: { type: 'string' } },
      variables: { type: 'array', items: { type: 'object' } },
      prune: { type: 'boolean' },
    },
    required: ['collection', 'variables'],
    run: async (a) => {
      const { file, ...params } = a
      return JSON.stringify(await job('variables', params, a.collection, file), null, 2)
    },
  },
  {
    name: 'figma_styles',
    description:
      'Create or update local styles by name. text: [{name: "text/sm", size: 14, lineHeight: 20, weight: "Medium", family, letterSpacing, upper}], ' +
      'effect: [{name: "shadow/float", effects: [{type: "DROP_SHADOW", x, y, blur, spread, color: "#0000001f" | "$variable"}]}].',
    input: {
      text: { type: 'array', items: { type: 'object' } },
      effect: { type: 'array', items: { type: 'object' } },
    },
    run: async (a) => {
      const { file, ...params } = a
      return JSON.stringify(await job('styles', params, 'styles', file), null, 2)
    },
  },
  {
    name: 'figma_page',
    description: 'Make sure a page with this name exists; show: true switches to it.',
    input: { name: { type: 'string' }, show: { type: 'boolean' } },
    required: ['name'],
    run: async (a) => {
      const { file, ...params } = a
      return JSON.stringify(await job('page', params, a.name, file))
    },
  },
  {
    name: 'figma_build',
    description: `Create or update layers from specs on a page (or inside parent: a key or id). Push variables, styles and the components an INSTANCE uses first. ${SPEC}`,
    input: {
      page: { type: 'string' },
      parent: { type: 'string' },
      nodes: { type: 'array', items: { type: 'object' } },
      show: { type: 'boolean' },
    },
    required: ['nodes'],
    run: async (a) => {
      const { file, ...params } = a
      return JSON.stringify(
        await job('build', params, a.nodes.map((n) => n.key).join(' '), file),
        null,
        2,
      )
    },
  },
  {
    name: 'figma_keys',
    description: 'Layers this bridge has pushed to the open file: key, id, type, name.',
    input: {},
    run: async (a) => (await job('keys', {}, '', a.file)).text,
  },
  {
    name: 'figma_remove',
    description: 'Delete pushed layers by key, or any layers by id.',
    input: {
      keys: { type: 'array', items: { type: 'string' } },
      ids: { type: 'array', items: { type: 'string' } },
    },
    run: async (a) =>
      JSON.stringify(
        await job(
          'remove',
          { keys: a.keys ?? [], ids: (a.ids ?? []).map(toId) },
          'remove',
          a.file ?? fileKeyFromIds(a.ids),
        ),
      ),
  },
  {
    name: 'figma_show',
    description: 'Select layers (by key or id) and zoom to them in Figma.',
    input: {
      keys: { type: 'array', items: { type: 'string' } },
      ids: { type: 'array', items: { type: 'string' } },
    },
    run: async (a) =>
      JSON.stringify(
        await job(
          'show',
          { keys: a.keys ?? [], ids: (a.ids ?? []).map(toId) },
          'show',
          a.file ?? fileKeyFromIds(a.ids),
        ),
      ),
  },
  {
    name: 'figma_script',
    description:
      'Escape hatch: run Plugin API JavaScript in the open file (`figma` in scope, await allowed, `return` a JSON value). ' +
      'Prefer figma_build: layers made here have no keys and are not updated by later pushes.',
    input: { code: { type: 'string' } },
    required: ['code'],
    run: async (a) =>
      JSON.stringify((await job('script', { code: a.code }, 'script', a.file)).value, null, 2),
  },
  {
    name: 'figma_export',
    description:
      'Save a whole page of the open Figma file as a bundle file (every top-level layer as build specs: auto layout, ' +
      'variables and styles by name, kit components by key, vectors as SVG, images inline), to rebuild it in another file with figma_apply.',
    input: { page: { type: 'string' }, file: { type: 'string' }, target: { type: 'string' } },
    required: ['page', 'file'],
    run: async (a) => {
      const bundle = await exportPage(a.page, () => {}, a.target)
      writeFileSync(a.file, JSON.stringify(bundle))
      return `${resolve(a.file)}: ${bundle.steps.length} layers of page ${bundle.page}`
    },
  },
  {
    name: 'figma_apply',
    description:
      'Build what a bundle file holds in the open Figma file: a UI kit someone exported with export-kit ' +
      '(variables, text and effect styles, icons, components, sample screens), step by step. Pass the full path ' +
      'of the .json file; page puts it on another page. Applying again updates the same layers.',
    input: { file: { type: 'string' }, page: { type: 'string' }, target: { type: 'string' } },
    required: ['file'],
    run: async (a) =>
      (await applyBundle(readJson(a.file), { page: a.page, file: a.target })).join('\n'),
  },
  ...(kit
    ? [
        {
          name: 'figma_push_kit',
          description:
            'Push the Fixnote UI kit from the repository: tokens from packages/ui/src/styles.css as variables (Light/Dark), ' +
            'text and shadow styles, lucide icons, and components bound to them (Button, Input, Badge, Kbd, Dialog, note row, title bar, Spotlight, two app screens, ' +
            'note card, note snippet, sidebar). Re-running updates the same components. parts: any of ' +
            `${kit.KIT_PARTS.join(', ')} (default all, in that order; later parts need the earlier ones in the file).`,
          input: {
            parts: { type: 'array', items: { type: 'string', enum: kit.KIT_PARTS } },
            page: { type: 'string' },
          },
          run: async (a) =>
            (
              await applyBundle(await kit.kitBundle({ parts: a.parts, page: a.page }), {
                file: a.file,
              })
            ).join('\n'),
        },
      ]
    : []),
]

// ---------------------------------------------------------------------------------------------
// MCP over stdio (newline-delimited JSON-RPC). Starts the bridge itself when none is running, so an
// MCP client needs only `node bridge.mjs mcp`.

async function ensureBridge(out) {
  const up = await fetch(`${URL_BASE}/status`)
    .then((r) => r.ok)
    .catch(() => false)
  if (up) return
  await serve(out).catch(() => {
    // Port taken by a bridge that started meanwhile: fine, the calls go there.
  })
}

async function mcp(out) {
  say = (...a) => console.error(...a)
  await ensureBridge(out)
  const reply = (id, result, error) =>
    process.stdout.write(
      `${JSON.stringify(error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result })}\n`,
    )

  async function handle(msg) {
    const { id, method, params } = msg
    if (id === undefined) return // notifications
    if (method === 'initialize')
      return reply(id, {
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'figma-bridge', version: VERSION },
        instructions:
          'Reads and writes the Figma file open in Figma desktop through the Figma Bridge plugin. ' +
          'When multiple Figma files have the plugin open, call figma_status to see them and pass `file` (or `target` for figma_export/figma_apply) with the file name, id, or URL on every call so you target only the right tab. ' +
          'Writes are idempotent by key: push the same specs again to update. Order: figma_variables, ' +
          `figma_styles, components, then layers that use them${kit ? '; figma_push_kit does all of it for Fixnote' : ''}.`,
      })
    if (method === 'ping') return reply(id, {})
    if (method === 'tools/list')
      return reply(id, {
        tools: TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: {
            type: 'object',
            properties:
              t.name === 'figma_status' || 'file' in t.input
                ? t.input
                : { ...t.input, file: FILE_PARAM },
            required: t.required ?? [],
          },
        })),
      })
    if (method === 'tools/call') {
      const tool = TOOLS.find((t) => t.name === params?.name)
      if (!tool) return reply(id, null, { code: -32602, message: `Unknown tool ${params?.name}` })
      try {
        await ensureBridge(out)
        const r = await tool.run(params.arguments ?? {}, out)
        return reply(id, { content: typeof r === 'string' ? [{ type: 'text', text: r }] : r })
      } catch (e) {
        return reply(id, {
          content: [{ type: 'text', text: String(e.message || e) }],
          isError: true,
        })
      }
    }
    reply(id, null, { code: -32601, message: `Unknown method ${method}` })
  }

  let buffer = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => {
    buffer += chunk
    let at = buffer.indexOf('\n')
    while (at >= 0) {
      const line = buffer.slice(0, at).trim()
      buffer = buffer.slice(at + 1)
      at = buffer.indexOf('\n')
      if (!line) continue
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        reply(null, null, { code: -32700, message: 'Parse error' })
        continue
      }
      handle(msg).catch((e) => say(e))
    }
  })
  process.stdin.on('end', () => process.exit(0))
}

// ---------------------------------------------------------------------------------------------
// install: a packed bridge (pack.mjs) puts itself where it can stay and tells the MCP clients.

/** Visible on purpose: Figma's "Import plugin from manifest" dialog does not show hidden folders. */
const HOME_DIR = join(homedir(), 'Figma Bridge')
const PLUGIN_FILES = ['manifest.json', 'code.js', 'ui.html']

/** `~/x` → the home folder (MCP configs such as the .mcpb one cannot expand it themselves). */
const expandHome = (p) => p.replace(/^~(?=$|[\\/])/, homedir())

function install() {
  const win = process.platform === 'win32'
  // Inside the repository the MCP server is this file itself, so the kit comes along and a pull
  // updates it; a packed bridge copies itself to ~/Figma Bridge.
  const repo = Boolean(kit)
  const base = repo ? HERE : HOME_DIR
  const script = repo ? fileURLToPath(import.meta.url) : join(HOME_DIR, 'figma-bridge.mjs')
  const plugin = join(base, 'plugin')
  const files = join(base, repo ? '.figma' : 'files')
  mkdirSync(plugin, { recursive: true })
  mkdirSync(files, { recursive: true })
  if (!repo && resolve(HERE) !== resolve(HOME_DIR)) {
    copyFileSync(fileURLToPath(import.meta.url), script)
    for (const f of PLUGIN_FILES) copyFileSync(join(HERE, 'plugin', f), join(plugin, f))
    if (existsSync(join(HERE, 'web', 'capture.js'))) {
      mkdirSync(join(HOME_DIR, 'web'), { recursive: true })
      copyFileSync(join(HERE, 'web', 'capture.js'), join(HOME_DIR, 'web', 'capture.js'))
    }
  }
  // The full path of this Node: apps started from the Dock or Start menu often lack the shell's PATH.
  const server = { command: process.execPath, args: [script, 'mcp', '--out', files] }
  console.log(`Figma Bridge ${VERSION} → ${repo ? `${script} (repository)` : HOME_DIR}\n`)

  // Claude Code: its own CLI keeps ~/.claude.json consistent. On Windows it may be a .cmd, which
  // only a shell runs, so the arguments are quoted for cmd.exe there.
  const claude = (args) =>
    win
      ? spawnSync(
          'claude',
          args.map((a) => (/[\s&()^]/.test(a) ? `"${a}"` : a)),
          {
            shell: true,
            encoding: 'utf8',
          },
        )
      : spawnSync('claude', args, { encoding: 'utf8' })
  if (claude(['--version']).status === 0) {
    claude(['mcp', 'remove', '--scope', 'user', 'figma-bridge'])
    const r = claude([
      'mcp',
      'add',
      '--scope',
      'user',
      'figma-bridge',
      '--',
      server.command,
      ...server.args,
    ])
    console.log(
      r.status === 0
        ? '✓ Claude Code: added for every project (user scope)'
        : `✗ Claude Code: ${(r.stderr || r.stdout).trim()}`,
    )
  } else console.log('· Claude Code: not found (no `claude` command), skipped')

  const cursorDir = join(homedir(), '.cursor')
  if (existsSync(cursorDir)) {
    const path = join(cursorDir, 'mcp.json')
    try {
      const config = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8') || '{}') : {}
      config.mcpServers = { ...config.mcpServers, 'figma-bridge': server }
      writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`)
      console.log(`✓ Cursor: ${path}`)
    } catch (e) {
      console.log(`✗ Cursor: cannot update ${path}: ${e.message}`)
    }
  } else console.log('· Cursor: not found, skipped')

  console.log(`· Claude Desktop: double-click "Figma Bridge.mcpb" from the archive instead.

Any other MCP client (stdio):
${JSON.stringify({ mcpServers: { 'figma-bridge': server } }, null, 2)}

In Figma desktop, once: open any file → Plugins → Development → Import plugin from manifest…
  → ${join(plugin, 'manifest.json')}
Then each time: Plugins → Development → Figma Bridge (local), and keep its small window open.`)
  // Show the folder, so the manifest is one click away in Figma's dialog.
  try {
    spawn(win ? 'explorer' : 'open', [plugin], { detached: true, stdio: 'ignore' }).unref()
  } catch {}
}

const HELP = `Figma Bridge ${VERSION}: read and write the Figma file open on this computer.

  serve                                  start the bridge (keep it running)
  mcp                                    MCP server on stdio (starts the bridge if needed)
  status                                 is the bridge up, is the plugin connected
  info                                   file, page and selection the plugin sees
  tree [ids] [--depth 2]                 outline: id, type, name, size, text
  nodes [ids] [--depth N]                full JSON of layers (styles, auto layout, text runs)
  render [ids] [--format png] [--scale 2]  pictures: png, jpg, svg or pdf
  originals [ids]                        photos as uploaded (image fills)
  find <text>                            layers on the current page by name or text

${
  kit
    ? `  push-kit [parts] [--page "Fixnote UI"] the Fixnote UI kit as variables, styles, components
                                         parts: ${kit.KIT_PARTS.join(' ')}
  export-kit [file.json] [parts]         the same as one bundle file, for other Figma files
`
    : ''
}  export-page <page> [file.json]         a whole page as a bundle, to rebuild elsewhere
  apply <bundle.json> [--page name]      build a bundle (export-kit, export-page) in the open file
  variables <file.json>                  upsert a variable collection (figma_variables shape)
  styles <file.json>                     upsert text/effect styles
  build <file.json> [--page name]        upsert layers: {page?, nodes: [specs]} or [specs]
  keys                                   layers pushed to this file, by key
  remove <keys…>                         delete pushed layers
  script <file.js>                       run Plugin API code in the file

  install                                copy to ~/Figma Bridge, add to Claude Code and Cursor

Ids: 279:51, 279-51 or a Figma link; none = the current selection. --out <dir> (default ./.figma). --file <name|id> targets one tab when multiple Figma files are open.`

const [command, ...argv] = process.argv.slice(2)
const { flags, rest } = parse(argv)
// biome-ignore lint/suspicious/noUndeclaredEnvVars: a standalone tool, not a Turborepo task
const out = resolve(expandHome(flags.out ?? process.env.FIGMA_BRIDGE_OUT ?? '.figma'))
const target = typeof flags.file === 'string' ? flags.file : undefined
const ids = () => rest.map(toId)
const label = () => (rest.length ? rest.map(toId).join(' ') : '(selection)')

try {
  switch (command) {
    case 'serve':
      await serve(out).catch(() => {})
      break
    case 'mcp':
      await mcp(out)
      break
    case 'status': {
      const s = await fetch(`${URL_BASE}/status`)
        .then((r) => r.json())
        .catch(() => null)
      if (!s) console.log('Bridge: not running')
      else {
        console.log(`Bridge: running, files in ${s.out}`)
        const files = Array.isArray(s.files) ? s.files : []
        if (!s.plugin) console.log('Plugin: not connected')
        else if (!files.length) console.log('Plugin: connected')
        else {
          console.log(`Plugin: ${files.length} file${files.length === 1 ? '' : 's'} connected`)
          for (const c of files) console.log(formatClientLine(c))
        }
      }
      break
    }
    case 'info': {
      const r = await job('info', {}, '', target)
      console.log(`File: ${r.file}\nPage: ${r.page.name} (${r.page.id})`)
      console.log(
        r.selection.length
          ? `Selection:\n${r.selection.map((n) => `  ${n.id}  ${n.type}  ${n.name}`).join('\n')}`
          : 'Selection: none',
      )
      break
    }
    case 'tree':
      console.log(
        (
          await job(
            'tree',
            { ids: ids(), depth: Number(flags.depth ?? 2) },
            label(),
            target ?? fileKeyFromIds(rest),
          )
        ).text,
      )
      break
    case 'find':
      if (!rest.length) fail('What to look for? e.g. find "Remember the idea"')
      console.log((await job('find', { query: rest.join(' ') }, rest.join(' '), target)).text)
      break
    case 'nodes':
    case 'render':
    case 'originals': {
      const params = { ids: ids() }
      if (command === 'nodes' && flags.depth !== undefined) params.depth = Number(flags.depth)
      if (command === 'render') {
        params.format = String(flags.format ?? 'png')
        params.scale = Number(flags.scale ?? 2)
      }
      const r = await job(command, params, label(), target ?? fileKeyFromIds(rest))
      for (const p of save(out, r.files)) console.log(`  ${p}`)
      break
    }
    case 'push-kit':
      if (!kit) fail('push-kit needs the Fixnote repository (tools/figma-bridge/bridge.mjs there).')
      await applyBundle(
        await kit.kitBundle({ parts: rest.length ? rest : undefined, page: flags.page }),
        { file: target, log: (l) => console.log(l) },
      )
      break
    case 'export-kit': {
      if (!kit)
        fail('export-kit needs the Fixnote repository (tools/figma-bridge/bridge.mjs there).')
      const [file = 'fixnote-ui-kit.json', ...parts] = rest
      const bundle = await kit.kitBundle({
        parts: parts.length ? parts : undefined,
        page: flags.page,
      })
      writeFileSync(file, JSON.stringify(bundle))
      console.log(`${resolve(file)}: ${bundle.steps.length} steps (${bundle.parts.join(', ')})`)
      break
    }
    case 'export-page': {
      const [page, file = `${page}.json`] = rest
      if (!page) fail('Which page? e.g. export-page Screens screens.json')
      const bundle = await exportPage(page, (l) => console.log(l), target)
      writeFileSync(file, JSON.stringify(bundle))
      console.log(`${resolve(file)}: ${bundle.steps.length} layers of page ${bundle.page}`)
      break
    }
    case 'apply':
      if (!rest[0]) fail('Which file? e.g. apply fixnote-ui-kit.json')
      await applyBundle(readJson(rest[0]), {
        page: flags.page,
        file: target,
        log: (l) => console.log(l),
      })
      break
    case 'variables':
    case 'styles': {
      const spec = readJson(rest[0])
      console.log(JSON.stringify(await job(command, spec, rest[0], target), null, 2))
      break
    }
    case 'build': {
      const spec = readJson(rest[0])
      const params = Array.isArray(spec) ? { nodes: spec } : spec
      if (flags.page) params.page = flags.page
      const r = await job('build', params, rest[0], target)
      console.log(`${r.made} new, ${r.updated} updated`)
      for (const n of r.nodes) console.log(`  ${n.key}  ${n.id}  ${n.type}  ${n.name}`)
      break
    }
    case 'keys':
      console.log((await job('keys', {}, '', target)).text)
      break
    case 'remove':
      console.log(JSON.stringify(await job('remove', { keys: rest }, rest.join(' '), target)))
      break
    case 'script': {
      if (!rest[0]) fail('Which file? e.g. script make.js')
      const r = await job('script', { code: readFileSync(rest[0], 'utf8') }, rest[0], target)
      console.log(JSON.stringify(r.value, null, 2))
      break
    }
    case 'install':
      install()
      break
    case 'version':
      console.log(VERSION)
      break
    // For pack.mjs: the tools as the .mcpb manifest lists them (first sentence of each).
    case 'tools':
      console.log(
        JSON.stringify(
          TOOLS.map((t) => ({
            name: t.name,
            description: t.description.split(/(?<=\.) (?=[A-Z])/)[0],
          })),
        ),
      )
      break
    default:
      console.log(HELP)
      if (command && command !== 'help') process.exitCode = 1
  }
} catch (e) {
  if (!(e instanceof Stop)) throw e
  console.error(e.message)
  process.exitCode = 1
}
