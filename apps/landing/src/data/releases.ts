import announcements from '../../../../packages/i18n/src/releases.json'
import type { SiteLang } from '../i18n'

/** One released version: its date and what changed for people, newest first. Empty notes mean only the site changed. */
export interface Release {
  version: string
  date: string
  /** Written in the site languages; a language without notes of its own reads the English ones. */
  notes: Record<SiteLang, readonly string[]> & { ru?: readonly string[] }
}

export const RELEASES: readonly Release[] = [
  ...announcements,
  {
    version: '0.2.2',
    date: '2026-11-29',
    notes: {
      en: [
        'Remote MCP access at mcp.fixnote.space connects ChatGPT, claude.ai and other web AI apps directly to your open desktop or web Fixnote device without storing notes or keys on the relay.',
        'Agent Skills support (SKILL.md, SEP-2640 and Outbox proposals): keep reusable agent instructions in Fixnote alongside your notes and approve edits before they apply.',
        'Protected Fragments: encrypt sensitive snippets inside a note so they stay hidden from search, AI, MCP, exports and shared links.',
        'Deep PDF OCR and image text search on device, plus built-in local ONNX LLM support alongside Ollama for fully offline AI.',
        'Shared folders now support four roles (Owner, Admin, Moderator, Reader) and inline comments with @mentions.',
        'Discord capture, browser extension capture, saved links and virtualized lists for smooth performance on large libraries.',
      ],
      es: [
        'El acceso MCP remoto en mcp.fixnote.space conecta ChatGPT, claude.ai y otras apps de IA web directamente con tu dispositivo Fixnote abierto sin guardar notas ni claves en el relay.',
        'Compatibilidad con Agent Skills (SKILL.md, SEP-2640 y propuestas en Outbox): guarda instrucciones reutilizables junto a tus notas y aprueba cada cambio antes de aplicarlo.',
        'Fragmentos protegidos: cifra datos sensibles dentro de una nota para que queden fuera de la búsqueda, la IA, MCP, la exportación y los enlaces compartidos.',
        'OCR de PDF e imágenes en el propio dispositivo, además de modelos LLM ONNX integrados junto a Ollama para usar IA totalmente sin conexión.',
        'Las carpetas compartidas admiten cuatro roles (Propietario, Administrador, Moderador y Lector) y comentarios con menciones @.',
        'Captura desde Discord, extensión de navegador, enlaces guardados y listas virtualizadas para un rendimiento fluido en bibliotecas grandes.',
      ],
      ru: [
        'Удалённый доступ по MCP на mcp.fixnote.space подключает ChatGPT, claude.ai и другие веб-приложения с ИИ напрямую к вашему открытому устройству Fixnote на компьютере или в вебе, не сохраняя заметки и ключи на ретрансляторе.',
        'Поддержка Agent Skills (SKILL.md, предложения SEP-2640 и Outbox): храните переиспользуемые инструкции для агентов в Fixnote рядом с заметками и одобряйте правки до их применения.',
        'Защищённые фрагменты: шифруйте чувствительные отрывки внутри заметки, чтобы они оставались скрытыми от поиска, ИИ, MCP, экспорта и общих ссылок.',
        'Глубокий OCR для PDF и поиск текста на изображениях на устройстве, а также встроенная поддержка локальных LLM через ONNX наряду с Ollama для полностью офлайн-ИИ.',
        'Общие папки теперь поддерживают четыре роли (владелец, администратор, модератор, читатель) и комментарии по тексту с упоминаниями через @.',
        'Сохранение из Discord, расширение для браузера, сохранённые ссылки и виртуализированные списки для плавной работы на больших библиотеках.',
      ],
    },
  },
  {
    version: '0.1.32',
    date: '2026-10-09',
    notes: {
      en: [],
      es: [],
      ru: [],
    },
  },
  {
    version: '0.1.31',
    date: '2026-10-02',
    notes: {
      en: ['While Pro is paid for, the app no longer opens a second checkout.'],
      es: ['Mientras Pro está pagado, la app ya no abre un segundo pago.'],
      ru: ['Пока Pro оплачен, приложение больше не открывает вторую страницу оплаты.'],
    },
  },
  {
    version: '0.1.30',
    date: '2026-10-02',
    notes: {
      en: [
        'Settings now has a Billing section with your payments, receipts, a switch to yearly and cancelling.',
      ],
      es: [
        'Los ajustes tienen una sección Facturación con tus pagos, recibos, el cambio a anual y la cancelación.',
      ],
      ru: [
        'В настройках появился раздел «Оплата» с вашими платежами, чеками, переходом на годовой план и отменой.',
      ],
    },
  },
  {
    version: '0.1.29',
    date: '2026-10-02',
    notes: {
      en: [
        'Sync talks to the server far less often, because changes from other devices now arrive on their own.',
        'A shared note saved with the wrong key now repairs itself.',
      ],
      es: [
        'La sincronización consulta el servidor mucho menos, porque los cambios de otros dispositivos llegan solos.',
        'Una nota compartida guardada con la clave equivocada ahora se repara sola.',
      ],
      ru: [
        'Синхронизация обращается к серверу гораздо реже, потому что изменения с других устройств теперь приходят сами.',
        'Общая заметка, сохранённая с неправильным ключом, теперь исправляется сама.',
      ],
    },
  },
  {
    version: '0.1.28',
    date: '2026-10-01',
    notes: {
      en: [
        'After paying on the site, the browser takes you back to the desktop app.',
        'On first launch a short welcome shows where to start.',
        'Pro can be paid for in crypto.',
      ],
      es: [
        'Después de pagar en el sitio, el navegador te devuelve a la app de escritorio.',
        'Al abrirla por primera vez, una bienvenida breve muestra por dónde empezar.',
        'Pro se puede pagar con criptomonedas.',
      ],
      ru: [
        'После оплаты на сайте браузер возвращает вас в приложение для компьютера.',
        'При первом запуске короткое приветствие показывает, с чего начать.',
        'Pro можно оплатить криптовалютой.',
      ],
    },
  },
  {
    version: '0.1.27',
    date: '2026-10-01',
    notes: {
      en: [
        'Pick several notes with a long press or Ctrl-click, then pin, move, tidy up or delete them at once.',
        "A note's time changes only with its text and stays the same through sync.",
        'Summaries of meetings held in Russian are more accurate.',
        'One button rejects all of the AI’s suggested edits.',
      ],
      es: [
        'Elige varias notas con una pulsación larga o Ctrl y clic, y fíjalas, muévelas, ordénalas o bórralas a la vez.',
        'La hora de una nota solo cambia con su texto y se conserva al sincronizar.',
        'Los resúmenes de reuniones en ruso son más precisos.',
        'Un botón rechaza todas las ediciones propuestas por la IA.',
      ],
      ru: [
        'Выберите несколько заметок долгим нажатием или щелчком с Ctrl, а затем закрепите, переместите, упорядочьте или удалите их сразу.',
        'Время заметки меняется только вместе с её текстом и остаётся прежним при синхронизации.',
        'Конспекты встреч на русском стали точнее.',
        'Одна кнопка отклоняет все правки, предложенные ИИ.',
      ],
    },
  },
  {
    version: '0.1.26',
    date: '2026-10-01',
    notes: {
      en: [
        'Launching Fixnote again brings up the running app instead of a second copy.',
        'The tray icon creates a note, starts a voice note, opens today’s note and search.',
      ],
      es: [
        'Abrir Fixnote otra vez muestra la app que ya está abierta en lugar de una segunda copia.',
        'El icono de la bandeja crea una nota, empieza una nota de voz, abre la nota de hoy y la búsqueda.',
      ],
      ru: [
        'Повторный запуск Fixnote открывает уже работающее приложение, а не вторую копию.',
        'Значок в трее создаёт заметку, начинает голосовую заметку, открывает заметку за сегодня и поиск.',
      ],
    },
  },
  {
    version: '0.1.25',
    date: '2026-09-30',
    notes: {
      en: [
        'Call summaries work on macOS 14.2 and later.',
        'Closing the window hides Fixnote to the tray or menu bar, and it keeps running.',
        'Settings show how much space each on-device model takes.',
      ],
      es: [
        'Los resúmenes de llamadas funcionan en macOS 14.2 y posteriores.',
        'Cerrar la ventana oculta Fixnote en la bandeja o la barra de menús, y sigue funcionando.',
        'Los ajustes muestran cuánto ocupa cada modelo del dispositivo.',
      ],
      ru: [
        'Конспекты звонков работают на macOS 14.2 и новее.',
        'Закрытие окна сворачивает Fixnote в трей или строку меню, и приложение продолжает работать.',
        'Настройки показывают, сколько места занимает каждая модель на устройстве.',
      ],
    },
  },
  {
    version: '0.1.24',
    date: '2026-09-30',
    notes: {
      en: [
        'Fixnote records a call on Windows and turns it into a note with a summary.',
        'The web app works well on phones: the back button, layouts for narrow screens, the iOS keyboard and a home screen icon.',
      ],
      es: [
        'Fixnote graba una llamada en Windows y la convierte en una nota con resumen.',
        'La app web funciona bien en el móvil: el botón Atrás, diseños para pantallas estrechas, el teclado de iOS y un icono en la pantalla de inicio.',
      ],
      ru: [
        'Fixnote записывает звонок в Windows и превращает его в заметку с конспектом.',
        'Веб-приложение хорошо работает на телефонах: кнопка «назад», макеты для узких экранов, клавиатура iOS и значок на главном экране.',
      ],
    },
  },
  {
    version: '0.1.23',
    date: '2026-09-30',
    notes: {
      en: ['Text in a note opened from a share link can be selected and copied.'],
      es: ['El texto de una nota abierta desde un enlace se puede seleccionar y copiar.'],
      ru: ['Текст в заметке, открытой по ссылке, можно выделять и копировать.'],
    },
  },
  {
    version: '0.1.22',
    date: '2026-09-29',
    notes: {
      en: [
        'The app opens without flashes and in the right theme straight away.',
        'Folded folders stay folded after a restart.',
        'Fixnote AI sees your folders and can think longer about a hard question.',
      ],
      es: [
        'La app se abre sin destellos y con el tema correcto desde el principio.',
        'Las carpetas plegadas siguen plegadas tras reiniciar.',
        'Fixnote AI ve tus carpetas y puede pensar más a fondo una pregunta difícil.',
      ],
      ru: [
        'Приложение открывается без вспышек и сразу в нужной теме.',
        'Свёрнутые папки остаются свёрнутыми после перезапуска.',
        'Fixnote AI видит ваши папки и может дольше обдумывать сложный вопрос.',
      ],
    },
  },
  {
    version: '0.1.21',
    date: '2026-09-29',
    notes: {
      en: [
        'Dictation is faster, and your voice never leaves the device.',
        'Edits made by an assistant connected over MCP show up at once in an open shared note.',
      ],
      es: [
        'El dictado es más rápido y tu voz nunca sale del dispositivo.',
        'Las ediciones de un asistente conectado por MCP aparecen al momento en una nota compartida abierta.',
      ],
      ru: [
        'Диктовка стала быстрее, а ваш голос никогда не покидает устройство.',
        'Правки ассистента, подключённого по MCP, сразу появляются в открытой общей заметке.',
      ],
    },
  },
  {
    version: '0.1.20',
    date: '2026-09-29',
    notes: {
      en: [
        'On a Mac you can bring your notes over from Apple Notes, folders included.',
        'The assistant chat box grows with your text.',
      ],
      es: [
        'En el Mac puedes traer tus notas de Apple Notes, con sus carpetas.',
        'El cuadro del chat con el asistente crece con el texto.',
      ],
      ru: [
        'На Mac можно перенести свои заметки из Apple Notes вместе с папками.',
        'Поле чата с ассистентом растёт вместе с текстом.',
      ],
    },
  },
  {
    version: '0.1.19',
    date: '2026-09-29',
    notes: {
      en: [
        'Fixnote reads the text in images on your device, and search finds it.',
        'An AI edit to an open note is typed in place, so you watch it happen.',
        'Fixnote AI works in shared notes too.',
      ],
      es: [
        'Fixnote lee el texto de las imágenes en tu dispositivo, y la búsqueda lo encuentra.',
        'Una edición de la IA en una nota abierta se escribe en su sitio, a la vista.',
        'Fixnote AI también funciona en las notas compartidas.',
      ],
      ru: [
        'Fixnote распознаёт текст на изображениях на вашем устройстве, и поиск его находит.',
        'Правка ИИ в открытой заметке печатается на месте, так что вы видите, как это происходит.',
        'Fixnote AI работает и в общих заметках.',
      ],
    },
  },
  {
    version: '0.1.18',
    date: '2026-09-29',
    notes: {
      en: [
        'The assistant finds, creates and edits notes itself, remembers the conversation and can undo all its changes at once.',
        'On-device models are listed in Settings → Advanced with their size, download and remove.',
        'You can send the assistant voice messages in the chat.',
      ],
      es: [
        'El asistente busca, crea y edita notas por sí mismo, recuerda la conversación y deshace todos sus cambios a la vez.',
        'Los modelos del dispositivo aparecen en Ajustes → Avanzado con su tamaño, descarga y borrado.',
        'Puedes mandar mensajes de voz al asistente en el chat.',
      ],
      ru: [
        'Ассистент сам находит, создаёт и правит заметки, помнит разговор и может отменить все свои изменения сразу.',
        'Модели на устройстве перечислены в «Настройки → Дополнительно» с их размером, загрузкой и удалением.',
        'В чате можно отправлять ассистенту голосовые сообщения.',
      ],
    },
  },
  {
    version: '0.1.17',
    date: '2026-09-29',
    notes: {
      en: ["A device's notes belong to one account, and the Pro trial starts when you choose."],
      es: [
        'Las notas de un dispositivo pertenecen a una cuenta, y la prueba de Pro empieza cuando tú quieras.',
      ],
      ru: [
        'Заметки устройства принадлежат одной учётной записи, а пробный период Pro начинается когда выберете вы.',
      ],
    },
  },
  {
    version: '0.1.16',
    date: '2026-09-29',
    notes: {
      en: ['Signing out asks what to do with the notes on the device.'],
      es: ['Al cerrar sesión, Fixnote pregunta qué hacer con las notas del dispositivo.'],
      ru: ['При выходе из аккаунта приложение спрашивает, что делать с заметками на устройстве.'],
    },
  },
  {
    version: '0.1.15',
    date: '2026-09-29',
    notes: {
      en: ['Pro can be paid for during the beta too.'],
      es: ['Pro también se puede pagar durante la beta.'],
      ru: ['Pro можно оплатить и во время беты.'],
    },
  },
  {
    version: '0.1.14',
    date: '2026-09-28',
    notes: {
      en: [
        'Shared notes can hold files and images.',
        'Notes can be shown as cards, a list or a compact list, and sorted.',
      ],
      es: [
        'Las notas compartidas admiten archivos e imágenes.',
        'Las notas se pueden ver como tarjetas, lista o lista compacta, y ordenar.',
      ],
      ru: [
        'Общие заметки могут содержать файлы и изображения.',
        'Заметки можно показывать карточками, списком или компактным списком и сортировать.',
      ],
    },
  },
  {
    version: '0.1.13',
    date: '2026-09-28',
    notes: {
      en: [
        'Pro arrived, with a 7-day trial and payment in the app.',
        'Assistants connected over MCP see the images and files in notes.',
        'The recovery phrase shows only after a code sent to your email.',
      ],
      es: [
        'Llegó Pro, con 7 días de prueba y pago dentro de la app.',
        'Los asistentes conectados por MCP ven las imágenes y archivos de las notas.',
        'La frase de recuperación solo aparece tras un código enviado a tu correo.',
      ],
      ru: [
        'Появился Pro: 7 дней пробного периода и оплата в приложении.',
        'Ассистенты, подключённые по MCP, видят изображения и файлы в заметках.',
        'Фраза восстановления показывается только после кода, отправленного на вашу почту.',
      ],
    },
  },
  {
    version: '0.1.12',
    date: '2026-09-28',
    notes: {
      en: ['Each person in a shared note gets a colour of their own.'],
      es: ['Cada persona en una nota compartida tiene su propio color.'],
      ru: ['У каждого участника общей заметки свой цвет.'],
    },
  },
  {
    version: '0.1.11',
    date: '2026-09-28',
    notes: {
      en: [
        'Buttons that wait for the server show a spinner.',
        'Telegram and assistant connections live in a new Integrations section.',
      ],
      es: [
        'Los botones que esperan al servidor muestran un indicador de carga.',
        'Telegram y los asistentes se conectan desde una nueva sección Integraciones.',
      ],
      ru: [
        'Кнопки, которые ждут ответа сервера, показывают индикатор загрузки.',
        'Подключения Telegram и ассистентов переехали в новый раздел «Интеграции».',
      ],
    },
  },
  {
    version: '0.1.10',
    date: '2026-09-28',
    notes: {
      en: [
        'Whole folders can be shared just like notes.',
        'An invitation has to be accepted and expires after 30 days.',
        'You see other people’s cursors in a shared note.',
      ],
      es: [
        'Se pueden compartir carpetas enteras igual que las notas.',
        'Una invitación hay que aceptarla y caduca a los 30 días.',
        'En una nota compartida ves los cursores de los demás.',
      ],
      ru: [
        'Целыми папками можно делиться так же, как заметками.',
        'Приглашение нужно принять, и через 30 дней оно истекает.',
        'В общей заметке вы видите курсоры других людей.',
      ],
    },
  },
  {
    version: '0.1.9',
    date: '2026-09-28',
    notes: {
      en: [
        'Share a note with someone by email and edit it together in real time.',
        'In a narrow window Fixnote rearranges itself to fit.',
      ],
      es: [
        'Comparte una nota con alguien por correo y editadla juntos en tiempo real.',
        'En una ventana estrecha, Fixnote se reorganiza para caber.',
      ],
      ru: [
        'Поделитесь заметкой с кем-то по почте и редактируйте её вместе в реальном времени.',
        'В узком окне Fixnote перестраивается, чтобы всё поместилось.',
      ],
    },
  },
  {
    version: '0.1.8',
    date: '2026-09-27',
    notes: {
      en: ['A folder also shows the notes in its subfolders.'],
      es: ['Una carpeta muestra también las notas de sus subcarpetas.'],
      ru: ['Папка также показывает заметки из своих подпапок.'],
    },
  },
  {
    version: '0.1.7',
    date: '2026-09-27',
    notes: {
      en: [
        'When one note changes on two devices, Fixnote keeps both versions and lets you compare them.',
        'Two daily notes for the same date are merged into one.',
      ],
      es: [
        'Si una nota cambia en dos dispositivos, Fixnote guarda ambas versiones y te deja compararlas.',
        'Dos notas diarias de la misma fecha se unen en una.',
      ],
      ru: [
        'Когда заметка меняется на двух устройствах, Fixnote сохраняет обе версии и даёт их сравнить.',
        'Две ежедневные заметки за одну и ту же дату объединяются в одну.',
      ],
    },
  },
  {
    version: '0.1.6',
    date: '2026-09-27',
    notes: {
      en: ['Tables show in note card previews.'],
      es: ['Las tablas se ven en la vista previa de las tarjetas.'],
      ru: ['Таблицы видны в превью карточек заметок.'],
    },
  },
  {
    version: '0.1.5',
    date: '2026-09-27',
    notes: {
      en: [
        'Notes can hold tables.',
        'Keyboard shortcuts create a new note and a new folder.',
        'Fixnote connects to Codex over MCP.',
      ],
      es: [
        'Las notas admiten tablas.',
        'Hay atajos de teclado para crear una nota y una carpeta.',
        'Fixnote se conecta a Codex por MCP.',
      ],
      ru: [
        'Заметки могут содержать таблицы.',
        'Горячие клавиши создают новую заметку и новую папку.',
        'Fixnote подключается к Codex по MCP.',
      ],
    },
  },
  {
    version: '0.1.4',
    date: '2026-09-27',
    notes: {
      en: [
        'Assistants connected over MCP see which tasks are checked.',
        'Links sent to the Telegram bot become bookmark cards.',
      ],
      es: [
        'Los asistentes conectados por MCP ven qué tareas están marcadas.',
        'Los enlaces enviados al bot de Telegram se convierten en tarjetas.',
      ],
      ru: [
        'Ассистенты, подключённые по MCP, видят, какие задачи отмечены.',
        'Ссылки, отправленные боту Telegram, становятся карточками закладок.',
      ],
    },
  },
  {
    version: '0.1.3',
    date: '2026-09-27',
    notes: {
      en: [
        'Search by meaning no longer gets stuck.',
        'On a Mac you can drop files onto the window.',
      ],
      es: [
        'La búsqueda por significado ya no se queda atascada.',
        'En el Mac puedes soltar archivos en la ventana.',
      ],
      ru: ['Поиск по смыслу больше не зависает.', 'На Mac можно перетаскивать файлы в окно.'],
    },
  },
  {
    version: '0.1.2',
    date: '2026-09-27',
    notes: {
      en: [
        'Repeating tasks appear in the daily note on their own.',
        'You choose whether the AI applies edits at once or after you accept them.',
        'A file dropped onto the window goes into the open note or a new one.',
      ],
      es: [
        'Las tareas repetidas aparecen solas en la nota diaria.',
        'Eliges si la IA aplica las ediciones al momento o después de que las aceptes.',
        'Un archivo soltado en la ventana va a la nota abierta o a una nueva.',
      ],
      ru: [
        'Повторяющиеся задачи сами появляются в ежедневной заметке.',
        'Вы выбираете, применяет ли ИИ правки сразу или после того, как вы их примете.',
        'Файл, перетащенный в окно, попадает в открытую заметку или в новую.',
      ],
    },
  },
  {
    version: '0.1.1',
    date: '2026-09-27',
    notes: {
      en: [
        'The desktop app updates itself.',
        'Notes can be pinned, and images can be pasted into text.',
        'Assistants connected over MCP can edit, move and delete notes, and you choose which folders they see.',
      ],
      es: [
        'La app de escritorio se actualiza sola.',
        'Las notas se pueden fijar y se pueden pegar imágenes en el texto.',
        'Los asistentes conectados por MCP pueden editar, mover y borrar notas, y tú eliges qué carpetas ven.',
      ],
      ru: [
        'Приложение для компьютера обновляется само.',
        'Заметки можно закреплять, а изображения вставлять в текст.',
        'Ассистенты, подключённые по MCP, могут править, перемещать и удалять заметки, а вы выбираете, какие папки они видят.',
      ],
    },
  },
  {
    version: '0.1.0',
    date: '2026-09-26',
    notes: {
      en: ['The first version of Fixnote for Windows, macOS and the browser.'],
      es: ['La primera versión de Fixnote para Windows, macOS y el navegador.'],
      ru: ['Первая версия Fixnote для Windows, macOS и браузера.'],
    },
  },
]
