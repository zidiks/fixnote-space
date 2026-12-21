/**
 * llm-proxy: the app's default LLM route. Signed-in users only (the platform verifies the JWT; we
 * check it is present too). The provider key never leaves the server. Requests are bounded and the
 * model is fixed server-side. Message content is never logged. Each account has an AI allowance
 * (supabase/migrations/*_plans.sql): asked before the request, charged with the tokens the
 * provider reports when the answer ends (an estimate when the reader stops early). The assistant
 * may pass tools (function calling); a request that only brings tool results back is a step of the
 * same question and does not count as a new request.
 *
 * `level`: "medium" (default) is the fast model without reasoning; "hard" is the larger model
 * thinking first (Settings → AI), its tokens weighed by `hardWeight` since they cost that much
 * more. A thinking model's `reasoning_content` goes back to it with its tool calls.
 */

import {
  type AuthVerifier,
  CORS,
  denoJwtVerifier,
  jsonError,
  rateLimiter,
} from '../_shared/auth.ts'

export interface ProxyEnv {
  apiKey: string | undefined
  baseUrl: string
  model: string
  maxTokens: number
  /** The model that thinks first ("hard"), its output cap (reasoning included) and its weight. */
  hardModel: string
  maxTokensHard: number
  hardWeight: number
  perMinute: number
  /** Cryptographic JWT verifier (required; omitted fails closed with 401). */
  verifyUser?: AuthVerifier
}

/** What `ai_allowance` answers: may this account ask, and how much it has used. */
export interface Allowance {
  ok: boolean
  reason?: 'pro_required' | 'month_limit' | 'day_limit' | 'paused' | 'unavailable'
  used?: number
  limit?: number
  resets_at?: string
  reserved?: number
}

/** The account's AI allowance and what each answer cost (the database in production). */
export interface Meter {
  allowance(user: string): Promise<Allowance>
  /**
   * `requests`: always 1 per upstream call (never trusted from client-supplied message roles).
   * `hard`: the larger model answered (the daily report counts the levels apart).
   */
  record(user: string, tokens: number, requests: number, hard: boolean): Promise<void>
  /** Atomic pre-request quota check + reservation (`ai_reserve` RPC in production). */
  reserve?(user: string, estTokens: number, requests: number, hard: boolean): Promise<Allowance>
  /** Post-stream reconciliation of the delta between reserved and actual tokens (`ai_reconcile`). */
  reconcile?(user: string, delta: number): Promise<void>
}

/** No accounting (tests of the proxy itself, or no database). */
export const unmetered: Meter = {
  allowance: async () => ({ ok: true }),
  record: async () => undefined,
}

const REFUSED: Record<NonNullable<Allowance['reason']>, [number, string]> = {
  pro_required: [402, 'The assistant is part of Fixnote Pro'],
  month_limit: [429, 'This month’s AI allowance is used up'],
  day_limit: [429, 'Today’s AI allowance is used up'],
  paused: [503, 'The assistant is paused for a while'],
  unavailable: [503, 'The assistant is temporarily unavailable'],
}

function envNumber(name: string, fallback: number): number {
  const raw = Deno.env.get(name)
  if (raw === undefined || raw.trim() === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export function envFromDeno(): ProxyEnv {
  return {
    apiKey: Deno.env.get('DEEPSEEK_API_KEY'),
    baseUrl: Deno.env.get('LLM_BASE_URL') ?? 'https://api.deepseek.com',
    // deepseek-chat and deepseek-reasoner were retired on 2026-07-24.
    model: Deno.env.get('LLM_MODEL') ?? 'deepseek-flash',
    // Room to rewrite a long note in one tool call (its JSON is cut off past the cap).
    maxTokens: envNumber('LLM_MAX_TOKENS', 8192),
    hardModel: Deno.env.get('LLM_MODEL_HARD') ?? 'deepseek-v4-pro',
    maxTokensHard: envNumber('LLM_MAX_TOKENS_HARD', 16384),
    hardWeight: envNumber('LLM_HARD_WEIGHT', 4),
    perMinute: envNumber('LLM_REQUESTS_PER_MINUTE', 20),
    verifyUser: denoJwtVerifier(),
  }
}

/**
 * A request is bounded by its size: a chat keeps its tool calls and results, so a long one has many
 * messages but stays within what the app sends (it summarizes past ~64k tokens). The count is only
 * a sanity cap.
 */
const MAX_BODY = 1536 * 1024
const MAX_MESSAGES = 1000
const MAX_TOOLS = 32
const MAX_CALLS = 16

const json = jsonError
const allow = rateLimiter()

interface Incoming {
  messages?: unknown
  tools?: unknown
  temperature?: unknown
  max_tokens?: unknown
  level?: unknown
}

type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: Call[]; reasoning_content?: string }
  | { role: 'assistant'; content: string; reasoning_content?: string }
  | { role: 'tool'; tool_call_id: string; content: string }

interface Call {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

interface Tool {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const NAME = /^[A-Za-z0-9_-]{1,64}$/

function call(v: unknown): Call | null {
  if (!isObject(v) || typeof v.id !== 'string' || !isObject(v.function)) return null
  const { name, arguments: args } = v.function
  if (typeof name !== 'string' || !NAME.test(name) || typeof args !== 'string') return null
  return { id: v.id, type: 'function', function: { name, arguments: args } }
}

/** The messages rebuilt with only the fields the provider needs, or null when one is wrong. */
function messages(v: unknown): Message[] | null {
  if (!Array.isArray(v) || !v.length || v.length > MAX_MESSAGES) return null
  const out: Message[] = []
  for (const m of v) {
    if (!isObject(m)) return null
    const { role, content } = m
    if ((role === 'system' || role === 'user') && typeof content === 'string') {
      out.push({ role, content })
    } else if (role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      if (m.tool_calls.length > MAX_CALLS) return null
      const calls = m.tool_calls.map(call)
      if (
        calls.some((c) => !c) ||
        (content !== undefined && content !== null && typeof content !== 'string')
      ) {
        return null
      }
      out.push({
        role,
        content: content ?? null,
        tool_calls: calls as Call[],
        ...(typeof m.reasoning_content === 'string'
          ? { reasoning_content: m.reasoning_content }
          : {}),
      })
    } else if (role === 'assistant' && typeof content === 'string') {
      // A thinking model's earlier answers carry their reasoning (DeepSeek wants it back with tools).
      out.push({
        role,
        content,
        ...(typeof m.reasoning_content === 'string'
          ? { reasoning_content: m.reasoning_content }
          : {}),
      })
    } else if (
      role === 'tool' &&
      typeof m.tool_call_id === 'string' &&
      typeof content === 'string'
    ) {
      out.push({ role, tool_call_id: m.tool_call_id, content })
    } else {
      return null
    }
  }
  return out
}

/** The tools rebuilt with only name, description and parameters; undefined = none; null = wrong. */
function tools(v: unknown): Tool[] | undefined | null {
  if (v === undefined) return undefined
  if (!Array.isArray(v) || v.length > MAX_TOOLS) return null
  const out: Tool[] = []
  for (const t of v) {
    if (!isObject(t) || t.type !== 'function' || !isObject(t.function)) return null
    const { name, description, parameters } = t.function
    if (typeof name !== 'string' || !NAME.test(name)) return null
    if (typeof description !== 'string' || !isObject(parameters)) return null
    out.push({ type: 'function', function: { name, description, parameters } })
  }
  return out.length ? out : undefined
}

function waitUntil(p: Promise<unknown>): void {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (task: Promise<unknown>) => void } })
    .EdgeRuntime
  if (typeof rt?.waitUntil === 'function') {
    rt.waitUntil(p.catch(() => undefined))
  } else {
    void p.catch(() => undefined)
  }
}

async function readBodyCapped(req: Request, maxBytes: number): Promise<string | null> {
  const clHeader = req.headers.get('content-length')
  if (clHeader !== null) {
    const cl = Number(clHeader)
    if (Number.isFinite(cl) && cl > maxBytes) return null
  }
  if (!req.body) {
    const text = await req.text()
    return text.length > maxBytes ? null : text
  }
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return new TextDecoder().decode(out)
}

export async function handle(
  req: Request,
  env: ProxyEnv,
  now = Date.now(),
  meter: Meter = unmetered,
): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  if (req.method !== 'POST') return json(405, 'Method not allowed')
  if (!env.apiKey) return json(503, 'Assistant is not configured on the server')

  const verified = env.verifyUser ? await env.verifyUser(req, now) : null
  if (!verified) return json(401, 'Sign in to use the assistant')
  const user = verified.id

  if (!allow(user, env.perMinute, now)) {
    return json(429, 'Too many requests, try again in a minute')
  }

  const raw = await readBodyCapped(req, MAX_BODY)
  if (raw === null) return json(413, 'Request too large')
  let body: Incoming
  try {
    body = JSON.parse(raw) as Incoming
  } catch {
    return json(400, 'Invalid JSON')
  }
  const sent = messages(body.messages)
  if (!sent) return json(400, 'Invalid messages')
  const toolList = tools(body.tools)
  if (toolList === null) return json(400, 'Invalid tools')

  const hard = body.level === 'hard'
  const weight = hard ? env.hardWeight : 1
  const estPromptTokens = Math.max(1, Math.ceil(raw.length / 3))
  const estWeighted = Math.ceil(estPromptTokens * weight)
  const useAtomic = typeof meter.reserve === 'function' && typeof meter.reconcile === 'function'

  const allowance = useAtomic
    ? await meter.reserve!(user, estWeighted, 1, hard)
    : await meter.allowance(user)
  if (!allowance.ok) {
    const reason = allowance.reason ?? 'paused'
    const [status, message] = REFUSED[reason] ?? REFUSED.paused
    return json(status, message, { code: reason, resetsAt: allowance.resets_at ?? null })
  }
  const reserved = allowance.reserved ?? estWeighted

  const cap = hard ? env.maxTokensHard : env.maxTokens
  const asked =
    typeof body.max_tokens === 'number' && Number.isFinite(body.max_tokens)
      ? body.max_tokens
      : hard
        ? 8192
        : 1024
  const maxTokens = Math.max(1, Math.min(Math.floor(asked), cap))

  let upstream: Response
  try {
    upstream = await fetch(`${env.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.apiKey}` },
      body: JSON.stringify({
        messages: sent,
        ...(toolList ? { tools: toolList } : {}),
        stream: true,
        // The last chunk then carries the tokens used, which the allowance is charged with.
        stream_options: { include_usage: true },
        ...(hard
          ? {
              // Thinking takes no temperature; its reasoning counts in max_tokens.
              model: env.hardModel,
              thinking: { type: 'enabled' },
              reasoning_effort: 'high',
              max_tokens: maxTokens,
            }
          : {
              model: env.model,
              thinking: { type: 'disabled' },
              temperature:
                typeof body.temperature === 'number' && Number.isFinite(body.temperature)
                  ? Math.min(Math.max(body.temperature, 0), 1.5)
                  : 0.3,
              max_tokens: maxTokens,
            }),
      }),
      signal: req.signal,
    })
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      if (useAtomic) {
        const delta = estWeighted - reserved
        if (delta !== 0) {
          const p = meter.reconcile!(user, delta).catch(() => undefined)
          waitUntil(p)
          await p
        }
      } else {
        const p = meter.record(user, estWeighted, 1, hard).catch(() => undefined)
        waitUntil(p)
        await p
      }
      return new Response(null, { status: 499, headers: CORS })
    }
    if (useAtomic && reserved > 0) {
      const p = meter.reconcile!(user, -reserved).catch(() => undefined)
      waitUntil(p)
      await p
    }
    return json(502, 'Assistant provider error')
  }

  if (!upstream.ok || !upstream.body) {
    if (useAtomic && reserved > 0) {
      const p = meter.reconcile!(user, -reserved).catch(() => undefined)
      waitUntil(p)
      await p
    }
    // Pass the provider's status on, never its raw body (it may echo the request).
    const message =
      upstream.status === 401 || upstream.status === 403
        ? 'Assistant key rejected by the provider'
        : upstream.status === 402
          ? 'Assistant quota exhausted'
          : upstream.status === 429
            ? 'Provider is busy, try again shortly'
            : 'Assistant provider error'
    return json(upstream.status === 429 ? 429 : 502, message)
  }

  return new Response(
    metered(upstream.body, raw.length, (tokens) => {
      const actualWeighted = Math.ceil(tokens * weight)
      if (useAtomic) {
        const delta = actualWeighted - reserved
        if (delta === 0) return Promise.resolve()
        const p = meter.reconcile!(user, delta).catch(() => undefined)
        waitUntil(p)
        return p
      }
      const p = meter.record(user, actualWeighted, 1, hard).catch(() => undefined)
      waitUntil(p)
      return p
    }),
    {
      status: 200,
      headers: {
        ...CORS,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    },
  )
}

/**
 * The provider's stream, passed through unchanged, noting the `usage` it reports at the end. When
 * it ends, or the reader stops early, `record` gets the tokens: the reported total, else a guess
 * from the characters (about 3 per token), so a cancelled answer is not free.
 */
function metered(
  body: ReadableStream<Uint8Array>,
  promptChars: number,
  record: (tokens: number) => Promise<void>,
): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  let answerChars = 0
  let reported: number | null = null
  let done = false
  const finish = async () => {
    if (done) return
    done = true
    await record(reported ?? Math.ceil((promptChars + answerChars) / 3)).catch(() => undefined)
  }
  const scan = (text: string) => {
    pending += text
    for (let i = pending.indexOf('\n'); i >= 0; i = pending.indexOf('\n')) {
      const line = pending.slice(0, i).trim()
      pending = pending.slice(i + 1)
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      try {
        const parsed = JSON.parse(payload) as {
          usage?: { total_tokens?: number; prompt_cache_hit_tokens?: number }
          choices?: Array<{
            delta?: {
              content?: unknown
              reasoning_content?: unknown
              tool_calls?: Array<{ function?: { name?: unknown; arguments?: unknown } }>
            }
          }>
        }
        // The provider's cache serves a repeated start of the prompt (the rules and the tools,
        // sent on every step) for a tenth of the price; the allowance counts it the same way.
        if (typeof parsed.usage?.total_tokens === 'number') {
          const cached = parsed.usage.prompt_cache_hit_tokens ?? 0
          reported = parsed.usage.total_tokens - Math.floor(cached * 0.9)
        }
        if (Array.isArray(parsed.choices)) {
          for (const choice of parsed.choices) {
            const delta = choice?.delta
            if (!delta) continue
            if (typeof delta.content === 'string') answerChars += delta.content.length
            if (typeof delta.reasoning_content === 'string') {
              answerChars += delta.reasoning_content.length
            }
            if (Array.isArray(delta.tool_calls)) {
              for (const tc of delta.tool_calls) {
                if (typeof tc?.function?.name === 'string') answerChars += tc.function.name.length
                if (typeof tc?.function?.arguments === 'string') {
                  answerChars += tc.function.arguments.length
                }
              }
            }
          }
        }
      } catch {
        // ignore non-JSON SSE lines
      }
    }
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let chunk: ReadableStreamReadResult<Uint8Array>
      try {
        chunk = await reader.read()
      } catch (err) {
        await finish()
        throw err
      }
      if (chunk.done) {
        const rest = decoder.decode()
        if (rest || pending) scan(`${rest}\n`)
        await finish()
        controller.close()
        return
      }
      scan(decoder.decode(chunk.value, { stream: true }))
      controller.enqueue(chunk.value)
    },
    async cancel(reason) {
      await finish()
      await reader.cancel(reason)
    },
  })
}
