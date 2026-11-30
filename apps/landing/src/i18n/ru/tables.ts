/**
 * Russian for the two sections the download cards and the comparison table read: `download` (the
 * four platform cards and the first-launch notes) and `compare` (the table headings, the row labels
 * and the footnote). The facts behind the table live in data/apps.ts and are the same in every
 * language; only these words are translated.
 */
export const tables = {
  /** The three-step strip on the Windows page. */
  steps: {
    headline: 'Запуск за минуту.',
    items: [
      {
        title: 'Скачайте',
        text: 'Установщик для Windows или macOS. Или откройте веб-версию в браузере.',
      },
      {
        title: 'Пишите',
        text: 'Первая заметка не требует регистрации. Аккаунт нужен только для синхронизации и Pro.',
      },
      {
        title: 'Находите',
        text: 'Ctrl+K находит заметку по любому слову, а ассистент отвечает на вопросы о написанном.',
      },
    ],
    all: 'Все установщики',
  },

  download: {
    windows: {
      name: 'Windows',
      detail: 'Windows 10 и 11, 64-битная система',
      button: 'Скачать .exe',
    },
    macArm: {
      name: 'macOS · Apple Silicon',
      detail: 'Mac на M1 и новее',
      button: 'Скачать .dmg',
    },
    macIntel: {
      name: 'macOS · Intel',
      detail: 'Mac на процессорах Intel',
      button: 'Скачать .dmg',
    },
    web: {
      name: 'Веб-версия',
      detail: 'Chrome, Edge, Safari, Firefox',
      button: 'Открыть',
    },
    macNoteTitle: 'Первый запуск на Mac',
    macNote:
      'Пока приложение не прошло нотаризацию Apple, macOS может сообщить, что файл повреждён. Перетащите Fixnote в «Программы» и один раз выполните в Терминале:',
    windowsNoteTitle: 'Первый запуск в Windows',
    windowsNote:
      'Windows может показать предупреждение SmartScreen: нажмите «Подробнее», затем «Выполнить в любом случае». Подписанный установщик появится позже.',
  },

  compare: {
    headline: 'Какое приложение для заметок\nвам подходит?',
    lead: 'Fixnote рядом с Notion, Obsidian, Evernote, Apple Notes и Joplin: что умеет каждое и сколько стоит.',
    more: 'Лучшие ИИ-приложения для заметок в 2026 году',
    included: 'Есть',
    limited: 'Частично',
    missing: 'Нет',
    swipe: 'Смахните, чтобы увидеть все приложения',
    free: 'Бесплатно',
    perMonth: 'от {price}/мес',
    rows: {
      free: { label: 'Бесплатно, без ограничения заметок', note: 'Без срока' },
      noAccount: { label: 'Работает без аккаунта', note: '' },
      windows: { label: 'Приложение для Windows', note: '' },
      web: { label: 'Работает в браузере', note: '' },
      e2ee: { label: 'Сквозное шифрование синхронизации', note: 'Сервер хранит только шифротекст' },
      assistant: { label: 'Помощник отвечает по вашим заметкам', note: 'Спросите своими словами' },
      ownModel: { label: 'Свой ключ ИИ или локальная модель', note: 'Без плагинов' },
      dictation: { label: 'Диктовка на устройстве', note: 'Голос остаётся офлайн' },
      calls: { label: 'Итоги звонков', note: 'Решения и задачи после разговора' },
      telegram: { label: 'Заметки из Telegram', note: '' },
      mcp: { label: 'Заметки в Claude и Cursor по MCP', note: '' },
    },
    footnote:
      'По данным сайтов и справочных страниц самих сервисов на октябрь 2026 года. Галочка — функция есть хотя бы на одном тарифе (Notion AI и AI Meeting Notes входят в Notion Business). Цена — самого дешёвого платного тарифа при оплате за месяц. Названия и иконки принадлежат их владельцам.',
    detailed: 'Подробные сравнения',
    vsLink: 'Fixnote и {name}',
  },
}
