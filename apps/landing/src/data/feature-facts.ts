import type { Lang } from '../i18n'
import type { FeatureSlug } from './features'

export interface FactItem {
  label: string
  value: string
}

export interface SourceLink {
  label: string
  href: string
}

export interface FeatureFactsEntry {
  facts: Record<Lang, readonly FactItem[]>
  sources: readonly SourceLink[]
}

export const FEATURE_FACTS: Partial<Record<FeatureSlug, FeatureFactsEntry>> = {
  encryption: {
    facts: {
      en: [
        { label: 'Cipher', value: 'XChaCha20-Poly1305 authenticated encryption' },
        { label: 'Account key', value: 'Derived locally from a 12-word BIP-39 recovery phrase' },
        {
          label: 'Stored on server',
          value: 'Ciphertext and sync bookkeeping only (zero plain text)',
        },
        { label: 'Inline secrets', value: 'Protected Fragments masked before search, AI, and MCP' },
      ],
      es: [
        { label: 'Cifrado', value: 'XChaCha20-Poly1305 autenticado' },
        {
          label: 'Clave de cuenta',
          value: 'Derivada en local desde una frase BIP-39 de 12 palabras',
        },
        { label: 'En el servidor', value: 'Solo texto cifrado y metadatos de sincronización' },
        {
          label: 'Secretos en notas',
          value: 'Fragmentos protegidos ocultos ante búsqueda, IA y MCP',
        },
      ],
      ru: [
        { label: 'Шифрование', value: 'XChaCha20-Poly1305 (аутентифицированное)' },
        { label: 'Ключ аккаунта', value: 'Вычисляется локально из сид-фразы BIP-39 (12 слов)' },
        { label: 'На сервере', value: 'Только шифротекст и метаданные синхронизации' },
        {
          label: 'Секреты в заметках',
          value: 'Защищённые фрагменты маскируются до поиска, ИИ и MCP',
        },
      ],
    },
    sources: [
      {
        label: 'IETF draft-irtf-cfrg-xchacha (XChaCha20-Poly1305)',
        href: 'https://datatracker.ietf.org/doc/html/draft-irtf-cfrg-xchacha',
      },
      {
        label: 'BIP-39 Mnemonic Code Specification',
        href: 'https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki',
      },
    ],
  },
  mcp: {
    facts: {
      en: [
        { label: 'Local MCP', value: 'Free, stdio (fixnote-mcp), reads local SQLite DB' },
        {
          label: 'Remote MCP',
          value: 'Pro, Streamable HTTP (https://mcp.fixnote.space/mcp), OAuth 2.0 + PKCE',
        },
        {
          label: 'Tool count',
          value: '14 remote tools (never deletes or renames); full set locally',
        },
        {
          label: 'Isolation',
          value: 'Folder allow-list + Protected Fragments + undoable AI activity log',
        },
      ],
      es: [
        { label: 'MCP local', value: 'Gratis, stdio (fixnote-mcp), lee la base SQLite local' },
        {
          label: 'MCP remoto',
          value: 'Pro, Streamable HTTP (https://mcp.fixnote.space/mcp), OAuth 2.0 + PKCE',
        },
        { label: 'Herramientas', value: '14 herramientas remotas (nunca borra ni renombra)' },
        {
          label: 'Aislamiento',
          value: 'Límites por carpeta + Fragmentos protegidos + historial reversible',
        },
      ],
      ru: [
        {
          label: 'Локальный MCP',
          value: 'Бесплатно, stdio (fixnote-mcp), читает локальную БД SQLite',
        },
        {
          label: 'Удалённый MCP',
          value: 'Pro, Streamable HTTP (https://mcp.fixnote.space/mcp), OAuth 2.0 + PKCE',
        },
        {
          label: 'Инструменты',
          value: '14 удалённых инструментов (без удаления и переименования)',
        },
        {
          label: 'Изоляция',
          value: 'Ограничение по папкам + Защищённые фрагменты + журнал с откатом',
        },
      ],
    },
    sources: [
      {
        label: 'Model Context Protocol Specification',
        href: 'https://modelcontextprotocol.io/specification',
      },
      {
        label: 'RFC 7636 — Proof Key for Code Exchange (PKCE)',
        href: 'https://datatracker.ietf.org/doc/html/rfc7636',
      },
      {
        label: 'RFC 6749 — The OAuth 2.0 Authorization Framework',
        href: 'https://datatracker.ietf.org/doc/html/rfc6749',
      },
    ],
  },
  'agent-skills': {
    facts: {
      en: [
        { label: 'Format', value: 'Versioned SKILL.md Markdown with YAML frontmatter' },
        {
          label: 'Protocol',
          value: 'MCP SEP-2640 (skills/list, skills/get, resources/read) + tool wrappers',
        },
        {
          label: 'Edit safety',
          value: 'Agents call propose_skill_edit → human approval in Outbox',
        },
        {
          label: 'Scoping',
          value: 'Workspace-wide or folder-inherited, synced with .agents/skills',
        },
      ],
      es: [
        { label: 'Formato', value: 'SKILL.md versionado en Markdown con frontmatter YAML' },
        {
          label: 'Protocolo',
          value: 'MCP SEP-2640 (skills/list, skills/get, resources/read) + herramientas',
        },
        {
          label: 'Seguridad',
          value: 'Los agentes llaman a propose_skill_edit → aprobación en Outbox',
        },
        {
          label: 'Alcance',
          value: 'Global o heredado por carpeta, sincronizable con .agents/skills',
        },
      ],
      ru: [
        { label: 'Формат', value: 'Версионируемый SKILL.md в Markdown с YAML-заголовком' },
        {
          label: 'Протокол',
          value: 'MCP SEP-2640 (skills/list, skills/get, resources/read) + инструменты',
        },
        {
          label: 'Безопасность',
          value: 'Агенты вызывают propose_skill_edit → подтверждение в Outbox',
        },
        {
          label: 'Область действия',
          value: 'Глобально или наследование по папкам, синхронизация с .agents/skills',
        },
      ],
    },
    sources: [
      {
        label: 'Model Context Protocol Specification',
        href: 'https://modelcontextprotocol.io/specification',
      },
      { label: 'Agent Skills Open Format', href: 'https://agentskills.io/' },
    ],
  },
  'protected-fragments': {
    facts: {
      en: [
        { label: 'Encryption', value: 'Encrypted separately on device with XChaCha20-Poly1305' },
        {
          label: 'Masking boundary',
          value: 'Replaced with placeholders before search, embeddings, AI, and MCP',
        },
        { label: 'Plan', value: 'Included in Free plan (no account required)' },
        { label: 'Scope', value: 'Inline API keys, tokens, passwords, and sensitive paragraphs' },
      ],
      es: [
        { label: 'Cifrado', value: 'Cifrado separado en el dispositivo con XChaCha20-Poly1305' },
        {
          label: 'Enmascarado',
          value: 'Sustituido por marcadores antes de búsqueda, embeddings, IA y MCP',
        },
        { label: 'Plan', value: 'Incluido en el plan gratuito (sin cuenta)' },
        { label: 'Uso', value: 'Claves API, tokens, contraseñas y párrafos sensibles en línea' },
      ],
      ru: [
        { label: 'Шифрование', value: 'Шифруется отдельно на устройстве (XChaCha20-Poly1305)' },
        { label: 'Маскировка', value: 'Заменяется плейсхолдером до поиска, эмбеддингов, ИИ и MCP' },
        { label: 'Тариф', value: 'Доступно на бесплатном тарифе (без аккаунта)' },
        {
          label: 'Назначение',
          value: 'API-ключи, токены, пароли и приватные фрагменты внутри заметок',
        },
      ],
    },
    sources: [
      {
        label: 'IETF draft-irtf-cfrg-xchacha (XChaCha20-Poly1305)',
        href: 'https://datatracker.ietf.org/doc/html/draft-irtf-cfrg-xchacha',
      },
      { label: 'OWASP Top 10 for LLM Applications', href: 'https://genai.owasp.org/llm-top-10/' },
    ],
  },
  'local-ai': {
    facts: {
      en: [
        { label: 'Built-in runtime', value: 'On-device ONNX LLM (no external software required)' },
        {
          label: 'External local models',
          value: 'Ollama integration (Llama, Qwen, Gemma, Mistral)',
        },
        { label: 'Network egress', value: '0 bytes sent in device-only mode' },
        { label: 'Plan', value: 'Included in Free plan on Windows and macOS' },
      ],
      es: [
        { label: 'Motor integrado', value: 'ONNX LLM en el equipo (sin instalar software extra)' },
        {
          label: 'Modelos locales externos',
          value: 'Integración con Ollama (Llama, Qwen, Gemma, Mistral)',
        },
        { label: 'Tráfico saliente', value: '0 bytes enviados en modo solo en este dispositivo' },
        { label: 'Plan', value: 'Incluido en el plan gratuito para Windows y macOS' },
      ],
      ru: [
        {
          label: 'Встроенный движок',
          value: 'Локальная ONNX LLM (без установки сторонних программ)',
        },
        {
          label: 'Внешние локальные модели',
          value: 'Поддержка Ollama (Llama, Qwen, Gemma, Mistral)',
        },
        { label: 'Сетевой трафик', value: '0 байт в сеть в режиме «Только на этом устройстве»' },
        { label: 'Тариф', value: 'Бесплатно на Windows и macOS' },
      ],
    },
    sources: [
      { label: 'ONNX Runtime Documentation', href: 'https://onnxruntime.ai/docs/' },
      { label: 'Ollama Documentation', href: 'https://ollama.com/' },
    ],
  },
  search: {
    facts: {
      en: [
        {
          label: 'Keyword engine',
          value: 'Local SQLite FTS5 with prefix matching and Cyrillic-Latin transliteration',
        },
        {
          label: 'Semantic model',
          value: 'multilingual-e5-small (~120 MB, runs offline on device)',
        },
        {
          label: 'Languages',
          value: 'English, Spanish, and Russian (including cross-language recall)',
        },
        {
          label: 'Indexed sources',
          value: 'Note text, image OCR, scanned PDF OCR, and call transcripts',
        },
      ],
      es: [
        {
          label: 'Motor léxico',
          value: 'SQLite FTS5 local con prefijos y transliteración cirílico-latín',
        },
        {
          label: 'Modelo semántico',
          value: 'multilingual-e5-small (~120 MB, sin conexión en tu equipo)',
        },
        { label: 'Idiomas', value: 'Español, inglés y ruso (búsqueda cruzada entre idiomas)' },
        {
          label: 'Fuentes indexadas',
          value: 'Texto, OCR de imágenes, PDFs escaneados y transcripciones',
        },
      ],
      ru: [
        {
          label: 'Полнотекстовый движок',
          value: 'Локальный SQLite FTS5 с префиксами и транслитерацией кириллица/латиница',
        },
        {
          label: 'Семантическая модель',
          value: 'multilingual-e5-small (~120 МБ, работает офлайн на устройстве)',
        },
        { label: 'Языки', value: 'Русский, английский и испанский (включая кросс-языковой поиск)' },
        { label: 'Индексирует', value: 'Текст заметок, OCR картинок и PDF, расшифровки созвонов' },
      ],
    },
    sources: [
      { label: 'SQLite FTS5 Full-Text Search', href: 'https://www.sqlite.org/fts5.html' },
      {
        label: 'intfloat/multilingual-e5-small on Hugging Face',
        href: 'https://huggingface.co/intfloat/multilingual-e5-small',
      },
    ],
  },
  'text-in-images': {
    facts: {
      en: [
        {
          label: 'OCR engine',
          value: 'Tesseract OCR running locally on device (~8 MB language data)',
        },
        { label: 'Supported media', value: 'Screenshots, photos, receipts, and scanned PDFs' },
        { label: 'Languages', value: 'English, Russian, and Spanish (including mixed text)' },
        { label: 'Privacy & plan', value: '100% offline on device; included in Free plan' },
      ],
      es: [
        { label: 'Motor OCR', value: 'Tesseract OCR en local (~8 MB de datos de idioma)' },
        { label: 'Archivos admitidos', value: 'Capturas, fotos, recibos y PDFs escaneados' },
        { label: 'Idiomas', value: 'Español, inglés y ruso (incluso mezclados)' },
        { label: 'Privacidad y plan', value: '100 % sin conexión; incluido en el plan gratuito' },
      ],
      ru: [
        {
          label: 'Движок OCR',
          value: 'Tesseract OCR локально на устройстве (~8 МБ языковых данных)',
        },
        { label: 'Поддержка', value: 'Скриншоты, фото, чеки и отсканированные PDF' },
        { label: 'Языки', value: 'Русский, английский и испанский (в том числе вперемешку)' },
        { label: 'Приватность и тариф', value: '100% офлайн на устройстве; бесплатно' },
      ],
    },
    sources: [
      { label: 'Tesseract OCR Project', href: 'https://github.com/tesseract-ocr/tesseract' },
    ],
  },
  'voice-notes': {
    facts: {
      en: [
        {
          label: 'Speech models',
          value: 'Whisper (multilingual) and GigaAM (Russian), running locally',
        },
        { label: 'Audio storage', value: 'Zero audio uploaded; processed in memory on device' },
        { label: 'Network needed', value: 'None after one-time model download' },
        { label: 'Plan', value: 'Included in Free plan on Windows and macOS' },
      ],
      es: [
        { label: 'Modelos de voz', value: 'Whisper (multilingüe) y GigaAM (ruso), en local' },
        { label: 'Audio', value: 'No se sube a la nube; procesado en memoria en tu equipo' },
        { label: 'Conexión', value: 'Sin internet tras la descarga única del modelo' },
        { label: 'Plan', value: 'Incluido en el plan gratuito para Windows y macOS' },
      ],
      ru: [
        { label: 'Модели речи', value: 'Whisper (мультиязычная) и GigaAM (русский), локально' },
        { label: 'Аудио', value: 'Не уходит на сервер; обрабатывается в памяти устройства' },
        { label: 'Интернет', value: 'Не нужен после однократной загрузки модели' },
        { label: 'Тариф', value: 'Бесплатно на Windows и macOS' },
      ],
    },
    sources: [
      { label: 'OpenAI Whisper Research Paper', href: 'https://github.com/openai/whisper' },
    ],
  },
  'call-summaries': {
    facts: {
      en: [
        {
          label: 'Windows capture',
          value: 'WASAPI loopback (no virtual audio drivers, no call bots)',
        },
        {
          label: 'macOS capture',
          value: 'Native Core Audio tap (macOS 14.2+, no BlackHole required)',
        },
        {
          label: 'Audio retention',
          value: 'No audio file saved; only summary and text transcript',
        },
        {
          label: 'Compatible apps',
          value: 'Zoom, Google Meet, Teams, Telegram, Amazon Chime, Zoho Meeting',
        },
      ],
      es: [
        { label: 'Captura en Windows', value: 'WASAPI loopback (sin drivers virtuales ni bots)' },
        { label: 'Captura en macOS', value: 'Core Audio tap nativo (macOS 14.2+, sin BlackHole)' },
        { label: 'Retención de audio', value: 'No guarda archivos de audio; solo resumen y texto' },
        {
          label: 'Apps compatibles',
          value: 'Zoom, Google Meet, Teams, Telegram, Amazon Chime, Zoho Meeting',
        },
      ],
      ru: [
        { label: 'Захват в Windows', value: 'WASAPI loopback (без виртуальных драйверов и ботов)' },
        { label: 'Захват в macOS', value: 'Нативный Core Audio tap (macOS 14.2+, без BlackHole)' },
        {
          label: 'Хранение аудио',
          value: 'Аудиофайл не сохраняется; остаётся только текст и итоги',
        },
        {
          label: 'Совместимость',
          value: 'Zoom, Google Meet, Teams, Telegram, Amazon Chime, Zoho Meeting',
        },
      ],
    },
    sources: [
      {
        label: 'Microsoft WASAPI Loopback Recording',
        href: 'https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording',
      },
      {
        label: 'Apple Core Audio Process Tap API',
        href: 'https://developer.apple.com/documentation/coreaudio/capturing-system-audio-with-core-audio-taps',
      },
    ],
  },
  'share-links': {
    facts: {
      en: [
        {
          label: 'Key location',
          value: 'URL fragment after # (never sent to the server by browsers)',
        },
        { label: 'Recipient access', value: 'Read-only in any browser, no Fixnote account needed' },
        {
          label: 'Updates & revoke',
          value: 'Push edits to the same URL with Update; revoke in one click',
        },
        { label: 'Plan', value: 'Creating links requires Pro; viewing is free for anyone' },
      ],
      es: [
        {
          label: 'Ubicación de la clave',
          value: 'Fragmento URL tras # (los navegadores nunca lo envían al servidor)',
        },
        { label: 'Acceso del lector', value: 'Solo lectura en cualquier navegador, sin cuenta' },
        {
          label: 'Actualizar y revocar',
          value: 'Actualiza el texto en la misma URL o revoca en un clic',
        },
        { label: 'Plan', value: 'Crear enlaces requiere Pro; abrirlos es gratis' },
      ],
      ru: [
        {
          label: 'Где ключ',
          value: 'Во фрагменте URL после # (браузер не отправляет его на сервер)',
        },
        { label: 'Доступ получателя', value: 'Только чтение в любом браузере без аккаунта' },
        {
          label: 'Обновление и отзыв',
          value: 'Обновление текста по той же ссылке и отзыв в один клик',
        },
        { label: 'Тариф', value: 'Создание ссылок в Pro; просмотр бесплатный' },
      ],
    },
    sources: [
      {
        label: 'RFC 3986 §3.5 — URI Fragment Component',
        href: 'https://datatracker.ietf.org/doc/html/rfc3986#section-3.5',
      },
    ],
  },
  offline: {
    facts: {
      en: [
        { label: 'Local database', value: 'SQLite stored directly on Windows and macOS' },
        {
          label: 'Offline features',
          value: 'Writing, search, semantic recall, OCR, Whisper, Local AI, Local MCP',
        },
        { label: 'Account needed', value: 'None — works indefinitely without signing in' },
        { label: 'Export', value: 'Plain Markdown files and attachments anytime' },
      ],
      es: [
        { label: 'Base local', value: 'SQLite almacenada en Windows y macOS' },
        { label: 'Sin conexión', value: 'Escritura, búsqueda, OCR, Whisper, IA local y MCP local' },
        { label: 'Cuenta', value: 'No requerida — funciona sin iniciar sesión' },
        { label: 'Exportación', value: 'Archivos Markdown planos y adjuntos en cualquier momento' },
      ],
      ru: [
        { label: 'Локальная база', value: 'SQLite на диске в Windows и macOS' },
        {
          label: 'Офлайн-функции',
          value: 'Заметки, поиск, OCR, Whisper, локальный ИИ и локальный MCP',
        },
        { label: 'Аккаунт', value: 'Не нужен — работает без входа бессрочно' },
        { label: 'Экспорт', value: 'Обычные Markdown-файлы и вложения в любой момент' },
      ],
    },
    sources: [{ label: 'SQLite Local-First Storage', href: 'https://www.sqlite.org/' }],
  },
}
