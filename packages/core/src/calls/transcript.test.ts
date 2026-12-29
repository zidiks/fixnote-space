import { describe, expect, it } from 'vitest'
import { type CallPiece, callNoteMarkdown, callTurns, clock, dropEcho } from './transcript'

const labels = {
  me: 'Я',
  them: 'Собеседники',
  summary: 'Кратко',
  topics: 'Обсуждали',
  decisions: 'Решения',
  tasks: 'Задачи',
  questions: 'Открытые вопросы',
  transcript: 'Расшифровка',
}

const piece = (speaker: 'me' | 'them', startMs: number, text: string): CallPiece => ({
  speaker,
  startMs,
  endMs: startMs + 4000,
  text,
})

describe('call transcript', () => {
  it('drops my pieces that repeat the others from the speakers', () => {
    const kept = dropEcho([
      piece('them', 0, 'Давайте перенесём релиз на следующую среду.'),
      piece('me', 300, 'давайте перенесём релиз на следующую среду'),
      piece('me', 6000, 'Хорошо, я предупрежу команду.'),
      piece('them', 30_000, 'Отлично, тогда до среды.'),
      // Same words but long after: not an echo.
      piece('me', 60_000, 'Давайте перенесём релиз'),
    ])
    expect(kept.map((p) => `${p.speaker}@${p.startMs}`)).toEqual([
      'them@0',
      'me@6000',
      'them@30000',
      'me@60000',
    ])
  })

  it('keeps short 1-char replies and non-echo backchannels while dropping verbatim short echo', () => {
    const kept = dropEcho([
      // Single-character answers must never be dropped even in silence or alongside remote speech.
      piece('me', 0, 'Я'),
      piece('me', 10_000, '5'),
      // Long remote monologue containing "да" and "хорошо" far apart: user's reply is not echo.
      piece(
        'them',
        20_000,
        'Да, мы проверили все метрики за прошлый месяц, обсудили бюджет и всё выглядит хорошо.',
      ),
      piece('me', 21_000, 'Да, хорошо'),
      // Verbatim contiguous 2-word echo from speakers is still dropped.
      piece('them', 40_000, 'Добрый день всем участникам встречи'),
      piece('me', 40_500, 'Добрый день'),
    ])
    expect(kept.map((p) => `${p.speaker}@${p.startMs}:${p.text}`)).toEqual([
      'me@0:Я',
      'me@10000:5',
      'them@20000:Да, мы проверили все метрики за прошлый месяц, обсудили бюджет и всё выглядит хорошо.',
      'me@21000:Да, хорошо',
      'them@40000:Добрый день всем участникам встречи',
    ])
  })

  it('merges consecutive pieces of one speaker into turns, in time order', () => {
    const turns = callTurns([
      piece('them', 5000, 'Вторая часть.'),
      piece('me', 0, 'Привет.'),
      piece('them', 2000, 'Первая часть.'),
      piece('me', 9000, ' '),
    ])
    expect(turns).toEqual([
      { speaker: 'me', startMs: 0, text: 'Привет.' },
      { speaker: 'them', startMs: 2000, text: 'Первая часть. Вторая часть.' },
    ])
  })

  it('splits long single-speaker stretches into periodic timestamped turns', () => {
    const turns = callTurns([
      { speaker: 'them', startMs: 0, endMs: 25_000, text: 'Начало монолога.' },
      { speaker: 'them', startMs: 50_000, endMs: 75_000, text: 'Продолжение.' },
      { speaker: 'them', startMs: 100_000, endMs: 120_000, text: 'Всё ещё первый блок.' },
      { speaker: 'them', startMs: 125_000, endMs: 130_000, text: 'Прошло больше двух минут.' },
      {
        speaker: 'them',
        startMs: 170_000,
        endMs: 174_000,
        text: 'После паузы больше тридцати секунд.',
      },
    ])
    expect(turns).toEqual([
      {
        speaker: 'them',
        startMs: 0,
        text: 'Начало монолога. Продолжение. Всё ещё первый блок.',
      },
      { speaker: 'them', startMs: 125_000, text: 'Прошло больше двух минут.' },
      { speaker: 'them', startMs: 170_000, text: 'После паузы больше тридцати секунд.' },
    ])
  })

  it('formats time like a player', () => {
    expect(clock(65_000)).toBe('1:05')
    expect(clock(3_725_000)).toBe('1:02:05')
  })

  it('writes only the parts the call had, the transcript folded below', () => {
    const md = callNoteMarkdown({
      title: 'Созвон · 30 сент., 14:05 · 42 мин',
      summary: { summary: 'Обсудили релиз.', decisions: [], tasks: ['Маша: отправить макет'] },
      turns: [{ speaker: 'them', startMs: 12_000, text: '- это не список' }],
      labels,
    })
    expect(md).toBe(
      `${[
        '# Созвон · 30 сент., 14:05 · 42 мин',
        '## Кратко',
        'Обсудили релиз.',
        '## Задачи',
        '- [ ] Маша: отправить макет',
        '<details>\n<summary>Расшифровка</summary>\n\n**Собеседники, 0:12.** \\- это не список\n\n</details>',
      ].join('\n\n')}\n`,
    )
    expect(md).not.toContain('Решения')
  })

  it('writes topics with their points and open questions', () => {
    const md = callNoteMarkdown({
      title: 'Созвон',
      summary: {
        summary: 'Первый абзац.\n\nВторой абзац.',
        topics: [
          { title: 'Бюджет', points: ['300 тыс. на Q1', '# не заголовок'] },
          { title: '', points: [] },
        ],
        decisions: ['Берём вариант Б'],
        tasks: [],
        questions: ['Кто ведёт проект?'],
      },
      turns: [{ speaker: 'me', startMs: 0, text: 'Начнём' }],
      labels,
    })
    expect(md).toBe(
      `${[
        '# Созвон',
        '## Кратко',
        'Первый абзац.\n\nВторой абзац.',
        '## Обсуждали',
        '### Бюджет',
        '- 300 тыс. на Q1\n- \\# не заголовок',
        '## Решения',
        '- Берём вариант Б',
        '## Открытые вопросы',
        '- Кто ведёт проект?',
        '<details>\n<summary>Расшифровка</summary>\n\n**Я, 0:00.** Начнём\n\n</details>',
      ].join('\n\n')}\n`,
    )
  })

  it('shows the transcript open when there is no summary', () => {
    const md = callNoteMarkdown({
      title: 'Созвон',
      summary: null,
      turns: [{ speaker: 'me', startMs: 0, text: 'Проверка связи' }],
      labels,
    })
    expect(md).toBe('# Созвон\n\n## Расшифровка\n\n**Я, 0:00.** Проверка связи\n')
  })
})
