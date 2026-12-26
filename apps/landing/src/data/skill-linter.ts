import type { Lang } from '../i18n'
import type { Problem } from '../lib/skill-lint'

interface Copy {
  title: string
  headline: string
  intro: string
  local: string
  label: string
  load: string
  clear: string
  check: string
  fix: string
  undo: string
  download: string
  save: string
  steps: string
  open: string
  guide: string
  valid: string
  review: string
  exampleText: string
  labels: string[]
  line: string
  copy: string
  copied: string
  drop: string
  demo: string
  reset: string
  how: string
  before: string
  after: string
  explainer: string
  faqTitle: string
  qa: [string, string][]
  issues: Record<Problem, string>
  error: string
  limits: string
  live: string
  disabled: string
  copyError: string
}
export const copy: Record<Lang, Copy> = {
  en: {
    title: 'Free SKILL.md Validator for Claude, Cursor & Codex | Fixnote',
    headline: 'SKILL.md validator',
    intro:
      'Paste an Agent Skill or drop a file to check its YAML, name and instructions. Fix formatting errors right in your browser.',
    local: 'Local only',
    label: 'Edit SKILL.md',
    load: 'Open file',
    clear: 'Clear',
    check: 'Checks',
    fix: 'Apply fix',
    undo: 'Undo',
    download: 'Download SKILL.md',
    save: 'Keep this skill in Fixnote',
    steps:
      'Download the file. In Fixnote, go to Skills → Import SKILL.md. Choose the file to reuse the same instructions across your MCP clients.',
    open: 'Open Fixnote',
    guide: 'Use the same Agent Skill in Claude, Cursor and Codex',
    valid: 'Ready to download',
    review: 'Needs attention',
    exampleText:
      'Review a release draft against test results.\n---\n\n# Release review\n\n1. List each product claim.\n2. Match it to a test result.\n3. Flag claims without evidence.',
    labels: ['YAML header', 'Skill name', 'Description', 'Instructions', 'Compatibility'],
    line: 'Line',
    copy: 'Copy',
    copied: 'Copied',
    drop: 'Drop a Markdown file here',
    demo: 'Sample',
    reset: 'Restore example',
    how: 'How to fix a SKILL.md file',
    before: 'Invalid name',
    after: 'Valid name',
    explainer:
      'A SKILL.md file pairs a YAML header with instructions an AI agent can follow. Start with a lowercase name, separate words with one hyphen and match the folder name. The example below belongs in release-review/SKILL.md.',
    faqTitle: 'SKILL.md questions',
    qa: [
      [
        'Which SKILL.md fields are required?',
        'The Agent Skills format requires name and description. Use 1–64 characters for the name and up to 1,024 for the description. Explain when to use the skill. Put instructions after the closing line of three hyphens.',
      ],
      [
        'Can I use a skill from Claude in Cursor or Codex?',
        'Start with the same SKILL.md. Check client-specific tools, scripts and permissions separately. Run a small test in each client before using the skill on a real project.',
      ],
      [
        'What does the automatic fix change?',
        'It can normalize a name, add a missing header or insert a blank description field. Fill in missing details yourself. Undo restores the previous text. Your original file is untouched.',
      ],
      [
        'Does the validator upload my file?',
        'The file is parsed in your browser. The validator sends no skill text to Fixnote or to a model. Downloading creates a local copy. Importing it into Fixnote is a separate step.',
      ],
    ],
    issues: {
      empty: 'Paste a skill or open a file to begin.',
      large: 'Keep the file below 256 KB and its header below 16 KB.',
      header: 'Start with a YAML header between two lines of three hyphens (---).',
      close: 'Add a line with --- below the metadata, before the instructions.',
      yaml: 'Check YAML syntax, duplicate keys and indentation. Use a mapping of fields.',
      name: 'Use lowercase letters, digits and single hyphens. Keep the name under 65 characters.',
      description: 'Describe when to use this skill in 1–1,024 characters.',
      body: 'Write instructions below the closing --- line.',
      compatibility: 'Use 1–500 characters for compatibility or remove this optional field.',
    },
    error: 'Open a UTF-8 Markdown file up to 256 KB.',
    limits:
      'This validator checks formatting. Review linked files and commands yourself before running a skill.',
    live: 'Live checks',
    disabled: 'Enable JavaScript to run the local validator.',
    copyError: 'Select and copy the text in the editor.',
  },
  es: {
    title: 'Validador de SKILL.md para Claude, Cursor y Codex | Fixnote',
    headline: 'Validador de SKILL.md',
    intro:
      'Pega un Agent Skill o arrastra el archivo. Comprueba el YAML, el nombre y las instrucciones y corrige el formato en el navegador.',
    local: 'En tu equipo',
    label: 'Editar SKILL.md',
    load: 'Abrir archivo',
    clear: 'Borrar',
    check: 'Validación',
    fix: 'Aplicar corrección',
    undo: 'Deshacer',
    download: 'Descargar SKILL.md',
    save: 'Guarda el skill en Fixnote',
    steps:
      'Descarga el archivo. En Fixnote, ve a Skills → Importar SKILL.md y selecciónalo para reutilizar las instrucciones en tus clientes MCP.',
    open: 'Abrir Fixnote',
    guide: 'Usa el mismo Agent Skill en Claude, Cursor y Codex',
    valid: 'Listo para descargar',
    review: 'Revisa estos puntos',
    exampleText:
      'Revisar el anuncio con los resultados de las pruebas.\n---\n\n# Revisar el anuncio\n\n1. Enumera las afirmaciones.\n2. Busca una prueba para cada una.\n3. Señala las que falten.',
    labels: ['Cabecera YAML', 'Nombre del skill', 'Descripción', 'Instrucciones', 'Compatibilidad'],
    line: 'Línea',
    copy: 'Copiar',
    copied: 'Copiado',
    drop: 'Suelta aquí el archivo Markdown',
    demo: 'Ejemplo',
    reset: 'Restaurar ejemplo',
    how: 'Cómo corregir un archivo SKILL.md',
    before: 'Nombre incorrecto',
    after: 'Nombre válido',
    explainer:
      'Un archivo SKILL.md reúne una cabecera YAML y las instrucciones para un agente de IA. Escribe el nombre en minúsculas, separa las palabras con un guion y usa el mismo nombre para la carpeta. El ejemplo corresponde a release-review/SKILL.md.',
    faqTitle: 'Preguntas sobre SKILL.md',
    qa: [
      [
        '¿Qué campos son obligatorios en SKILL.md?',
        'El formato Agent Skills requiere name y description. El nombre admite de 1 a 64 caracteres y la descripción hasta 1024. Explica cuándo usar el skill. Escribe las instrucciones tras los tres guiones de cierre.',
      ],
      [
        '¿Puedo usar un skill de Claude en Cursor o Codex?',
        'Puedes partir del mismo SKILL.md. Revisa las herramientas, los scripts y los permisos de cada cliente. Prueba el resultado en una tarea pequeña.',
      ],
      [
        '¿Qué modifica la corrección automática?',
        'Puede normalizar el nombre, añadir la cabecera o insertar un campo de descripción vacío. Completa los datos y pulsa Deshacer si quieres recuperar el texto anterior. El archivo original se conserva.',
      ],
      [
        '¿Se sube el archivo a algún servidor?',
        'El navegador procesa el archivo en tu dispositivo. El validador no envía el texto a Fixnote ni a un modelo. La descarga crea una copia local que puedes importar después.',
      ],
    ],
    issues: {
      empty: 'Pega un skill o abre un archivo para empezar.',
      large: 'Limita el archivo a 256 KB y la cabecera a 16 KB.',
      header: 'Empieza con una cabecera YAML entre dos líneas de tres guiones (---).',
      close: 'Añade una línea con --- después de los metadatos y antes de las instrucciones.',
      yaml: 'Revisa la sintaxis YAML, las claves duplicadas y la sangría. Usa pares de campos y valores.',
      name: 'Usa minúsculas, dígitos y guiones simples. Máximo 64 caracteres.',
      description: 'Explica cuándo usar el skill en 1–1024 caracteres.',
      body: 'Escribe las instrucciones después de la línea de cierre ---.',
      compatibility: 'Usa entre 1 y 500 caracteres en compatibility o quita el campo opcional.',
    },
    error: 'Usa un archivo Markdown UTF-8 de hasta 256 KB.',
    limits:
      'Este validador comprueba el formato. Revisa los archivos enlazados y los comandos antes de ejecutar el skill.',
    live: 'Validación al editar',
    disabled: 'Activa JavaScript para usar el validador local.',
    copyError: 'Selecciona el texto y cópialo desde el editor.',
  },
  ru: {
    title: 'Проверка SKILL.md для Claude, Cursor и Codex | Fixnote',
    headline: 'Валидатор SKILL.md',
    intro:
      'Вставьте текст навыка или перетащите файл. Проверьте YAML, имя и инструкции и исправьте ошибки прямо в браузере.',
    local: 'На устройстве',
    label: 'Редактор SKILL.md',
    load: 'Открыть файл',
    clear: 'Очистить',
    check: 'Проверка',
    fix: 'Исправить',
    undo: 'Отменить',
    download: 'Скачать SKILL.md',
    save: 'Сохраните навык в Fixnote',
    steps:
      'Скачайте файл. В Fixnote выберите «Скиллы → Импорт SKILL.md» и откройте его. Навык можно будет использовать в разных клиентах MCP.',
    open: 'Открыть Fixnote',
    guide: 'Как использовать один навык в Claude, Cursor и Codex',
    valid: 'Файл готов к скачиванию',
    review: 'Есть замечания',
    exampleText:
      'Сверять анонс релиза с результатами тестов.\n---\n\n# Проверка анонса\n\n1. Выпиши все обещания.\n2. Найди тест для каждого.\n3. Отметь, что ещё нужно проверить.',
    labels: ['Заголовок YAML', 'Имя навыка', 'Описание', 'Инструкции', 'Совместимость'],
    line: 'Строка',
    copy: 'Копировать',
    copied: 'Скопировано',
    drop: 'Перетащите сюда файл Markdown',
    demo: 'Пример',
    reset: 'Вернуть пример',
    how: 'Как исправить файл SKILL.md',
    before: 'Ошибка в имени',
    after: 'Правильное имя',
    explainer:
      'SKILL.md содержит заголовок YAML и инструкции для ИИ-агента. Имя пишут строчными буквами, а слова разделяют одним дефисом. Папка должна называться так же, как навык. Для этого примера путь к файлу будет release-review/SKILL.md.',
    faqTitle: 'Вопросы о SKILL.md',
    qa: [
      [
        'Какие поля обязательны в SKILL.md?',
        'Стандарт Agent Skills требует поля name и description. Имя занимает от 1 до 64 символов, описание — до 1024. Объясните, когда применять навык. После закрывающей строки из трёх дефисов напишите инструкции.',
      ],
      [
        'Можно ли использовать навык из Claude в Cursor или Codex?',
        'Можно взять за основу один файл SKILL.md. Проверьте инструменты, скрипты и права доступа в каждом клиенте. Перед работой над проектом выполните небольшую тестовую задачу.',
      ],
      [
        'Что меняет автоматическое исправление?',
        'Оно может поправить имя, добавить заголовок или пустое поле описания. Недостающие сведения заполните сами. Кнопка отмены возвращает предыдущий текст. Исходный файл сохраняется без изменений.',
      ],
      [
        'Куда отправляется текст навыка?',
        'Файл обрабатывается в браузере. Валидатор не отправляет его содержимое в Fixnote или модели. При скачивании создаётся локальная копия. Импорт в Fixnote — отдельный шаг.',
      ],
    ],
    issues: {
      empty: 'Вставьте навык или откройте файл.',
      large: 'Максимальный размер файла — 256 КБ, заголовка — 16 КБ.',
      header: 'Начните файл с заголовка YAML между двумя строками из трёх дефисов (---).',
      close: 'После метаданных поставьте строку --- и ниже напишите инструкции.',
      yaml: 'Проверьте синтаксис YAML, повторы ключей и отступы. Нужны пары полей и значений.',
      name: 'Используйте строчные буквы, цифры и одинарные дефисы. До 64 символов.',
      description: 'Опишите, когда нужен навык. От 1 до 1024 символов.',
      body: 'Добавьте инструкции после закрывающей строки ---.',
      compatibility: 'Поле compatibility должно содержать от 1 до 500 символов. Его можно убрать.',
    },
    error: 'Выберите файл Markdown в UTF-8 до 256 КБ.',
    limits:
      'Валидатор проверяет формат файла. Перед запуском навыка проверьте команды и связанные файлы.',
    live: 'Проверка при вводе',
    disabled: 'Включите JavaScript для проверки в браузере.',
    copyError: 'Выделите текст в редакторе и скопируйте вручную.',
  },
}
