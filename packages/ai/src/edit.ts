import { WRITING_STYLE } from '@fixnote/core'
import type { ChatMessage } from './client'

/** Quick actions in the selection popover; `custom` carries the user's own instruction, `translate` carries the target language. */
export type EditAction =
  | 'rewrite'
  | 'shorten'
  | 'reformat'
  | 'fix'
  | 'translate'
  | 'structure'
  | 'custom'

export interface EditInput {
  action: EditAction
  /** The Markdown to change: a selection, or the whole note for `structure`. */
  text: string
  /** Required for `custom`: what the user asked for, in their words. */
  instruction?: string
  /** Title of the note, for tone and terms. */
  noteTitle?: string
  /** A little of the surrounding text, so the edit fits in. Never changed. */
  before?: string
  after?: string
  /** Compact native-language prompt for small on-device models (0.6B–4B). */
  compact?: boolean
  /** Interface language code (`en`, `ru`, `es`) used for compact prompts. */
  language?: string
}

/** Marker the dev backend uses to recognize an edit request; keep it in the prompt. */
export const EDIT_MARKER = 'You edit a fragment of a note'

const SYSTEM = `${EDIT_MARKER} in Fixnote, a private notes app.

Rules:
- Reply with the replacement Markdown only: no preface, no explanations, no code fences around it.
- Keep the language of the text (do not translate unless asked). Keep the author's voice.
- Keep facts, names, numbers, links and #tags. Do not add information that is not in the text.
- Markdown allowed: **bold**, *italic*, ~~strike~~, \`code\`, links, lists, "- [ ]" checklists,
  "#", "##", "###" headings, "> " quotes, tables, code blocks, and fenced \`\`\`fixnote-app\`\`\`
  interactive widget blocks. Preserve any existing \`\`\`fixnote-app\`\`\` blocks intact unless asked
  to edit or remove them. Do not write raw HTML outside \`\`\`fixnote-app\`\`\` fences.
- The surrounding text is context only; never repeat or change it.

${WRITING_STYLE}`

const TASKS: Record<Exclude<EditAction, 'custom' | 'translate'>, string> = {
  rewrite: 'Rewrite the fragment so it reads clearly and naturally. Same meaning, similar length.',
  shorten: 'Make the fragment shorter: keep every point that matters, drop filler and repetition.',
  reformat:
    'Reformat the fragment for easy scanning: split into short paragraphs, lists or a checklist where it fits. Do not change the wording more than needed.',
  fix: 'Fix spelling, grammar and punctuation only. Change nothing else.',
  structure:
    'This is a raw dump (dictated or pasted). Turn it into a tidy note: a short "# " title on the first line, then the content as short paragraphs, lists and checklists for anything that sounds like a task. Keep every thought; remove filler words like "um" or "ну вот".',
}

const COMPACT_EDIT_SYSTEM = {
  ru: 'Ты редактируешь текст заметки. Верни только готовый исправленный текст без пояснений, приветствий и обёрток кода. Сохраняй язык, смысл, факты и Markdown-разметку.',
  es: 'Editas el texto de una nota. Devuelve solo el texto corregido, sin explicaciones ni bloques de código. Mantén el idioma, el sentido, los hechos y el formato Markdown.',
  en: 'You edit note text. Return only the edited text with no preface, explanations, or code fences. Keep the language, meaning, facts, and Markdown formatting.',
} as const

const COMPACT_TASKS: Record<
  keyof typeof COMPACT_EDIT_SYSTEM,
  Record<Exclude<EditAction, 'custom' | 'translate'>, string>
> = {
  ru: {
    rewrite: 'Перепиши текст ясно и естественно, сохранив смысл и примерный объём.',
    shorten: 'Сократи текст: оставь главное, убери воду и повторы.',
    reformat: 'Структурируй текст для удобного чтения (абзацы, списки или чек-лист).',
    fix: 'Исправь только орфографию, грамматику и пунктуацию. Ничего не переписывай.',
    structure: 'Оформи этот черновик как аккуратную заметку с заголовком # и списками задач.',
  },
  es: {
    rewrite: 'Reescribe el texto con claridad y naturalidad manteniendo el sentido.',
    shorten: 'Acorta el texto conservando los puntos clave y quitando relleno.',
    reformat: 'Reorganiza el texto en párrafos cortos, listas o checklist.',
    fix: 'Corrige solo ortografía, gramática y puntuación.',
    structure: 'Convierte este borrador en una nota ordenada con título # y listas.',
  },
  en: {
    rewrite: 'Rewrite clearly and naturally with the same meaning and similar length.',
    shorten: 'Make it shorter: keep key points, remove filler.',
    reformat: 'Reformat for easy scanning using short paragraphs, lists, or checklists.',
    fix: 'Fix spelling, grammar, and punctuation only.',
    structure: 'Turn this raw draft into a clean note with a # title and lists.',
  },
}

export function buildEditMessages(input: EditInput): ChatMessage[] {
  if (input.compact) {
    const lang = (
      input.language && input.language in COMPACT_EDIT_SYSTEM ? input.language : 'en'
    ) as keyof typeof COMPACT_EDIT_SYSTEM
    const task =
      input.action === 'custom'
        ? input.instruction?.trim() || COMPACT_TASKS[lang].rewrite
        : input.action === 'translate'
          ? lang === 'ru'
            ? `Переведи текст на язык: ${input.instruction?.trim() || 'English'}.`
            : lang === 'es'
              ? `Traduce el texto a: ${input.instruction?.trim() || 'English'}.`
              : `Translate the text into ${input.instruction?.trim() || 'English'}.`
          : COMPACT_TASKS[lang][input.action]
    return [
      { role: 'system', content: COMPACT_EDIT_SYSTEM[lang] },
      { role: 'user', content: `${task}\n\n${input.text}` },
    ]
  }
  const task =
    input.action === 'custom'
      ? `Do what the user asks with the fragment: ${input.instruction?.trim() || 'improve it'}`
      : input.action === 'translate'
        ? `Translate the fragment into ${input.instruction?.trim() || 'English'}. Keep the original meaning, tone, Markdown formatting, links, code and #tags.`
        : TASKS[input.action]
  const context = [
    input.noteTitle ? `Note title: ${input.noteTitle}` : '',
    input.before?.trim() ? `Text before (context):\n${input.before.trim().slice(-600)}` : '',
    input.after?.trim() ? `Text after (context):\n${input.after.trim().slice(0, 600)}` : '',
  ].filter(Boolean)
  return [
    { role: 'system', content: SYSTEM },
    {
      role: 'user',
      content: [
        `Task: ${task}`,
        ...context,
        `Fragment:\n<<<\n${input.text}\n>>>`,
        'Replacement:',
      ].join('\n\n'),
    },
  ]
}

/** Strips what models add despite the rules: a wrapping code fence, the <<< >>> markers. */
export function cleanEditOutput(reply: string): string {
  let text = reply.trim()
  const fence = text.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/)
  if (fence?.[1] !== undefined) text = fence[1]
  text = text.replace(/^<<<\s*\n?/, '').replace(/\n?>>>\s*$/, '')
  return text.trim()
}
