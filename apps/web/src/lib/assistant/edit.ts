import { buildEditMessages, cleanEditOutput, type EditInput, streamChat } from '@fixnote/ai'
import { i18n } from '@fixnote/i18n'
import { type LlmUnavailable, llm } from './llm'

/**
 * Asks the model for a changed version of `input.text`. Streams the raw reply to `onText` and
 * resolves with the cleaned result; nothing is applied here, the caller shows a diff first.
 */
export async function proposeEdit(
  input: EditInput,
  opts: { signal: AbortSignal; onText?: (text: string) => void },
): Promise<{ kind: 'ok'; text: string } | { kind: 'unavailable'; reason: LlmUnavailable }> {
  const reach = await llm()
  if (!reach.ok) return { kind: 'unavailable', reason: reach.reason }
  const onDevice = reach.route.url === 'local://chat'
  const editInput: EditInput = onDevice
    ? { ...input, compact: true, language: i18n.language.slice(0, 2) }
    : input
  let reply = ''
  for await (const delta of streamChat({
    ...reach.route,
    messages: buildEditMessages(editInput),
    temperature: input.action === 'fix' ? 0 : input.action === 'translate' ? 0.2 : 0.4,
    maxTokens: onDevice
      ? Math.min(1024, Math.max(256, Math.ceil(input.text.length * 0.8)))
      : input.text.includes('fixnote-app') || input.instruction?.includes('fixnote-app')
        ? 4096
        : 2048,
    signal: opts.signal,
  })) {
    reply += delta
    opts.onText?.(reply)
  }
  return { kind: 'ok', text: cleanEditOutput(reply) }
}
