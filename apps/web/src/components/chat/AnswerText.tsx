import type { StoredCitation } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Check, Copy, Maximize2 } from 'lucide-react'
import {
  type CSSProperties,
  Fragment,
  memo,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { RevealClock } from '../../lib/reveal'
import { readFixnoteTheme, subscribeFixnoteTheme } from '../editor/app-sandbox'
import { openMermaidLightbox } from '../editor/mermaid-block'
import { isMermaidLanguage, mountMermaidSvg, renderMermaidSvg } from '../editor/mermaid-render'

/**
 * A small, safe Markdown subset for assistant answers: paragraphs, lists, headings, fenced code
 * blocks (including live Mermaid diagrams), **bold**, *italic*, `code`, and [n] citations as
 * buttons. Everything becomes React elements (and sanitized SVG DOM for Mermaid); model output
 * never reaches raw innerHTML.
 *
 * While an answer types itself in (`clock`), each word is a span keyed by where it starts in the
 * answer and fades in when it is shown; a word that re-mounts (a paragraph turning into a list,
 * a bold span closing) picks its fade up where it was. Finished blocks are memoized, so a frame
 * re-renders only the block being written.
 */

interface Ctx {
  citations: StoredCitation[]
  onCite: (c: StoredCitation) => void
  clock: RevealClock | null
}

/** Starts a fade at the moment `offset` was shown (a negative delay if that was a while ago). */
function fade(ctx: Ctx, offset: number): { className?: string; style?: CSSProperties } {
  if (!ctx.clock) return {}
  const ago = performance.now() - ctx.clock.at(offset)
  return { className: 'fx-word', style: ago > 16 ? { animationDelay: `${-ago}ms` } : undefined }
}

/** Plain text, word by word while it types in. */
function words(text: string, start: number, ctx: Ctx): ReactNode {
  if (!ctx.clock || !text) return text
  const out: ReactNode[] = []
  for (const m of text.matchAll(/\s*\S+\s*|\s+/g)) {
    const at = start + (m.index ?? 0)
    out.push(
      <span key={at} {...fade(ctx, at)}>
        {m[0]}
      </span>,
    )
  }
  return out
}

function inline(text: string, start: number, ctx: Ctx): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[\d+(?:\s*,\s*\d+)*\])/g
  let last = 0
  for (const m of text.matchAll(re)) {
    const token = m[0]
    const at = m.index ?? 0
    const key = start + at
    if (at > last)
      out.push(
        <Fragment key={start + last}>{words(text.slice(last, at), start + last, ctx)}</Fragment>,
      )
    if (token.startsWith('**'))
      out.push(<strong key={key}>{words(token.slice(2, -2), key + 2, ctx)}</strong>)
    else if (token.startsWith('`'))
      out.push(
        <code key={key} {...fade(ctx, key)}>
          {token.slice(1, -1)}
        </code>,
      )
    else if (token.startsWith('*'))
      out.push(<em key={key}>{words(token.slice(1, -1), key + 1, ctx)}</em>)
    else {
      let i = 0
      for (const n of token
        .slice(1, -1)
        .split(',')
        .map((x) => Number(x.trim()))) {
        const c = ctx.citations.find((x) => x.n === n)
        const look = fade(ctx, key)
        out.push(
          c ? (
            <button
              key={`${key}-${i++}`}
              type="button"
              onClick={() => ctx.onCite(c)}
              title={c.title}
              style={look.style}
              className={`mx-0.5 inline-flex h-4 min-w-4 -translate-y-px items-center justify-center rounded bg-brand/12 px-1 align-middle text-[10px] font-semibold text-brand hover:bg-brand/20 ${look.className ?? ''}`}
            >
              {n}
            </button>
          ) : (
            <Fragment key={`${key}-${i++}`}>[{n}]</Fragment>
          ),
        )
      }
    }
    last = at + token.length
  }
  if (last < text.length)
    out.push(<Fragment key={start + last}>{words(text.slice(last), start + last, ctx)}</Fragment>)
  return out
}

const LIST_MARK = /^\s*(?:[-*•]|\d+[.)])\s+/
const FENCE_RE = /^```([^\n`]*)\r?\n([\s\S]*?)\r?\n```[ \t]*$/gm

type Segment =
  | { kind: 'prose'; src: string; at: number }
  | { kind: 'code'; lang: string; code: string; at: number }

function splitFences(text: string): Segment[] {
  const out: Segment[] = []
  let last = 0
  for (const m of text.matchAll(FENCE_RE)) {
    const at = m.index ?? 0
    if (at > last) {
      out.push({ kind: 'prose', src: text.slice(last, at), at: last })
    }
    out.push({
      kind: 'code',
      lang: (m[1] ?? '').trim(),
      code: m[2] ?? '',
      at,
    })
    last = at + m[0].length
  }
  if (last < text.length || out.length === 0) {
    out.push({ kind: 'prose', src: text.slice(last), at: last })
  }
  return out
}

/** Splits `text` at `sep`, keeping where each piece starts. */
function pieces(text: string, sep: RegExp, start: number): { src: string; at: number }[] {
  const out: { src: string; at: number }[] = []
  let last = 0
  for (const m of text.matchAll(sep)) {
    const at = m.index ?? 0
    out.push({ src: text.slice(last, at), at: start + last })
    last = at + m[0].length
  }
  out.push({ src: text.slice(last), at: start + last })
  return out
}

const ChatMermaidBlock = memo(function ChatMermaidBlock({ code }: { code: string }) {
  const { t } = useTranslation()
  const canvasRef = useRef<HTMLDivElement>(null)
  const [svg, setSvg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [themeMode, setThemeMode] = useState(() => readFixnoteTheme().mode)

  useEffect(() => subscribeFixnoteTheme((snap) => setThemeMode(snap.mode)), [])

  useEffect(() => {
    let alive = true
    void renderMermaidSvg(code, themeMode).then((res) => {
      if (!alive) return
      if (res.ok) {
        setSvg(res.svg)
        setError(null)
        if (canvasRef.current) mountMermaidSvg(canvasRef.current, res.svg, { fitWidth: true })
      } else {
        setSvg(null)
        setError(res.error || t('mermaid.syntaxError'))
      }
    })
    return () => {
      alive = false
    }
  }, [code, themeMode, t])

  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <div className="flex items-center justify-between gap-2 border-b bg-muted/50 px-2.5 py-1 text-[11px] text-muted-foreground">
        <span className="font-medium">{t('mermaid.label')}</span>
        <div className="flex items-center gap-0.5">
          {svg ? (
            <button
              type="button"
              onClick={() => openMermaidLightbox(svg, code)}
              title={t('mermaid.expand')}
              aria-label={t('mermaid.expand')}
              className="flex size-6 items-center justify-center rounded-md hover:bg-accent hover:text-foreground"
            >
              <Maximize2 className="size-3" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard
                .writeText(code)
                .then(() => {
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1500)
                })
                .catch(() => undefined)
            }}
            title={t('mermaid.copyCode')}
            aria-label={t('mermaid.copyCode')}
            className="flex size-6 items-center justify-center rounded-md hover:bg-accent hover:text-foreground"
          >
            {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
          </button>
        </div>
      </div>
      {error ? (
        <pre className="overflow-x-auto p-2.5 font-mono text-xs leading-relaxed text-foreground">
          <code>{code}</code>
        </pre>
      ) : (
        <div ref={canvasRef} className="flex justify-center overflow-x-auto p-3" />
      )}
    </div>
  )
})

const ChatCodeBlock = memo(function ChatCodeBlock({ lang, code }: { lang: string; code: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  if (isMermaidLanguage(lang)) return <ChatMermaidBlock code={code} />
  return (
    <div className="overflow-hidden rounded-lg border bg-muted/60">
      <div className="flex items-center justify-between gap-2 px-2.5 pt-1.5 text-[11px] text-muted-foreground">
        <span className="font-mono lowercase">{lang || 'code'}</span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard
              .writeText(code)
              .then(() => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              })
              .catch(() => undefined)
          }}
          title={t('menu.copy')}
          aria-label={t('menu.copy')}
          className="flex size-6 items-center justify-center rounded-md hover:bg-accent hover:text-foreground"
        >
          {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
        </button>
      </div>
      <pre className="overflow-x-auto px-3 pt-1 pb-2.5 font-mono text-xs leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  )
})

const Block = memo(function Block({
  src,
  at,
  citations,
  onCite,
  clock,
  tail,
}: {
  src: string
  at: number
  citations: StoredCitation[]
  onCite: (c: StoredCitation) => void
  clock: RevealClock | null
  tail?: ReactNode
}) {
  const ctx: Ctx = { citations, onCite, clock }
  const lines = pieces(src, /\n/g, at).filter((l) => l.src.trim())
  const isList = lines.length > 0 && lines.every((l) => LIST_MARK.test(l.src))
  if (isList) {
    const ordered = /^\s*\d/.test(lines[0]?.src ?? '')
    const items = lines.map((l, li) => {
      const mark = l.src.match(LIST_MARK)?.[0].length ?? 0
      return (
        <li key={l.at}>
          {inline(l.src.slice(mark), l.at + mark, ctx)}
          {li === lines.length - 1 ? tail : null}
        </li>
      )
    })
    return ordered ? (
      <ol className="list-decimal space-y-1 pl-5">{items}</ol>
    ) : (
      <ul className="list-disc space-y-1 pl-5">{items}</ul>
    )
  }
  return (
    <p className="whitespace-pre-wrap">
      {lines.map((l, li) => {
        const heading = l.src.match(/^#{1,6}\s+/)?.[0].length ?? 0
        return (
          <Fragment key={l.at}>
            {li ? '\n' : null}
            {heading ? (
              <strong>{inline(l.src.slice(heading), l.at + heading, ctx)}</strong>
            ) : (
              inline(l.src, l.at, ctx)
            )}
          </Fragment>
        )
      })}
      {tail}
    </p>
  )
})

/** The soft caret at the end of an answer that is still typing. */
function Caret() {
  return <span aria-hidden className="fx-caret" />
}

export function AnswerText({
  text,
  citations,
  onCite,
  clock = null,
  typing = false,
}: {
  text: string
  citations: StoredCitation[]
  onCite: (c: StoredCitation) => void
  /** Set while the answer types itself in (`useReveal`). */
  clock?: RevealClock | null
  /** Shows a caret after the last word. */
  typing?: boolean
}) {
  const segments = splitFences(text)
  return (
    <div data-selectable className="space-y-2 text-[14px] leading-relaxed">
      {segments.map((seg, si) => {
        const isLastSeg = si === segments.length - 1
        if (seg.kind === 'code') {
          return (
            <Fragment key={`code-${seg.at}`}>
              <ChatCodeBlock lang={seg.lang} code={seg.code} />
              {typing && isLastSeg ? <Caret /> : null}
            </Fragment>
          )
        }
        const blocks = pieces(seg.src, /\n\s*\n/g, seg.at).filter(
          (b, idx, arr) => b.src.trim() || (isLastSeg && idx === arr.length - 1 && typing),
        )
        return blocks.map((b, bi) => (
          <Block
            // biome-ignore lint/suspicious/noArrayIndexKey: blocks only grow at the end
            key={`prose-${seg.at}-${bi}`}
            src={b.src}
            at={b.at}
            citations={citations}
            onCite={onCite}
            clock={clock}
            tail={typing && isLastSeg && bi === blocks.length - 1 ? <Caret /> : undefined}
          />
        ))
      })}
    </div>
  )
}
