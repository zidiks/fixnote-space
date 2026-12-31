import type { EditAction } from '@fixnote/ai'
import {
  containsProtectedReference,
  type DiffPart,
  diffWords,
  redactProtectedReferences,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  isApple,
  Kbd,
} from '@fixnote/ui'
import type { Editor } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import {
  ArrowLeft,
  ArrowUp,
  CheckCheck,
  ChevronRight,
  FilePlus2,
  Languages,
  LayoutList,
  MessageSquarePlus,
  Scissors,
  Sparkles,
  SpellCheck,
  Trash2,
  WandSparkles,
} from 'lucide-react'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { useUi } from '../../app/store'
import { unavailableText } from '../../lib/assistant/assistant'
import { proposeEdit } from '../../lib/assistant/edit'
import type { LlmUnavailable } from '../../lib/assistant/llm'
import { localOomText, offlineText, useLlm } from '../../lib/assistant/llm'
import { useRepo } from '../../lib/db'
import { aiRefusalText } from '../../lib/plan'
import { useInvalidateNotes } from '../../lib/queries'
import {
  type AiRange,
  getAiRange,
  rangeMarkdown,
  replaceWithMarkdown,
  setAiRange,
} from './ai-range'
import { getEditorView } from './editor-view'
import { FormatBar } from './FormatBar'

type Target = 'selection' | 'note'

type Phase =
  | { kind: 'ask' }
  | { kind: 'running'; text: string }
  | { kind: 'review'; proposal: string }
  | { kind: 'error'; message: string }
  | { kind: 'unavailable'; reason: LlmUnavailable }

export interface AiAnchorRect {
  left: number
  top: number
  bottom: number
}

interface Session {
  target: Target
  original: string
  phase: Phase
  anchorRect?: AiAnchorRect
  last?: { action: EditAction; instruction?: string }
}

export interface AiEditHandle {
  /** Opens the AI popover for the selection, or for the whole note when nothing is selected. */
  open(
    target?: Target,
    action?: EditAction,
    opts?: { range?: AiRange; anchorRect?: AiAnchorRect; instruction?: string },
  ): void
}

const CONTEXT_CHARS = 600

/**
 * The AI edit flow: select text (or take the whole note), pick an action or type an instruction,
 * review the suggestion as a word diff, accept or reject. Nothing touches the note before Accept,
 * and an accepted edit is one undo step.
 */
export function useAiEdit(
  editor: Editor | null,
  noteTitle: string,
  /** An accepted edit, as whole-note Markdown before and after (for the AI activity log). */
  onApplied?: (before: string, after: string) => void,
) {
  const { t } = useTranslation()
  const [session, setSession] = useState<Session | null>(null)
  const controller = useRef<AbortController | null>(null)
  const sessionRef = useRef(session)
  sessionRef.current = session

  // The ref follows at once, so code right after an update (auto-accept) sees the new phase.
  const update = useCallback((patch: Partial<Session>) => {
    const next = sessionRef.current ? { ...sessionRef.current, ...patch } : null
    sessionRef.current = next
    setSession(next)
  }, [])

  const dismiss = useCallback(() => {
    controller.current?.abort()
    controller.current = null
    if (!sessionRef.current) return
    sessionRef.current = null
    if (editor && !editor.isDestroyed) {
      setAiRange(editor, null)
    }
    setSession(null)
  }, [editor])

  const close = useCallback(() => {
    controller.current?.abort()
    controller.current = null
    sessionRef.current = null
    if (editor && !editor.isDestroyed) {
      setAiRange(editor, null)
      editor.commands.focus()
    }
    setSession(null)
  }, [editor])

  const run = useCallback(
    async (action: EditAction, instruction?: string) => {
      const s = sessionRef.current
      const range = editor ? getAiRange(editor) : null
      if (!editor || !s || !range) return
      if (containsProtectedReference(s.original) || rangeMarkdown(editor, range) !== s.original) {
        update({ phase: { kind: 'error', message: t('privacy.editOutside') } })
        return
      }
      controller.current?.abort()
      const ctrl = new AbortController()
      controller.current = ctrl
      update({ phase: { kind: 'running', text: '' }, last: { action, instruction } })
      const doc = editor.state.doc
      try {
        const result = await proposeEdit(
          {
            action,
            instruction,
            text: s.original,
            noteTitle,
            before: redactProtectedReferences(
              doc.textBetween(Math.max(0, range.from - CONTEXT_CHARS), range.from, '\n'),
            ),
            after: redactProtectedReferences(
              doc.textBetween(range.to, Math.min(doc.content.size, range.to + CONTEXT_CHARS), '\n'),
            ),
          },
          {
            signal: ctrl.signal,
            onText: (text) => update({ phase: { kind: 'running', text } }),
          },
        )
        if (ctrl.signal.aborted) return
        update({
          phase:
            result.kind === 'ok'
              ? { kind: 'review', proposal: result.text }
              : { kind: 'unavailable', reason: result.reason },
        })
        // "Accept edits" and "Auto" modes: an edit you asked for applies without the review step.
        if (
          result.kind === 'ok' &&
          useLlm.getState().mode !== 'ask' &&
          result.text.trim() !== s.original.trim()
        ) {
          acceptRef.current(true)
        }
      } catch (err) {
        if (ctrl.signal.aborted) {
          if (controller.current === ctrl || controller.current === null)
            update({ phase: { kind: 'ask' } })
          return
        }
        update({
          phase: {
            kind: 'error',
            message:
              aiRefusalText(err) ??
              localOomText(err) ??
              offlineText(err) ??
              t('ai.error', { message: err instanceof Error ? err.message : String(err) }),
          },
        })
      } finally {
        if (controller.current === ctrl) controller.current = null
      }
    },
    [editor, noteTitle, t, update],
  )

  const open = useCallback(
    (
      target: Target = 'selection',
      action?: EditAction,
      opts?: { range?: AiRange; anchorRect?: AiAnchorRect; instruction?: string },
    ) => {
      if (!editor || editor.isDestroyed) return
      const explicit = opts?.range
      const { from, to, empty } = editor.state.selection
      const whole = target === 'note' || (!explicit && empty)
      const range: AiRange = whole
        ? { from: 0, to: editor.state.doc.content.size }
        : explicit
          ? explicit
          : { from, to }
      setAiRange(editor, range)
      const original = rangeMarkdown(editor, range)
      const next: Session = {
        target: whole ? 'note' : 'selection',
        original,
        phase: { kind: 'ask' },
        anchorRect: opts?.anchorRect,
      }
      sessionRef.current = next
      setSession(next)
      if (action) void run(action, opts?.instruction)
    },
    [editor, run],
  )

  const accept = useCallback(
    (auto = false) => {
      const s = sessionRef.current
      if (!editor || !s || s.phase.kind !== 'review') return
      const range = getAiRange(editor)
      if (!range || rangeMarkdown(editor, range) !== s.original) {
        update({ phase: { kind: 'error', message: t('ai.changed') } })
        return
      }
      if (containsProtectedReference(s.original) || containsProtectedReference(s.phase.proposal)) {
        update({ phase: { kind: 'error', message: t('privacy.editOutside') } })
        return
      }
      const before = editor.getMarkdown()
      replaceWithMarkdown(editor, range, s.phase.proposal)
      const after = editor.getMarkdown()
      onApplied?.(before, after)
      setSession(null)
      editor.commands.focus()
      if (auto) {
        // Undo is the editor's own step back, as long as nothing was typed since.
        toast(t('ai.autoApplied'), {
          duration: 8000,
          action: {
            label: t('ai.undo'),
            onClick: () => {
              if (editor.isDestroyed || editor.getMarkdown() !== after) {
                toast(t('audit.changed'))
                return
              }
              editor.commands.undo()
            },
          },
        })
      }
    },
    [editor, t, update, onApplied],
  )
  const acceptRef = useRef(accept)
  acceptRef.current = accept

  const stop = useCallback(() => {
    controller.current?.abort()
  }, [])

  // Leaving the note closes the popover and cancels a request in flight.
  useEffect(() => () => controller.current?.abort(), [])

  return { session, open, run, accept, close, dismiss, stop }
}

type AiEdit = ReturnType<typeof useAiEdit>

const mod = isApple ? '⌘' : 'Ctrl'

function DiffSpan({ part }: { part: DiffPart }) {
  if (part.kind === 'same') return <span>{part.text}</span>
  if (part.kind === 'del')
    return (
      <del className="rounded-sm bg-destructive/12 text-destructive line-through decoration-destructive/60">
        {part.text}
      </del>
    )
  return <ins className="rounded-sm bg-success/15 text-success no-underline">{part.text}</ins>
}

/** A word diff: deleted text struck out in red, added text in green. */
export function DiffView({ parts, className }: { parts: DiffPart[]; className?: string }) {
  return (
    <div
      className={cn(
        'max-h-72 overflow-y-auto whitespace-pre-wrap break-words px-3 py-2.5 text-sm leading-relaxed',
        className,
      )}
    >
      {parts.map((p, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: diff parts have no identity and never reorder
        <DiffSpan key={i} part={p} />
      ))}
    </div>
  )
}

function ActionButton({
  icon: Icon,
  label,
  trailing,
  onClick,
  danger,
}: {
  icon: typeof Sparkles
  label: string
  trailing?: ReactNode
  onClick: () => void
  danger?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-sm px-2.5 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent [&_svg]:size-4 [&_svg]:text-muted-foreground',
        danger && 'text-destructive [&_svg]:text-destructive',
      )}
    >
      <Icon />
      <span className="flex-1 truncate">{label}</span>
      {trailing}
    </button>
  )
}

interface TranslateLanguage {
  /** Sent to the model as the target language name. */
  name: string
  /** Native label shown in the list. */
  label: string
  /** Multilingual aliases for quick filtering in EN / RU / ES. */
  aliases: string
}

const TRANSLATE_LANGUAGES: readonly TranslateLanguage[] = [
  { name: 'English', label: 'English', aliases: 'english английский англ inglés ingles en' },
  { name: 'Russian', label: 'Русский', aliases: 'russian русский рус ruso ru' },
  { name: 'Spanish', label: 'Español', aliases: 'spanish español espanol испанский исп es' },
  { name: 'German', label: 'Deutsch', aliases: 'german deutsch немецкий нем alemán aleman de' },
  {
    name: 'French',
    label: 'Français',
    aliases: 'french français francais французский франц francés frances fr',
  },
  {
    name: 'Portuguese',
    label: 'Português',
    aliases: 'portuguese português portugues португальский порт pt',
  },
  { name: 'Italian', label: 'Italiano', aliases: 'italian italiano итальянский итал it' },
  {
    name: 'Ukrainian',
    label: 'Українська',
    aliases: 'ukrainian українська украинский укр ucraniano uk ua',
  },
  { name: 'Chinese', label: '中文', aliases: 'chinese 中文 китайский кит chino zh' },
  {
    name: 'Japanese',
    label: '日本語',
    aliases: 'japanese 日本語 японский япон japonés japones ja jp',
  },
  { name: 'Korean', label: '한국어', aliases: 'korean 한국어 корейский кор coreano ko kr' },
  { name: 'Polish', label: 'Polski', aliases: 'polish polski польский пол polaco pl' },
  { name: 'Turkish', label: 'Türkçe', aliases: 'turkish türkçe turkce турецкий тур turco tr' },
]

const RECENT_LANGS_KEY = 'fixnote.ai-translate-recent'
const MAX_RECENT_LANGS = 3

function readRecentLanguages(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_LANGS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function rememberRecentLanguage(name: string) {
  const trimmed = name.trim()
  if (!trimmed) return
  try {
    const lower = trimmed.toLowerCase()
    const next = [trimmed, ...readRecentLanguages().filter((x) => x.toLowerCase() !== lower)].slice(
      0,
      MAX_RECENT_LANGS,
    )
    localStorage.setItem(RECENT_LANGS_KEY, JSON.stringify(next))
  } catch {
    // Storage unavailable (private mode).
  }
}

function languageLabel(name: string): string {
  const found = TRANSLATE_LANGUAGES.find((l) => l.name.toLowerCase() === name.toLowerCase())
  return found ? found.label : name
}

function TranslatePicker({
  onBack,
  onSelect,
}: {
  onBack: () => void
  onSelect: (language: string) => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const recent = useMemo(() => readRecentLanguages(), [])

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true })
  }, [])

  const q = query.trim()
  const lower = q.toLowerCase()

  const { recentItems, mainItems, customOption } = useMemo(() => {
    if (!lower) {
      const recentSet = new Set(recent.map((r) => r.toLowerCase()))
      return {
        recentItems: recent.map((name) => ({ name, label: languageLabel(name) })),
        mainItems: TRANSLATE_LANGUAGES.filter((l) => !recentSet.has(l.name.toLowerCase())).map(
          (l) => ({ name: l.name, label: l.label }),
        ),
        customOption: null as { name: string; label: string } | null,
      }
    }
    const matched = TRANSLATE_LANGUAGES.filter(
      (l) =>
        l.label.toLowerCase().includes(lower) ||
        l.name.toLowerCase().includes(lower) ||
        l.aliases.includes(lower),
    ).map((l) => ({ name: l.name, label: l.label }))
    const exactMatch = matched.some(
      (m) => m.label.toLowerCase() === lower || m.name.toLowerCase() === lower,
    )
    return {
      recentItems: [] as { name: string; label: string }[],
      mainItems: matched,
      customOption: exactMatch
        ? null
        : { name: q, label: t('ai.translateCustom', { language: q }) },
    }
  }, [lower, q, recent, t])

  const allItems = useMemo(
    () => [...recentItems, ...mainItems, ...(customOption ? [customOption] : [])],
    [recentItems, mainItems, customOption],
  )
  const safeActiveIndex = Math.min(activeIndex, Math.max(0, allItems.length - 1))

  const pick = (name: string) => {
    const clean = name.trim()
    if (!clean) return
    rememberRecentLanguage(clean)
    onSelect(clean)
  }

  return (
    <div className="p-1.5">
      <div className="flex items-center gap-1.5 rounded-lg px-1">
        <Button
          size="icon-xs"
          variant="ghost"
          onClick={onBack}
          aria-label={t('nav.back')}
          className="shrink-0"
        >
          <ArrowLeft />
        </Button>
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'ArrowDown' && allItems.length) {
              e.preventDefault()
              setActiveIndex((safeActiveIndex + 1) % allItems.length)
            } else if (e.key === 'ArrowUp' && allItems.length) {
              e.preventDefault()
              setActiveIndex((safeActiveIndex - 1 + allItems.length) % allItems.length)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              const target = allItems[safeActiveIndex]?.name ?? q
              if (target) pick(target)
            }
          }}
          placeholder={t('ai.translateSearch')}
          aria-label={t('ai.translateSearch')}
          className="h-10 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
        {q ? (
          <Button
            size="icon-xs"
            variant="default"
            onClick={() => pick(allItems[safeActiveIndex]?.name ?? q)}
            aria-label={t('ai.translate')}
          >
            <ArrowUp />
          </Button>
        ) : null}
      </div>
      <div className="mt-1 max-h-60 overflow-y-auto border-t pt-1">
        {recentItems.length ? (
          <>
            <p className="px-2.5 pt-1 pb-0.5 text-[11px] font-medium text-muted-foreground">
              {t('ai.translateRecent')}
            </p>
            {recentItems.map((item, idx) => (
              <button
                key={`recent:${item.name}`}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => pick(item.name)}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-sm px-2.5 py-1.5 text-left text-sm outline-none',
                  safeActiveIndex === idx
                    ? 'bg-accent text-accent-foreground'
                    : 'hover:bg-accent/60',
                )}
              >
                <Languages className="size-4 text-muted-foreground" />
                <span className="truncate">{item.label}</span>
              </button>
            ))}
            <div className="my-1 border-t" />
          </>
        ) : null}
        {mainItems.map((item, i) => {
          const idx = recentItems.length + i
          return (
            <button
              key={item.name}
              type="button"
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => pick(item.name)}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-sm px-2.5 py-1.5 text-left text-sm outline-none',
                safeActiveIndex === idx ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
              )}
            >
              <Languages className="size-4 text-muted-foreground" />
              <span className="truncate">{item.label}</span>
            </button>
          )
        })}
        {customOption ? (
          <button
            type="button"
            onMouseEnter={() => setActiveIndex(recentItems.length + mainItems.length)}
            onClick={() => pick(customOption.name)}
            className={cn(
              'flex w-full items-center gap-2.5 rounded-sm px-2.5 py-1.5 text-left text-sm outline-none',
              safeActiveIndex === recentItems.length + mainItems.length
                ? 'bg-accent text-accent-foreground'
                : 'hover:bg-accent/60',
            )}
          >
            <Languages className="size-4 text-brand" />
            <span className="truncate">{customOption.label}</span>
          </button>
        ) : null}
      </div>
    </div>
  )
}

/** What the popover shows in each phase; shared by the selection popover and the note dialog. */
function AiEditBody({
  ai,
  pickingLang,
  setPickingLang,
  onNewNote,
  onDelete,
}: {
  ai: AiEdit
  pickingLang: boolean
  setPickingLang: (open: boolean) => void
  onNewNote: () => void
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const openSettings = useUi((s) => s.openSettings)
  const [instruction, setInstruction] = useState('')
  const askInputRef = useRef<HTMLInputElement>(null)
  const s = ai.session
  const isAsking = s?.phase.kind === 'ask' && !pickingLang
  useEffect(() => {
    if (isAsking) askInputRef.current?.focus({ preventScroll: true })
  }, [isAsking])
  if (!s) return null
  const phase = s.phase
  const retry = () => (s.last ? void ai.run(s.last.action, s.last.instruction) : undefined)

  if (phase.kind === 'ask') {
    if (pickingLang) {
      return (
        <TranslatePicker
          onBack={() => setPickingLang(false)}
          onSelect={(lang) => {
            setPickingLang(false)
            void ai.run('translate', lang)
          }}
        />
      )
    }
    const submit = () => {
      const text = instruction.trim()
      if (text) void ai.run('custom', text)
    }
    const lastLang = readRecentLanguages()[0]
    return (
      <div className="p-1.5">
        <div className="flex items-center gap-2 rounded-lg px-2">
          <Sparkles className="size-4 shrink-0 text-brand" />
          <input
            ref={askInputRef}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submit()
              }
            }}
            placeholder={s.target === 'note' ? t('ai.placeholderNote') : t('ai.placeholder')}
            aria-label={s.target === 'note' ? t('ai.placeholderNote') : t('ai.placeholder')}
            className="h-10 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <Button
            size="icon-xs"
            variant={instruction.trim() ? 'default' : 'ghost'}
            disabled={!instruction.trim()}
            onClick={submit}
            aria-label={t('ai.button')}
          >
            <ArrowUp />
          </Button>
        </div>
        <div className="mt-1 border-t pt-1">
          {s.target === 'note' ? (
            <ActionButton
              icon={LayoutList}
              label={t('ai.structure')}
              onClick={() => void ai.run('structure')}
            />
          ) : null}
          <ActionButton
            icon={WandSparkles}
            label={t('ai.rewrite')}
            onClick={() => void ai.run('rewrite')}
          />
          <ActionButton
            icon={Scissors}
            label={t('ai.shorten')}
            onClick={() => void ai.run('shorten')}
          />
          {s.target === 'selection' ? (
            <ActionButton
              icon={LayoutList}
              label={t('ai.reformat')}
              onClick={() => void ai.run('reformat')}
            />
          ) : null}
          <ActionButton icon={SpellCheck} label={t('ai.fix')} onClick={() => void ai.run('fix')} />
          <ActionButton
            icon={Languages}
            label={t('ai.translate')}
            trailing={
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                {lastLang ? <span>{languageLabel(lastLang)}</span> : null}
                <ChevronRight className="size-3.5" />
              </span>
            }
            onClick={() => setPickingLang(true)}
          />
        </div>
        {s.target === 'selection' ? (
          <div className="mt-1 border-t pt-1">
            <ActionButton icon={FilePlus2} label={t('ai.newNote')} onClick={onNewNote} />
            <ActionButton icon={Trash2} label={t('ai.delete')} danger onClick={onDelete} />
          </div>
        ) : null}
      </div>
    )
  }

  if (phase.kind === 'running') {
    return (
      <div>
        <div className="flex items-center gap-2 border-b px-3 py-2 text-sm text-muted-foreground">
          <Sparkles className="size-4 animate-pulse text-brand" />
          <span className="flex-1">{t('ai.thinking')}</span>
          <Button size="sm" variant="ghost" className="h-7" onClick={ai.stop}>
            {t('ai.stop')}
          </Button>
        </div>
        {phase.text ? (
          <div className="max-h-72 overflow-y-auto whitespace-pre-wrap px-3 py-2.5 text-sm text-muted-foreground">
            {phase.text}
          </div>
        ) : null}
      </div>
    )
  }

  if (phase.kind === 'review') {
    const unchanged = phase.proposal.trim() === s.original.trim()
    return (
      <div>
        {unchanged ? (
          <p className="px-3 py-3 text-sm text-muted-foreground">{t('ai.noChanges')}</p>
        ) : (
          <DiffView parts={diffWords(s.original, phase.proposal)} />
        )}
        <div className="flex flex-wrap items-center gap-1.5 border-t px-2 py-2">
          {unchanged ? null : (
            <Button size="sm" autoFocus onClick={() => ai.accept()}>
              <CheckCheck />
              {t('ai.accept')}
              <Kbd className="ml-1 bg-white/20 text-inherit">↵</Kbd>
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={ai.close}>
            {t('ai.reject')}
            <Kbd className="ml-1">Esc</Kbd>
          </Button>
          <Button size="sm" variant="ghost" onClick={retry}>
            {t('ai.retry')}
          </Button>
        </div>
      </div>
    )
  }

  if (phase.kind === 'unavailable') {
    const signIn = phase.reason === 'signed-out'
    return (
      <div className="space-y-2 p-3">
        <p className="text-sm text-muted-foreground">
          {signIn ? t('ai.signIn') : unavailableText(phase.reason)}
        </p>
        <Button
          size="sm"
          onClick={() => {
            ai.close()
            openSettings(signIn ? 'account' : 'ai')
          }}
        >
          {signIn ? t('chat.signInButton') : t('aiProvider.openSettings')}
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-2 p-3">
      <p className="text-sm text-destructive">{phase.message}</p>
      <div className="flex gap-1.5">
        {s.last ? (
          <Button size="sm" onClick={retry}>
            {t('ai.retry')}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={ai.close}>
          {t('ai.reject')}
        </Button>
      </div>
    </div>
  )
}

function isValidCoord(rect: { left: number; top: number; bottom: number } | null): boolean {
  return Boolean(rect && (rect.left !== 0 || rect.top !== 0 || rect.bottom !== 0))
}

/**
 * Resolves the visible viewport bounding box of an AI edit range.
 * Prefers actual visible DOM client rects (ignoring hidden/folded sublists and using the
 * visual left edge across multi-line selections) and falls back cleanly to ProseMirror coords
 * or the explicit block anchor rect.
 */
function measureAiAnchorRect(
  editor: Editor,
  range: AiRange,
  fallback?: AiAnchorRect,
): AiAnchorRect | null {
  const view = getEditorView(editor)
  if (view) {
    try {
      const startDom = view.domAtPos(range.from)
      const endDom = view.domAtPos(range.to)
      const domRange = document.createRange()
      domRange.setStart(startDom.node, startDom.offset)
      domRange.setEnd(endDom.node, endDom.offset)
      const visibleRects = [...domRange.getClientRects()].filter(
        (r) => (r.width > 0 || r.height > 0) && (r.left !== 0 || r.top !== 0 || r.bottom !== 0),
      )
      if (visibleRects.length > 0) {
        let left = Number.POSITIVE_INFINITY
        let top = Number.POSITIVE_INFINITY
        let bottom = Number.NEGATIVE_INFINITY
        for (const r of visibleRects) {
          if (r.left < left) left = r.left
          if (r.top < top) top = r.top
          if (r.bottom > bottom) bottom = r.bottom
        }
        return { left, top, bottom }
      }
    } catch {
      // Fall through to ProseMirror coordinate measurement.
    }

    try {
      const start = view.coordsAtPos(range.from)
      const end = view.coordsAtPos(range.to)
      const startOk = isValidCoord(start)
      const endOk = isValidCoord(end)
      if (startOk && endOk) {
        return {
          left: Math.min(start.left, end.left),
          top: Math.min(start.top, end.top),
          bottom: Math.max(start.bottom, end.bottom),
        }
      }
      if (startOk) return { left: start.left, top: start.top, bottom: start.bottom }
      if (endOk) return { left: end.left, top: end.top, bottom: end.bottom }
    } catch {
      // Fall through to fallback rect.
    }
  }

  return fallback && isValidCoord(fallback) ? fallback : null
}

interface FloatingPlacement {
  left: number
  top?: number
  bottom?: number
  origin: 'top left' | 'bottom left'
}

function computeFloatingPlacement(
  editor: Editor,
  panel: HTMLDivElement | null,
  fallback?: AiAnchorRect,
): FloatingPlacement | null {
  if (editor.isDestroyed) return null
  const range = getAiRange(editor)
  if (!range) return null
  const anchor = measureAiAnchorRect(editor, range, fallback)
  if (!anchor) return null
  const width = panel?.offsetWidth || Math.min(440, window.innerWidth - 16)
  const height = panel?.offsetHeight || 280
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))
  // Clamp anchor to visible viewport bounds so very tall blocks still anchor cleanly in view.
  const visibleTop = Math.max(12, Math.min(anchor.top, window.innerHeight - 12))
  const visibleBottom = Math.max(12, Math.min(anchor.bottom, window.innerHeight - 12))
  const below = visibleBottom + 8
  if (below + height > window.innerHeight - 8 && visibleTop - 8 - height > 8) {
    return { left, bottom: window.innerHeight - visibleTop + 8, origin: 'bottom left' }
  }
  return {
    left,
    top: Math.max(8, Math.min(below, window.innerHeight - height - 8)),
    origin: 'top left',
  }
}

/** Fixed-position panel under (or above) the text being edited; follows scroll and edits. */
function FloatingPanel({
  editor,
  fallbackAnchor,
  canDismissOutside = true,
  onDismissOutside,
  children,
}: {
  editor: Editor
  fallbackAnchor?: AiAnchorRect
  canDismissOutside?: boolean
  onDismissOutside?: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<FloatingPlacement | null>(() =>
    computeFloatingPlacement(editor, null, fallbackAnchor),
  )

  useEffect(() => {
    if (!canDismissOutside || !onDismissOutside) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (ref.current?.contains(target)) return
      if (
        target instanceof Element &&
        target.closest('[data-sonner-toaster], [data-radix-popper-content-wrapper]')
      ) {
        return
      }
      onDismissOutside()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [canDismissOutside, onDismissOutside])

  useLayoutEffect(() => {
    let frame = 0
    const apply = () => {
      const next = computeFloatingPlacement(editor, ref.current, fallbackAnchor)
      if (!next) return
      setPos((prev) =>
        prev &&
        prev.left === next.left &&
        prev.top === next.top &&
        prev.bottom === next.bottom &&
        prev.origin === next.origin
          ? prev
          : next,
      )
    }
    const place = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(apply)
    }
    // Measure synchronously before first paint so the popover never flashes or flies from top-left.
    apply()
    const observer = new ResizeObserver(place)
    if (ref.current) observer.observe(ref.current)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    editor.on('transaction', place)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      editor.off('transaction', place)
    }
  }, [editor, fallbackAnchor])

  if (!pos) return null

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-modal="false"
      style={{
        left: pos.left,
        top: pos.top,
        bottom: pos.bottom,
        transformOrigin: pos.origin,
      }}
      className="fixed z-40 w-[min(440px,calc(100vw-16px))] overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-float animate-in fade-in-0 zoom-in-[0.98] duration-100 ease-out"
    >
      {children}
    </div>,
    document.body,
  )
}

/**
 * The selection pill ("Ask AI") and the popover or dialog it opens. Rendered next to the editor.
 */
export function AiEditLayer({
  editor,
  ai,
  onLink,
  onComment,
  hideBubble = false,
}: {
  editor: Editor
  ai: AiEdit
  onLink?: () => void
  onComment?: () => void
  hideBubble?: boolean
}) {
  const { t } = useTranslation()
  const repo = useRepo()
  const invalidate = useInvalidateNotes()
  const navigate = useUi((s) => s.navigate)
  const s = ai.session
  const [pickingLang, setPickingLang] = useState(false)
  const activeRef = useRef(false)
  activeRef.current = s !== null || hideBubble

  // Esc and Mod+Enter work wherever focus is while the popover is open: after an action button
  // disappears, focus falls back to the page.
  const phaseKind = s?.phase.kind
  useEffect(() => {
    if (phaseKind !== 'ask') setPickingLang(false)
  }, [phaseKind])

  const newNote = async () => {
    const content = s?.original.trim()
    ai.close()
    if (!content) return
    const note = await repo.createNote({ content })
    void invalidate()
    toast(t('ai.noteCreated'), {
      description: note.title,
      action: { label: t('ai.open'), onClick: () => navigate({ kind: 'note', id: note.id }) },
    })
  }

  const deleteSelection = () => {
    const range = getAiRange(editor)
    ai.close()
    if (range) editor.chain().focus().deleteRange(range).run()
  }

  useEffect(() => {
    if (!phaseKind) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (pickingLang) setPickingLang(false)
        else if (phaseKind === 'running') ai.stop()
        else ai.close()
      } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && phaseKind === 'review') {
        e.preventDefault()
        ai.accept()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [phaseKind, pickingLang, ai.stop, ai.close, ai.accept])

  return (
    <>
      <BubbleMenu
        editor={editor}
        shouldShow={({ editor: e, state }) =>
          !activeRef.current && e.isEditable && e.isFocused && !state.selection.empty
        }
        options={{ placement: 'top-start', offset: 8 }}
      >
        <div className="flex items-center gap-0.5 rounded-full border bg-popover p-0.5 shadow-float">
          <button
            type="button"
            // Keep the editor selection: a mousedown here would otherwise blur it.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => ai.open('selection')}
            title={`${t('ai.shortcut')} (${mod}+Shift+E)`}
            className="flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium text-foreground hover:bg-accent pointer-coarse:h-9 [&_svg]:size-3.5 [&_svg]:text-brand"
          >
            <Sparkles />
            {t('ai.button')}
          </button>
          <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
          <FormatBar editor={editor} onLink={onLink} />
          {onComment ? (
            <>
              <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onComment}
                title={`${t('comments.add')} (${mod}+${isApple ? '⌥' : 'Alt+'}M)`}
                aria-label={t('comments.add')}
                className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground pointer-coarse:size-9 [&_svg]:size-3.5"
              >
                <MessageSquarePlus />
              </button>
            </>
          ) : null}
        </div>
      </BubbleMenu>

      {s?.target === 'selection' ? (
        <FloatingPanel
          editor={editor}
          fallbackAnchor={s.anchorRect}
          canDismissOutside={s.phase.kind !== 'running'}
          onDismissOutside={ai.close}
        >
          <AiEditBody
            ai={ai}
            pickingLang={pickingLang}
            setPickingLang={setPickingLang}
            onNewNote={() => void newNote()}
            onDelete={deleteSelection}
          />
        </FloatingPanel>
      ) : null}

      <Dialog open={s?.target === 'note'} onOpenChange={(o) => (o ? undefined : ai.close())}>
        <DialogContent className="max-w-2xl p-0" onEscapeKeyDown={(e) => e.preventDefault()}>
          <DialogTitle className="sr-only">{t('ai.title')}</DialogTitle>
          <DialogDescription className="sr-only">{t('ai.hint')}</DialogDescription>
          <AiEditBody
            ai={ai}
            pickingLang={pickingLang}
            setPickingLang={setPickingLang}
            onNewNote={() => void newNote()}
            onDelete={deleteSelection}
          />
        </DialogContent>
      </Dialog>
    </>
  )
}
