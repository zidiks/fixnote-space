import type { Transcriber } from '@fixnote/core'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../app/store', () => ({ useUi: { getState: () => ({}) } }))
vi.mock('../analytics', () => ({ track: vi.fn(), captureError: vi.fn() }))
vi.mock('../assistant/llm', () => ({
  contextLimits: () => ({ callChunkChars: 60_000, callMaxTokens: 4000 }),
  llm: vi.fn(),
  offlineText: () => 'offline',
}))
vi.mock('../plan', () => ({ aiRefusalText: () => 'refused' }))
vi.mock('@fixnote/i18n', () => ({ i18n: { language: 'en', t: (k: string) => k } }))

import {
  CallTranscripts,
  filterVocabularyForLanguage,
  predominantLanguage,
  transcriptTruncationDiagnostic,
} from './call'

describe('multilingual call helpers', () => {
  it('filters Cyrillic workspace vocabulary when transcribing non-Cyrillic speech', () => {
    const words = ['Работа', 'Fixnote', 'Задачи', 'Kubernetes', 'OAuth']
    expect(filterVocabularyForLanguage(words, 'en')).toEqual(['Fixnote', 'Kubernetes', 'OAuth'])
    expect(filterVocabularyForLanguage(words, 'es')).toEqual(['Fixnote', 'Kubernetes', 'OAuth'])
    expect(filterVocabularyForLanguage(words, 'ru')).toEqual(words)
  })

  it('chooses the dominant spoken language, or falls back to UI language on balanced bilingual calls', () => {
    expect(
      predominantLanguage(
        [
          {
            speaker: 'them',
            startMs: 0,
            endMs: 5000,
            text: 'We should ship the new API tomorrow.',
            language: 'en',
          },
          { speaker: 'me', startMs: 5000, endMs: 8000, text: 'Окей.', language: 'ru' },
        ],
        'ru',
      ),
    ).toBe('en')

    expect(
      predominantLanguage(
        [
          {
            speaker: 'them',
            startMs: 0,
            endMs: 5000,
            text: 'Let us discuss release',
            language: 'en',
          },
          {
            speaker: 'me',
            startMs: 5000,
            endMs: 10000,
            text: 'Давайте обсудим релиз.',
            language: 'ru',
          },
        ],
        'ru',
      ),
    ).toBe('ru')
  })
})

describe('CallTranscripts', () => {
  it('tracks per-speaker soft preferences independently and isolates cross-language prompts', async () => {
    const calls: Array<{
      language?: string | undefined
      prefer?: string | undefined
      prompt?: string | undefined
      multilingual?: boolean | undefined
    }> = []
    const responses = [
      { text: 'We need to finalize the release timeline.', language: 'en' },
      { text: 'Хорошо, я подготовлю сборку к пятнице.', language: 'ru' },
      { text: 'Sounds good, please share the build link.', language: 'en' },
      { text: 'Actually let me switch to English too.', language: 'en' },
      { text: 'Подожди, ещё один момент на русском.', language: 'ru' },
    ]
    let idx = 0
    const tr: Transcriber = {
      modelId: 'whisper-base',
      local: true,
      ready: async () => undefined,
      transcribe: async (_audio, opts) => {
        calls.push({
          language: opts?.language,
          prefer: opts?.prefer,
          prompt: opts?.prompt,
          multilingual: opts?.multilingual,
        })
        const next = responses[idx++] ?? { text: '', language: 'en' }
        return { text: next.text, language: next.language, durationMs: 10 }
      },
    }

    const ct = new CallTranscripts(async () => tr, 'ru', Promise.resolve(['Работа', 'Fixnote']))
    const pcm = new Float32Array(16_000)
    // Simultaneous / interleaved: "them" speaks English, "me" speaks Russian, then both switch.
    ct.add('them', pcm, 2000)
    ct.add('me', pcm, 2500)
    ct.add('them', pcm, 5000)
    ct.add('me', pcm, 7000)
    ct.add('me', pcm, 10_000)

    const pieces = await ct.done()
    expect(pieces).toHaveLength(5)

    // Never locks a hard `language` — always uses soft `prefer` with `multilingual: true`.
    expect(calls.every((c) => c.language === undefined && c.multilingual === true)).toBe(true)
    // Call 1 (them): starts with defaultLang 'ru', detects 'en'.
    expect(calls[0]?.prefer).toBe('ru')
    // Call 2 (me): still uses 'ru' independently of 'them'.
    expect(calls[1]?.prefer).toBe('ru')
    // Call 3 (them): now prefers 'en', Cyrillic vocab & Russian turns are excluded from prompt.
    expect(calls[2]?.prefer).toBe('en')
    expect(calls[2]?.prompt).toContain('Fixnote')
    expect(calls[2]?.prompt).toContain('finalize the release timeline')
    expect(calls[2]?.prompt).not.toContain('Работа')
    expect(calls[2]?.prompt).not.toContain('подготовлю')
    // Call 4 (me): prefers 'ru', switches to 'en'.
    expect(calls[3]?.prefer).toBe('ru')
    // Call 5 (me): now prefers 'en', switches cleanly back to 'ru'.
    expect(calls[4]?.prefer).toBe('en')
    expect(pieces[4]?.language).toBe('ru')
  })

  it('alerts after repeated consecutive transcription failures instead of failing silently', async () => {
    const onError = vi.fn()
    const tr: Transcriber = {
      modelId: 'whisper-base',
      local: true,
      ready: async () => undefined,
      transcribe: async () => {
        throw new Error('ONNX failure')
      },
    }
    const ct = new CallTranscripts(async () => tr, 'en', Promise.resolve([]), { onError })
    const pcm = new Float32Array(16_000)
    ct.add('them', pcm, 1000)
    ct.add('them', pcm, 2000)
    ct.add('them', pcm, 3000)
    ct.add('them', pcm, 4000)

    await ct.done()
    // Warned once when the failure streak hit 3 chunks.
    expect(onError).toHaveBeenCalledTimes(1)
  })
})

describe('transcriptTruncationDiagnostic', () => {
  it('flags long calls whose transcript stops early while ignoring short or complete calls', () => {
    // 115-min call whose transcript stopped at 3 min
    const diag = transcriptTruncationDiagnostic(
      115 * 60_000,
      [
        { speaker: 'them', startMs: 159_000, endMs: 164_000, text: 'hello' },
        { speaker: 'me', startMs: 164_000, endMs: 176_000, text: 'world' },
      ],
      { me: 3, them: 4 },
    )
    expect(diag).toBe(
      'Transcript ended early: last piece at 3m of 115m (pieces me=1 them=1, queued me=3 them=4)',
    )

    // Complete 34-min call (last piece at 32m): no alert
    expect(
      transcriptTruncationDiagnostic(
        34 * 60_000,
        [{ speaker: 'me', startMs: 1_900_000, endMs: 1_920_000, text: 'bye' }],
        { me: 20, them: 25 },
      ),
    ).toBeNull()

    // Short 6-min call: ignored
    expect(
      transcriptTruncationDiagnostic(
        6 * 60_000,
        [{ speaker: 'me', startMs: 10_000, endMs: 20_000, text: 'quick check' }],
        { me: 1, them: 0 },
      ),
    ).toBeNull()
  })
})
