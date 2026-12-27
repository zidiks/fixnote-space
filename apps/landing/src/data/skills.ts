import type { Lang } from '../i18n'

// These downloads mirror fixnotespace/fixnote-skills at 65d9c34.
export const collection = [
  { id: 'project-handoff', name: 'Project Handoff' },
  { id: 'compare-ai-answers', name: 'Compare AI Answers' },
  { id: 'remember-my-rules', name: 'Remember My Rules' },
] as const

type Sample = { task: string; explanation: string; prompt: string }
type Page = {
  label: string
  headline: string
  description: string
  intro: string
  download: string
  setup: string
  shared: string
  open: string
  importFile: string
  steps: string[]
  guide: string
  check: string
  examples: Record<(typeof collection)[number]['id'], Sample>
}

export const pages: Record<Lang, Page> = {
  en: {
    label: 'Skills',
    headline: 'Free Agent Skills for ChatGPT, Claude and Codex',
    description:
      'Download three free SKILL.md files to pick up a project in another AI chat, compare two answers or reuse your writing rules. Each skill includes a sample prompt.',
    intro:
      'An Agent Skill is a set of instructions for an AI assistant. Download a SKILL.md file, attach it to a chat that accepts Markdown and try the prompt below. No Fixnote account required.',
    download: 'Download',
    examples: {
      'project-handoff': {
        task: 'Continue a project in another AI chat',
        explanation:
          'turns the decisions from your current chat into a short brief. Paste it into Claude or Codex so the next assistant knows what to do and what to leave alone.',
        prompt:
          'Use Project Handoff to pass our launch plan to Claude. We agreed on Thursday. Ask Claude to draft the announcement and leave the pricing section as it is.',
      },
      'compare-ai-answers': {
        task: 'Compare two AI answers',
        explanation:
          'checks where the answers disagree and which facts matter for your decision. In this example, four monthly payments cost $36, half the annual price.',
        prompt:
          'Use Compare AI Answers. ChatGPT recommends a $9 monthly plan. Claude suggests $72 a year. I only need four months and can cancel anytime. Which costs less?',
      },
      'remember-my-rules': {
        task: 'Reuse a writing rule across chats',
        explanation:
          'turns a correction into a short instruction you can paste into future chats. You decide which project it applies to.',
        prompt:
          'Use Remember My Rules. For Atlas release notes, skip the introduction and start with what the user can now do. Give me the rule and one example for folder export.',
      },
    },
    setup: 'How to share a skill through Fixnote',
    shared:
      'With Fixnote MCP, several assistants can read the same skill. When you edit it, ask each assistant to load it again.',
    open: 'Open Fixnote',
    importFile: 'and choose Skills → Import SKILL.md. Select the file you downloaded.',
    steps: [
      'Open the skill, choose Projects → Connect to project and select the project folder.',
      'In Settings → Fixnote MCP, give each assistant access to that folder. Ask it to load the skill by name.',
    ],
    guide: 'Use the same Agent Skills in Claude, Cursor and Codex',
    check: 'Check your own SKILL.md with the free validator',
  },
  ru: {
    label: 'Скиллы',
    headline: 'Бесплатные скиллы для ChatGPT, Claude и Codex',
    description:
      'Скачайте три бесплатных скилла в формате SKILL.md. Переносите проекты между чатами, сравнивайте ответы ИИ и сохраняйте правила работы. Для каждого есть пример запроса.',
    intro:
      'Скилл — это инструкция для ИИ. Скачайте файл SKILL.md, прикрепите его к чату, который умеет читать Markdown, и отправьте запрос из примера. Аккаунт в Fixnote для этого не нужен.',
    download: 'Скачать',
    examples: {
      'project-handoff': {
        task: 'Продолжить проект в другом чате',
        explanation:
          'соберёт в одном сообщении ваши решения и следующий шаг. Вставьте его в Claude или Codex, чтобы продолжить работу без пересказа всей переписки.',
        prompt:
          'Используй Project Handoff. Передай наш план запуска в Claude. Решили запускаться в четверг. Пусть Claude подготовит анонс, а раздел с ценами оставит как есть.',
      },
      'compare-ai-answers': {
        task: 'Сравнить два ответа ИИ',
        explanation:
          'покажет, в чём расходятся ответы и от чего зависит выбор. В этом примере четыре месяца стоят 36 долларов. Это вдвое дешевле годовой подписки.',
        prompt:
          'Используй Compare AI Answers. ChatGPT советует платить 9 долларов в месяц, а Claude — 72 доллара в год. Мне нужно четыре месяца, отменить подписку можно в любой момент. Что выгоднее?',
      },
      'remember-my-rules': {
        task: 'Сохранить правку как правило для новых чатов',
        explanation:
          'превратит вашу правку в короткую инструкцию. Её можно вставить в новый чат и указать, для какого проекта она действует.',
        prompt:
          'Используй Remember My Rules. В описаниях релизов Atlas сразу пиши, что теперь может сделать пользователь. Без вступления. Сформулируй правило и покажи пример про экспорт папки.',
      },
    },
    setup: 'Как использовать один скилл в разных чатах через Fixnote',
    shared:
      'Через Fixnote MCP несколько помощников могут читать один и тот же скилл. Если вы изменили инструкцию, попросите помощника загрузить её заново.',
    open: 'Откройте Fixnote',
    importFile: 'и выберите «Скиллы» → «Импорт SKILL.md». Укажите скачанный файл.',
    steps: [
      'Откройте скилл, нажмите «Проекты» → «Подключить к проекту» и выберите папку проекта.',
      'В разделе «Настройки» → «Fixnote MCP» дайте каждому помощнику доступ к этой папке. Попросите загрузить скилл по имени.',
    ],
    guide: 'Как подключить один скилл к Claude, Cursor и Codex',
    check: 'Проверить свой SKILL.md в бесплатном валидаторе',
  },
  es: {
    label: 'Skills',
    headline: 'Skills gratis para ChatGPT, Claude y Codex',
    description:
      'Descarga tres Agent Skills gratis en formato SKILL.md para retomar un proyecto en otro chat, comparar respuestas de IA y reutilizar tus reglas de redacción.',
    intro:
      'Un skill es un conjunto de instrucciones para un asistente de IA. Descarga el archivo SKILL.md, adjúntalo a un chat que admita Markdown y prueba el mensaje de ejemplo. No necesitas una cuenta de Fixnote.',
    download: 'Descargar',
    examples: {
      'project-handoff': {
        task: 'Retomar un proyecto en otro chat',
        explanation:
          'resume las decisiones del chat actual y el siguiente paso. Pega el resumen en Claude o Codex para seguir trabajando sin volver a explicar el proyecto.',
        prompt:
          'Usa Project Handoff para pasarle a Claude nuestro plan de lanzamiento. Hemos elegido el jueves. Pídele que redacte el anuncio y deje intacta la sección de precios.',
      },
      'compare-ai-answers': {
        task: 'Comparar dos respuestas de IA',
        explanation:
          'señala en qué difieren las respuestas y qué datos influyen en la decisión. En este ejemplo, cuatro meses cuestan 36 dólares, la mitad del precio anual.',
        prompt:
          'Usa Compare AI Answers. ChatGPT recomienda pagar 9 dólares al mes y Claude propone 72 al año. Solo necesito cuatro meses y puedo cancelar cuando quiera. ¿Qué me sale más barato?',
      },
      'remember-my-rules': {
        task: 'Reutilizar una regla de redacción en otros chats',
        explanation:
          'convierte una corrección en una instrucción breve que puedes pegar en otros chats. Tú decides a qué proyecto se aplica.',
        prompt:
          'Usa Remember My Rules. En las notas de versión de Atlas, empieza con lo que el usuario ya puede hacer y omite la introducción. Dame la regla y un ejemplo sobre la exportación de carpetas.',
      },
    },
    setup: 'Cómo compartir un skill a través de Fixnote',
    shared:
      'Con Fixnote MCP, varios asistentes pueden leer el mismo skill. Si cambias las instrucciones, pide a cada asistente que vuelva a cargarlo.',
    open: 'Abre Fixnote',
    importFile: 'y elige Skills → Importar SKILL.md. Selecciona el archivo que descargaste.',
    steps: [
      'Abre el skill, elige Proyectos → Conectar a proyecto y selecciona la carpeta del proyecto.',
      'En Ajustes → Fixnote MCP, da acceso a esa carpeta a cada asistente. Pídele que cargue el skill por su nombre.',
    ],
    guide: 'Cómo usar los mismos Agent Skills en Claude, Cursor y Codex',
    check: 'Comprueba tu SKILL.md con el validador gratuito',
  },
}
