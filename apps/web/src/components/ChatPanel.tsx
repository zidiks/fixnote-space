import {
  type ChatEntry,
  type ChatScope,
  SEARCH_MODEL,
  type StoredCitation,
  voiceBlobKey,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import {
  Button,
  ConfirmDialog,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Kbd,
  Spinner,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@fixnote/ui'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import {
  AlignLeft,
  ArrowUp,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Ellipsis,
  FileText,
  Folder,
  Languages,
  Layers,
  ListChecks,
  ListOrdered,
  Mic,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import {
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useUi } from '../app/store'
import { useAccount } from '../lib/account/account'
import {
  ask,
  clearChat,
  enableSemantic,
  ensureChatLoaded,
  setScopeMode,
  stop,
  useAssistant,
  warmSemantic,
} from '../lib/assistant/assistant'
import { useLlm } from '../lib/assistant/llm'
import { fileSize } from '../lib/attachments'
import { useOpenNoteId } from '../lib/layout'
import { usePlatform } from '../lib/platform'
import { useFolders, useNote } from '../lib/queries'
import { useReveal } from '../lib/reveal'
import { useScrollFadeTop } from '../lib/scroll'
import { useShortcutLabel } from '../lib/shortcuts'
import { isTouch } from '../lib/touch'
import { registerVoiceSink, toggleVoice, useVoice } from '../lib/voice/voice'
import { AssistantAvatar } from './AssistantAvatar'
import { AgentActivity, AgentConfirm, AnswerChanges, ContextRing } from './chat/AgentParts'
import { AnswerText } from './chat/AnswerText'
import {
  buildChatEmptyActions,
  type ChatEmptyAction,
  type ChatEmptyActionIcon,
} from './chat/empty-actions'
import { ModelPicker } from './chat/ModelPicker'
import { VoiceMessage } from './chat/VoiceMessage'
import { WindowControls } from './WindowControls'

/** Scope and active note context following what is open on screen. */
function useRouteContext() {
  const route = useUi((s) => s.route)
  const folders = useFolders().data
  // The open note, or the one shown beside a list in the notes layout.
  const openId = useOpenNoteId()
  const note = useNote(openId ?? '', { enabled: Boolean(openId) })
  const routeScope = useMemo<ChatScope>(() => {
    if (openId && note.data) return { kind: 'note', id: note.data.id, title: note.data.title }
    if (route.kind === 'folder') {
      const f = folders?.find((x) => x.id === route.id)
      if (f) return { kind: 'folder', id: f.id, name: f.name }
    }
    return { kind: 'all' }
  }, [openId, route, folders, note.data])
  return { route, routeScope, openNote: openId ? (note.data ?? null) : null }
}

const EMPTY_ACTION_ICONS: Record<ChatEmptyActionIcon, typeof AlignLeft> = {
  summary: AlignLeft,
  tasks: ListChecks,
  translate: Languages,
  insights: Search,
  priority: ListOrdered,
  sparkles: Sparkles,
  brief: FileText,
  calendar: Calendar,
  folder: Folder,
  clock: Clock,
}

function useScopeLabel() {
  const { t } = useTranslation()
  return (scope: ChatScope) =>
    scope.kind === 'note'
      ? t('chat.scope.note', { name: scope.title || t('common.untitled') })
      : scope.kind === 'folder'
        ? t('chat.scope.folder', { name: scope.name })
        : t('chat.scope.all')
}

const ScopeIcon = ({ scope, className }: { scope: ChatScope; className?: string }) =>
  scope.kind === 'note' ? (
    <FileText className={className} />
  ) : scope.kind === 'folder' ? (
    <Folder className={className} />
  ) : (
    <Layers className={className} />
  )

function Sources({ citations }: { citations: StoredCitation[] }) {
  const { t } = useTranslation()
  const navigate = useUi((s) => s.navigate)
  const unique = citations.filter((c, i) => citations.findIndex((x) => x.noteId === c.noteId) === i)
  if (!unique.length) return null
  return (
    <div className="mt-2 space-y-1">
      <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        {t('chat.sources')}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {unique.map((c) => (
          <button
            key={c.noteId}
            type="button"
            onClick={() => navigate({ kind: 'note', id: c.noteId })}
            title={c.quote}
            className="flex max-w-full items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-xs hover:bg-accent"
          >
            <span className="font-semibold text-brand tabular-nums">{c.n}</span>
            <span className="truncate">{c.title || t('common.untitled')}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

/** The answer itself: typed in smoothly while it streams, at once from history. */
type MessageControls = {
  changesOpen: boolean
  onChangesToggle: () => void
  onActivity: (active: boolean) => void
}

function Answer({
  m,
  changesOpen,
  onChangesToggle,
  onActivity,
}: { m: ChatEntry } & MessageControls) {
  const { t } = useTranslation()
  const navigate = useUi((s) => s.navigate)
  const activity = useAssistant((s) => s.activity)
  const streaming = m.status === 'streaming'
  const { shown, clock, typing } = useReveal(m.content, streaming)
  const onCite = useCallback(
    (c: StoredCitation) => navigate({ kind: 'note', id: c.noteId }),
    [navigate],
  )
  return (
    <>
      {streaming && !shown ? (
        activity ? null : (
          <p className="fx-shimmer w-fit text-sm">{t('chat.thinking')}</p>
        )
      ) : (
        <AnswerText
          text={shown}
          citations={m.citations}
          onCite={onCite}
          clock={clock}
          typing={typing && !activity}
        />
      )}
      {streaming ? <AgentActivity /> : null}
      <AnswerChanges m={m} open={changesOpen} onToggle={onChangesToggle} onActivity={onActivity} />
      {m.status === 'done' && !typing ? <AnswerFooter m={m} /> : null}
    </>
  )
}

/** Sources and confidence under a finished answer; they come in once its text has typed in. */
function AnswerFooter({ m }: { m: ChatEntry }) {
  const { t } = useTranslation()
  return (
    <div className="fx-fade-in">
      <Sources citations={m.citations} />
      {m.confidence && !m.actions?.items.length ? (
        <p
          className={cn(
            'mt-2 text-[11px]',
            m.confidence === 'high'
              ? 'text-muted-foreground'
              : m.confidence === 'medium'
                ? 'text-brand'
                : 'text-muted-foreground italic',
          )}
        >
          {t(`chat.confidence.${m.confidence}`)}
        </p>
      ) : null}
    </div>
  )
}

function Message({
  m,
  onRetry,
  voicePositions,
  ...controls
}: {
  m: ChatEntry
  onRetry: () => void
  voicePositions: RefObject<Map<string, number>>
} & MessageControls) {
  const { t } = useTranslation()
  const label = useScopeLabel()
  const error = useAssistant((s) => s.error)
  const refused = useAssistant((s) => s.refused)

  if (m.kind === 'divider') {
    return (
      <div className="flex items-center gap-2 py-1 text-[11px] text-muted-foreground">
        <div className="h-px flex-1 bg-border" />
        <span className="flex items-center gap-1 [&_svg]:size-3">
          <ScopeIcon scope={m.scope} />
          {t('chat.scopeChanged', { scope: label(m.scope) })}
        </span>
        <div className="h-px flex-1 bg-border" />
      </div>
    )
  }
  if (m.kind === 'user') {
    if (m.voice)
      return (
        <VoiceMessage
          voice={m.voice}
          transcript={m.content}
          positions={voicePositions}
          onActivity={controls.onActivity}
        />
      )
    return (
      <div
        data-selectable
        className="ml-auto max-w-[85%] rounded-lg bg-muted px-3 py-2 text-right text-sm whitespace-pre-wrap"
      >
        {m.content}
      </div>
    )
  }
  return (
    <div className="max-w-full">
      <Answer m={m} {...controls} />
      {m.status === 'stopped' ? (
        <p className="mt-1 text-[11px] text-muted-foreground">{t('chat.stopped')}</p>
      ) : null}
      {m.status === 'error' && refused ? (
        <div className="mt-1 space-y-1.5">
          <p className="text-xs leading-relaxed text-muted-foreground">{error}</p>
          <Button
            variant="outline"
            size="sm"
            className="h-7"
            onClick={() => useUi.getState().openSettings('plan')}
          >
            {t('plan.seePlan')}
          </Button>
        </div>
      ) : m.status === 'error' ? (
        <div className="mt-1 flex items-center gap-2">
          <p className="text-xs text-destructive">{t('chat.error', { message: error ?? '' })}</p>
          <Button variant="ghost" size="sm" className="h-7" onClick={onRetry}>
            <RotateCcw />
            {t('chat.retry')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function ChatHistory({
  messages,
  onRetry,
}: {
  messages: ChatEntry[]
  onRetry: (entry: ChatEntry) => void
}) {
  const scroll = useRef<HTMLDivElement>(null)
  useScrollFadeTop(scroll)
  const voicePositions = useRef(new Map<string, number>())
  const [focused, setFocused] = useState<string | null>(null)
  const [activeRows, setActiveRows] = useState(new Set<string>())
  const [openChanges, setOpenChanges] = useState(new Set<string>())
  const retained = useMemo(
    () =>
      focused === null && !activeRows.size
        ? []
        : messages.flatMap((m, index) => (m.id === focused || activeRows.has(m.id) ? [index] : [])),
    [activeRows, focused, messages],
  )
  const virtual = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scroll.current,
    getItemKey: (index) => (messages[index] as ChatEntry).id,
    estimateSize: (index) => (messages[index]?.kind === 'divider' ? 24 : 64),
    gap: 16,
    paddingStart: 16,
    paddingEnd: 16,
    overscan: 8,
    anchorTo: 'end',
    followOnAppend: true,
    scrollEndThreshold: 24,
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range)
      for (const index of retained) if (!indices.includes(index)) indices.push(index)
      return indices.sort((a, b) => a - b)
    },
  })

  // The history mounts once there are messages.
  useLayoutEffect(() => {
    virtual.scrollToEnd()
  }, [virtual])

  // Sending a question goes to the new answer. While it grows, the virtualizer
  // follows it only when already at the bottom.
  const previous = useRef(messages)
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = messages
    if (
      messages.length > before.length &&
      messages[before.length - 1]?.id === before.at(-1)?.id &&
      messages.slice(before.length).some((m) => m.kind === 'user')
    )
      virtual.scrollToEnd()
  }, [messages, virtual])

  return (
    <div ref={scroll} data-chat-history className="min-h-0 flex-1 overflow-y-auto px-4">
      <div className="relative" style={{ height: virtual.getTotalSize(), overflowAnchor: 'none' }}>
        {virtual.getVirtualItems().map((row) => {
          const m = messages[row.index] as ChatEntry
          return (
            <div
              key={row.key}
              data-index={row.index}
              data-chat-message-id={m.id}
              ref={virtual.measureElement}
              className="absolute inset-x-0 top-0 flow-root"
              style={{
                contain: 'layout style',
                transform: `translate3d(0, ${row.start}px, 0)`,
              }}
              onFocusCapture={() => setFocused(m.id)}
              onBlurCapture={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget))
                  setFocused((id) => (id === m.id ? null : id))
              }}
            >
              <Message
                m={m}
                onRetry={() => onRetry(m)}
                voicePositions={voicePositions}
                changesOpen={openChanges.has(m.id)}
                onChangesToggle={() =>
                  setOpenChanges((ids) => {
                    const next = new Set(ids)
                    if (!next.delete(m.id)) next.add(m.id)
                    return next
                  })
                }
                onActivity={(active) =>
                  setActiveRows((ids) => {
                    if (ids.has(m.id) === active) return ids
                    const next = new Set(ids)
                    if (active) next.add(m.id)
                    else next.delete(m.id)
                    return next
                  })
                }
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Search-by-meaning status under the header, only for what is rare and worth reading: the model
 * downloading or starting, unavailable, or offered on a phone. One steady line with a thin bar;
 * the percentage shows only while the model downloads. Re-indexing notes after edits happens all
 * the time while typing and shows only as `IndexingHint` in the header.
 */
function IndexStatus() {
  const { t } = useTranslation()
  const semantic = useAssistant((s) => s.semantic)
  const progress = useAssistant((s) => s.modelProgress)
  const downloading = semantic === 'loading' && progress > 0 && progress < 1
  // A phone does not download the model on its own (mobile data, memory): it offers to.
  const offer = semantic === 'off' && isTouch()
  const text = offer
    ? t('chat.index.off', { size: fileSize(SEARCH_MODEL.approxBytes) })
    : semantic === 'loading'
      ? downloading
        ? t('chat.index.preparing', { percent: Math.round(progress * 100) })
        : t('chat.index.starting')
      : semantic === 'unavailable'
        ? t('chat.index.unavailable')
        : null
  if (!text) return null
  const busy = semantic === 'loading'
  return (
    <div className="relative shrink-0 border-b bg-card px-4 py-1.5 text-[11px] text-muted-foreground tabular-nums">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate">{text}</p>
        {semantic === 'unavailable' || offer ? (
          <button
            type="button"
            className="shrink-0 py-1 text-foreground underline-offset-2 hover:underline"
            onClick={() => void enableSemantic()}
          >
            {offer ? t('chat.index.enable') : t('common.retry')}
          </button>
        ) : null}
      </div>
      {busy ? (
        <div className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden" aria-hidden>
          {downloading ? (
            <div
              className="h-full bg-brand/70 transition-[width] duration-300"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          ) : (
            <div className="fx-indeterminate h-full w-1/3 bg-brand/50" />
          )}
        </div>
      ) : null}
    </div>
  )
}

/** How long notes must wait for indexing before the header shows it: a note saved while typing
 * is indexed again in a moment, and that should not blink. */
const INDEXING_HINT_DELAY = 2000

/**
 * Notes waiting to be indexed again: a small muted spinner in the header (fixed height, so nothing
 * moves), only when it lasts, with the count in its tooltip.
 */
function IndexingHint() {
  const { t } = useTranslation()
  const semantic = useAssistant((s) => s.semantic)
  const pending = useAssistant((s) => s.pending)
  const waiting = semantic === 'ready' && pending > 0
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!waiting) {
      setShown(false)
      return
    }
    const timer = setTimeout(() => setShown(true), INDEXING_HINT_DELAY)
    return () => clearTimeout(timer)
  }, [waiting])
  if (!shown || !waiting) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="status"
          aria-label={t('chat.index.indexing', { count: pending })}
          className="flex size-6 shrink-0 items-center justify-center text-muted-foreground/60 animate-in fade-in-0 duration-500"
        >
          <Spinner className="size-3" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{t('chat.index.indexing', { count: pending })}</TooltipContent>
    </Tooltip>
  )
}

/**
 * Single app-wide assistant thread. The scope badge shows which notes answers draw from; a scope
 * change leaves a divider in the thread.
 */
/** The input grows up to this many lines of text (leading-5: 20 px each), then scrolls. */
const MAX_INPUT_LINES = 7
const INPUT_LINE_PX = 20

export function ChatPanel() {
  const { t } = useTranslation()
  const chatKeys = useShortcutLabel('chat')
  const voiceKeys = useShortcutLabel('voice')
  const platform = usePlatform()
  const drag = platform.kind === 'desktop' ? { 'data-tauri-drag-region': true } : {}
  const setChatOpen = useUi((s) => s.setChatOpen)
  const openSettings = useUi((s) => s.openSettings)
  const draft = useUi((s) => s.chatDraft)
  const setDraft = useUi((s) => s.setChatDraft)
  const phase = useAccount((s) => s.phase)
  // Fixnote AI goes through our server; your own key or Ollama work without an account.
  const needsAccount = useLlm((s) => s.settings.kind === 'fixnote')
  const error = useAssistant((s) => s.error)
  const messages = useAssistant((s) => s.messages)
  const status = useAssistant((s) => s.status)
  const scopeMode = useAssistant((s) => s.scopeMode)
  const { route, routeScope, openNote } = useRouteContext()
  const label = useScopeLabel()
  const scope: ChatScope = scopeMode === 'all' ? { kind: 'all' } : routeScope
  const [confirmClear, setConfirmClear] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const busy = status === 'thinking' || status === 'answering'
  const last = messages.at(-1)
  const voice = useVoice((s) => s.status)

  // A question asked by voice goes out right away, as a voice message: the recording stays on
  // this device, the assistant answers what was heard.
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  useEffect(
    () =>
      registerVoiceSink('chat', (d) => {
        const key = voiceBlobKey(crypto.randomUUID())
        void platform.blobs
          .put(key, d.audio)
          .then(() =>
            ask(d.text, scopeRef.current, {
              voice: { key, durationMs: d.durationMs, peaks: d.peaks },
              language: d.language,
            }),
          )
          .catch(() => ask(d.text, scopeRef.current, { language: d.language }))
      }),
    [platform],
  )

  // Opening the assistant loads chat history on demand and prepares search by meaning.
  // On a phone the keyboard would cover half the screen, and the download waits for a tap.
  useEffect(() => {
    void ensureChatLoaded()
    if (isTouch()) return
    warmSemantic()
    void enableSemantic()
    input.current?.focus()
  }, [])

  // The input grows with what is typed, up to MAX_INPUT_LINES; then it scrolls.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when the text changes
  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    const max = MAX_INPUT_LINES * INPUT_LINE_PX + 8
    el.style.height = `${Math.min(el.scrollHeight, max)}px`
    el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden'
  }, [draft])

  const sendPrompt = (text: string) => {
    const q = text.trim()
    if (!q || busy || (needsAccount && phase !== 'ready')) return
    setDraft('')
    void ask(q, scope)
  }

  const send = () => sendPrompt(draft)

  const emptyActions = useMemo(
    () => buildChatEmptyActions({ scope, scopeMode, route, openNote }),
    [openNote, route, scope, scopeMode],
  )
  const canSend = !busy && !(needsAccount && phase !== 'ready')

  const runEmptyAction = (action: ChatEmptyAction) => {
    const text = t(action.textKey)
    if (action.mode === 'prefill') {
      setDraft(text)
      requestAnimationFrame(() => {
        const el = input.current
        if (!el) return
        el.focus()
        el.setSelectionRange(text.length, text.length)
      })
      return
    }
    sendPrompt(text)
  }

  const retry = (m: ChatEntry) => {
    const i = messages.findIndex((x) => x.id === m.id)
    const question = messages
      .slice(0, i)
      .reverse()
      .find((x) => x.kind === 'user')
    if (question) void ask(question.content, question.scope)
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }

  const card = (
    <aside
      className={cn(
        'mr-3 mb-3 ml-1.5 flex min-h-0 w-[340px] flex-1 flex-col overflow-hidden rounded-lg border bg-card',
        !platform.window && 'mt-3',
        // A phone: the whole screen.
        'max-sm:m-0 max-sm:w-full max-sm:rounded-none max-sm:border-0',
      )}
      aria-label={t('chat.title')}
    >
      <header {...drag} className="flex h-[53px] shrink-0 items-center gap-2 border-b p-3">
        <div className="flex w-[60px] shrink-0 items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label={t('chat.menu')}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => openSettings('ai')}>
                <Settings />
                {t('settings.ai')}
              </DropdownMenuItem>
              {messages.length ? (
                <DropdownMenuItem onSelect={() => setConfirmClear(true)}>
                  <Trash2 />
                  {t('chat.clear')}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
          <IndexingHint />
        </div>
        <span className="flex-1 truncate text-center text-sm font-medium">{t('chat.title')}</span>
        <div className="flex w-[60px] shrink-0 items-center justify-end gap-1">
          {messages.length ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => setConfirmClear(true)}
                  aria-label={t('chat.clear')}
                >
                  <Trash2 />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('chat.clear')}</TooltipContent>
            </Tooltip>
          ) : null}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => setChatOpen(false)}
                aria-label={t('chat.close')}
              >
                <X />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {t('chat.close')}{' '}
              <Kbd className="border-transparent bg-primary-foreground/15 text-primary-foreground">
                {chatKeys}
              </Kbd>
            </TooltipContent>
          </Tooltip>
        </div>
      </header>
      <IndexStatus />

      {messages.length ? (
        <ChatHistory messages={messages} onRetry={retry} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-end overflow-y-auto px-4 pt-6 pb-4">
          <div className="flex flex-col items-start">
            <AssistantAvatar size={40} />
            <h2 className="mt-3 text-[17px] font-semibold tracking-tight text-foreground">
              {t('chat.welcomeHeading')}
            </h2>
            <div className="mt-2.5 flex w-full flex-col gap-0.5">
              {emptyActions.map((action) => {
                const Icon = EMPTY_ACTION_ICONS[action.icon]
                return (
                  <button
                    key={action.id}
                    type="button"
                    disabled={!canSend}
                    onClick={() => runEmptyAction(action)}
                    className="flex w-full items-center gap-2.5 rounded-sm px-2 py-2 text-left text-[13.5px] font-medium text-foreground/90 transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{t(action.labelKey)}</span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

      <div className="border-t p-3">
        {needsAccount && phase === 'disabled' ? (
          <p className="text-sm text-muted-foreground">{t('chat.notConfigured')}</p>
        ) : needsAccount && phase !== 'ready' ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">{t('chat.signIn')}</p>
            <Button size="sm" onClick={() => openSettings('account')}>
              {t('chat.signInButton')}
            </Button>
          </div>
        ) : (
          <>
            {status === 'error' && error && last?.status !== 'error' ? (
              <p role="alert" className="mb-2 text-xs text-destructive">
                {error}
              </p>
            ) : null}
            <AgentConfirm />
            <div className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={t('chat.scope.pick')}
                    className="flex h-7 max-w-[220px] min-w-0 items-center gap-1.5 rounded-full border bg-card px-2.5 text-xs font-medium leading-none text-foreground hover:bg-accent"
                  >
                    <ScopeIcon scope={scope} className="size-3.5 shrink-0" />
                    <span className="truncate">{label(scope)}</span>
                    <ChevronDown className="size-3 shrink-0 opacity-60" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64">
                  <DropdownMenuItem onSelect={() => setScopeMode('auto')}>
                    <ScopeIcon scope={routeScope} />
                    <span className="flex-1 truncate">
                      {t('chat.scopeAuto')}
                      {routeScope.kind !== 'all' ? ` · ${label(routeScope)}` : ''}
                    </span>
                    <Check className={cn(scopeMode !== 'auto' && 'invisible')} />
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setScopeMode('all')}>
                    <Layers />
                    <span className="flex-1">{t('chat.scope.all')}</span>
                    <Check className={cn(scopeMode !== 'all' && 'invisible')} />
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <ModelPicker />
              <ContextRing />
            </div>
            <div
              data-voice-target="chat"
              className="flex items-end gap-2 rounded-lg border bg-card py-[9px] pr-2 pl-3 focus-within:ring-2 focus-within:ring-ring/30"
            >
              <textarea
                ref={input}
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onKey}
                placeholder={t('chat.placeholder')}
                aria-label={t('chat.placeholder')}
                className="flex-1 resize-none overflow-y-hidden bg-transparent py-1 text-sm leading-5 outline-none placeholder:text-muted-foreground"
              />
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  size="icon-xs"
                  variant="ghost"
                  className={cn(voice === 'recording' && 'text-destructive')}
                  onClick={() => void toggleVoice('chat')}
                  aria-label={t('voice.message')}
                  aria-pressed={voice === 'recording'}
                  title={
                    voiceKeys ? t('voice.dictateHint', { keys: voiceKeys }) : t('voice.message')
                  }
                >
                  <Mic />
                </Button>
                {busy ? (
                  <Button
                    size="icon-xs"
                    variant="secondary"
                    onClick={stop}
                    aria-label={t('chat.stop')}
                  >
                    <Square />
                  </Button>
                ) : (
                  <Button
                    size="icon-xs"
                    onClick={send}
                    disabled={!draft.trim()}
                    aria-label={t('chat.send')}
                  >
                    <ArrowUp />
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title={t('chat.clearTitle')}
        description={t('chat.clearBody')}
        confirmLabel={t('chat.clear')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => void clearChat()}
      />
    </aside>
  )

  // The panel runs the full height of the window, so on Windows it carries the caption buttons.
  return (
    <div {...drag} className="flex h-full shrink-0 flex-col bg-background max-sm:w-full">
      {platform.window ? (
        <div {...drag} className="flex h-11 shrink-0 justify-end">
          <WindowControls controls={platform.window} />
        </div>
      ) : null}
      {card}
    </div>
  )
}
