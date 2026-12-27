import type { Lang } from '../i18n'

// The three downloads mirror fixnotespace/fixnote-skills at 65d9c34.
export const collection = [
  { id: 'project-handoff', name: 'Project Handoff' },
  { id: 'compare-ai-answers', name: 'Compare AI Answers' },
  { id: 'remember-my-rules', name: 'Remember My Rules' },
] as const

type Sample = { task: string; prompt: string; result: string }
type Page = {
  title: string
  headline: string
  intro: string
  choose: string
  request: string
  reply: string
  copy: string
  copied: string
  manual: string
  download: string
  source: string
  setup: string
  steps: string[]
  guide: string
  open: string
  check: string
  examples: Record<(typeof collection)[number]['id'], Sample>
}
export const pages: Record<Lang, Page> = {
  en: {
    title: 'Free Agent Skills for ChatGPT, Claude and Codex | Fixnote',
    headline: 'Free Agent Skills',
    intro:
      'Pick a task, download one SKILL.md file and try it in your AI chat. No account needed to download.',
    choose: 'Choose a skill',
    request: 'Try this prompt',
    reply: 'Example result',
    copy: 'Copy prompt',
    copied: 'Copied',
    manual: 'Select the prompt and copy it manually.',
    download: 'Download SKILL.md',
    source: 'Read the file',
    setup: 'How to use a skill',
    steps: [
      'Download the file. Attach it to a chat that accepts Markdown, paste the example prompt and send it.',
      'To share the skill across assistants, open Fixnote → Skills → Import SKILL.md. Choose the file.',
      'Open the skill, choose Projects → Connect to project and select a folder. Let each assistant access that folder in Settings → Fixnote MCP. Saving notes requires write access.',
    ],
    guide: 'Connect your assistants',
    open: 'Open Fixnote',
    check: 'Check your own SKILL.md',
    examples: {
      'project-handoff': {
        task: 'Continue in another chat',
        prompt:
          'Use Project Handoff. We agreed on Thursday at 10:00 UTC for the Atlas workshop. Claude should draft an invite, but leave out the rehearsal. Give me the text to paste.',
        result:
          'Atlas workshop · Thursday, 10:00 UTC\n\nNext step — Draft an invitation in Claude. Keep the rehearsal private. Leave the draft in the chat for review.',
      },
      'compare-ai-answers': {
        task: 'Choose between two answers',
        prompt:
          'Use Compare AI Answers. One assistant suggests $9 a month, another suggests $72 a year. I can cancel monthly and need four months. Which costs less?',
        result:
          'Choose monthly. Four months cost $36, so you save $36. At eight months the two plans cost the same.',
      },
      'remember-my-rules': {
        task: 'Stop repeating a correction',
        prompt:
          'Use Remember My Rules. For Atlas release notes only, skip the intro and say what changed. Give me a rule to copy and an example about folder export.',
        result:
          'Atlas release notes · Start with what the reader can do. Skip the introduction.\n\nExample — You can now export a folder as Markdown.',
      },
    },
  },
  ru: {
    title: 'Бесплатные скиллы для ChatGPT, Claude и Codex | Fixnote',
    headline: 'Бесплатные скиллы для ИИ',
    intro:
      'Выберите задачу, скачайте SKILL.md и попробуйте его в чате. Для скачивания регистрация не нужна.',
    choose: 'Выберите скилл',
    request: 'Что написать в чате',
    reply: 'Пример ответа',
    copy: 'Скопировать запрос',
    copied: 'Скопировано',
    manual: 'Выделите запрос и скопируйте вручную.',
    download: 'Скачать SKILL.md',
    source: 'Читать файл',
    setup: 'Как пользоваться скиллом',
    steps: [
      'Скачайте файл. Прикрепите его к чату, который умеет читать Markdown. Вставьте запрос из примера и отправьте.',
      'Чтобы пользоваться одним скиллом в разных чатах, откройте Fixnote → Скиллы → Импорт SKILL.md. Выберите файл.',
      'Откройте скилл, нажмите «Проекты» → «Подключить к проекту» и выберите папку. В «Настройки» → «Fixnote MCP» дайте каждому помощнику доступ к этой папке. Для сохранения заметок разрешите запись.',
    ],
    guide: 'Как подключить помощников',
    open: 'Открыть Fixnote',
    check: 'Проверить свой SKILL.md',
    examples: {
      'project-handoff': {
        task: 'Продолжить в другом чате',
        prompt:
          'Используй Project Handoff. Встреча по Atlas в четверг в 10:00 UTC. Пусть Claude напишет приглашение без упоминания репетиции. Дай текст для следующего чата.',
        result:
          'Встреча по Atlas · Четверг, 10:00 UTC\n\nСледующий шаг — подготовить приглашение в Claude. Репетицию не упоминать. Оставить черновик в чате для проверки.',
      },
      'compare-ai-answers': {
        task: 'Выбрать между двумя ответами',
        prompt:
          'Используй Compare AI Answers. Один ИИ советует платить 9 долларов в месяц, второй — 72 доллара в год. Мне нужно четыре месяца, отменить можно в любой месяц. Что дешевле?',
        result:
          'Выгоднее платить помесячно. Четыре месяца обойдутся в 36 долларов. Вы сэкономите 36 долларов. На восьмом месяце стоимость сравняется.',
      },
      'remember-my-rules': {
        task: 'Сохранить правило для проекта',
        prompt:
          'Используй Remember My Rules. Только для релизов Atlas сразу пиши, что изменилось. Без вступления. Дай правило для копирования и пример про экспорт папки.',
        result:
          'Релизы Atlas · Начинай с того, что теперь может сделать пользователь. Пропускай вступление.\n\nПример — Теперь можно выгрузить целую папку в Markdown.',
      },
    },
  },
  es: {
    title: 'Skills gratis para ChatGPT, Claude y Codex | Fixnote',
    headline: 'Skills gratis para IA',
    intro:
      'Elige una tarea, descarga un archivo SKILL.md y pruébalo en tu chat. Puedes descargarlo sin registrarte.',
    choose: 'Elige un skill',
    request: 'Prueba este mensaje',
    reply: 'Ejemplo de respuesta',
    copy: 'Copiar mensaje',
    copied: 'Copiado',
    manual: 'Selecciona el mensaje y cópialo manualmente.',
    download: 'Descargar SKILL.md',
    source: 'Leer el archivo',
    setup: 'Cómo usar un skill',
    steps: [
      'Descarga el archivo. Adjunta el archivo a un chat que acepte Markdown, pega el mensaje de ejemplo y envíalo.',
      'Para compartir el skill entre asistentes, abre Fixnote → Skills → Importar SKILL.md. Selecciona el archivo.',
      'Abre el skill, elige Proyectos → Conectar a proyecto y selecciona una carpeta. En Ajustes → Fixnote MCP, dale acceso a cada asistente. Para guardar notas, permite también la escritura.',
    ],
    guide: 'Conecta tus asistentes',
    open: 'Abrir Fixnote',
    check: 'Revisa tu propio SKILL.md',
    examples: {
      'project-handoff': {
        task: 'Continuar en otro chat',
        prompt:
          'Usa Project Handoff. Acordamos celebrar el taller de Atlas el jueves a las 10:00 UTC. Quiero que Claude redacte la invitación sin mencionar el ensayo. Dame el texto para el otro chat.',
        result:
          'Taller de Atlas · Jueves, 10:00 UTC\n\nPróximo paso — Redactar la invitación en Claude. Omitir el ensayo y dejar el borrador en el chat para revisión.',
      },
      'compare-ai-answers': {
        task: 'Elegir entre dos respuestas',
        prompt:
          'Usa Compare AI Answers. Un asistente recomienda pagar 9 dólares al mes y otro 72 al año. Puedo cancelar cada mes y necesito cuatro meses. ¿Qué me conviene?',
        result:
          'Elige el plan mensual. Cuatro meses cuestan 36 dólares y ahorras otros 36. A los ocho meses, los dos planes cuestan lo mismo.',
      },
      'remember-my-rules': {
        task: 'Guardar una regla del proyecto',
        prompt:
          'Usa Remember My Rules. Solo en las notas de versión de Atlas, empieza con lo que ha cambiado y omite la introducción. Dame una regla para copiar y un ejemplo sobre la exportación de carpetas.',
        result:
          'Versiones de Atlas · Empieza con lo que el usuario ya puede hacer. Omite la introducción.\n\nEjemplo — Ya puedes exportar una carpeta entera en Markdown.',
      },
    },
  },
}
