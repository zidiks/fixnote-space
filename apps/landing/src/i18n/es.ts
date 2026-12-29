import type { Dict } from './index'

export const es: Dict = {
  meta: {
    siteName: 'Fixnote',
    home: {
      title: 'Notas cifradas y memoria privada para IA con MCP | Fixnote',
      description:
        'Notas cifradas de extremo a extremo con búsqueda local, voz sin internet y MCP. Memoria privada para asistentes de IA con claves solo tuyas. Gratis, sin cuenta.',
    },
    features: {
      title: 'Funciones: notas cifradas, búsqueda local y MCP | Fixnote',
      description:
        'Notas con cifrado de extremo a extremo, búsqueda semántica local, OCR de PDF e imágenes, dictado sin internet, resúmenes de llamadas y MCP para agentes de IA.',
    },
    security: {
      title: 'Seguridad: notas cifradas de extremo a extremo | Fixnote',
      description:
        'Cómo Fixnote cifra notas en el dispositivo (XChaCha20-Poly1305), qué queda en conocimiento cero al sincronizar y qué llega a tu proveedor de IA.',
    },
    spec: {
      title: 'Especificación abierta de fixnote.db (SQLite) | Fixnote',
      description:
        'Especificación pública CC0 de la base local SQLite de Fixnote (fixnote.db) y archivos adjuntos: esquema v23, reglas de lectura/escritura y ejemplos SQL/Python.',
    },
    privacy: {
      title: 'Política de privacidad y manejo de datos cifrados | Fixnote',
      description:
        'Qué datos tiene Fixnote, para qué los necesita y cómo borrarlos. Qué queda en tu dispositivo, qué ve el servidor cifrado y cómo eliminar tu cuenta.',
    },
    terms: {
      title: 'Términos del servicio | Fixnote',
      description:
        'Condiciones de uso de Fixnote Free y Pro, sincronización cifrada de extremo a extremo, frase de recuperación y conexiones MCP local o remoto.',
    },
    faq: {
      title: 'Preguntas frecuentes de Fixnote: precio, privacidad y MCP',
      description:
        'Respuestas a lo que preguntan antes de instalar Fixnote: si es gratis, quién lee tus notas, si funciona sin internet, qué ven el asistente y MCP, cómo pasar notas.',
    },
    download: {
      title: 'Descargar notas cifradas para Windows, Mac y Web | Fixnote',
      description:
        'Descarga Fixnote para Windows y macOS (Apple Silicon e Intel) o abre la versión web. Notas cifradas de extremo a extremo con MCP local. Gratis y sin cuenta.',
    },
    blog: {
      title: 'Blog de notas, IA y privacidad | Fixnote',
      description:
        'Cómo tomar notas que luego encuentras, cómo funciona el cifrado de extremo a extremo y cómo un asistente te ayuda a recordar.',
    },
    releaseNotes: {
      title: 'Historial de versiones y novedades de Fixnote | Fixnote',
      description:
        'Todas las versiones de Fixnote en orden: qué se añadió y qué se corrigió en las apps de Windows y macOS y en la versión web.',
    },
    setup: {
      title: 'Cómo instalar en Windows y macOS | Fixnote',
      description:
        'Cómo descargar e instalar Fixnote, qué hacer con el aviso de macOS y de SmartScreen la primera vez y cómo activar Pro.',
    },
    windows: {
      title: 'App de notas para Windows 10 y 11, gratis | Fixnote',
      description:
        'App de notas para Windows 10 y 11: resúmenes de llamadas sin bot, dictado sin internet, atajos desde cualquier ventana y cifrado. Gratis y sin cuenta.',
    },
    notFound: { title: 'Página no encontrada | Fixnote', description: 'Esta página no existe.' },
  },

  nav: {
    home: 'Inicio',
    features: 'Funciones',
    security: 'Seguridad',
    spec: 'Formato fixnote.db',
    blog: 'Blog',
    download: 'Descargar',
    pricing: 'Precios',
    faq: 'Preguntas',
    open: 'Abrir',
    overview: 'Resumen',
    tools: 'Herramientas',
    compare: 'Comparar',
    menu: 'Menú',
    releaseNotes: 'Novedades',
    setup: 'Instalación',
    comparisons: 'Comparativas',
    skip: 'Ir al contenido',
    language: 'Idioma',
    windows: 'Fixnote para Windows',
    tidy: 'Ordenar',
    integrations: 'Integraciones',
    search: 'Búsqueda',
    privacy: 'Privacidad',
    help: 'Ayuda',
  },

  hero: {
    eyebrow: 'Notas privadas con asistente',
    subtitle: 'Anota a tu manera. Encuentra al instante.',
    lead: 'Escríbelo, díctalo o envíalo por Telegram. El asistente responde a partir de tus notas y muestra de dónde sacó cada respuesta.',
    download: 'Descargar',
    downloadFor: { mac: 'Descargar para macOS', windows: 'Descargar para Windows' },
    more: 'Más información',
    platforms: 'Windows, macOS y navegador · Gratis y sin cuenta',
    shotAlt: 'Fixnote: las notas de hoy y un asistente que responde con enlaces a las notas',
  },

  intro: {
    line1: 'Notas privadas para ti',
    line2: 'y tus agentes de IA.',
    lead: 'Cifrado de extremo a extremo en tu dispositivo.\nBusca en local y dale memoria duradera a asistentes de IA compatibles por MCP.',
    download: 'Descargar',
    tryBrowser: 'Probar en el navegador',
    free: 'Gratis',
    noAccount: 'Sin cuenta',
    shotAlt:
      'Fixnote: una nota de viaje compartida que editan varias personas y el asistente encontrando notas relacionadas',
    offline: { title: 'Funciona sin conexión', text: 'Escribe y busca tus notas sin internet.' },
    together: { title: 'Editad juntos', text: 'Comparte notas y ve los cambios al instante.' },
    encrypted: {
      title: 'Cifrado de extremo a extremo',
      text: 'Tus notas se cifran antes\nde salir de tu dispositivo.',
    },
    refine: {
      title: 'Mejora con IA',
      text: 'Reescribe, acorta o mejora el texto dentro de tus notas.',
    },
    moveIn: { title: 'Trae tus notas', text: 'Importa desde Bear, Notion, Obsidian y más.' },
    eyebrow: 'Experiencia',
    title1: 'Notas locales primero.',
    title2: 'Cifradas por defecto.',
    sub: 'Notas rápidas sin conexión que se sincronizan cifradas\ny están listas como contexto privado para tu IA.',
  },

  onePromptAway: {
    sidebar: {
      search: 'Buscar',
      home: 'Inicio',
      today: 'Hoy',
      links: 'Enlaces',
      tidy: 'Poner orden',
      folders: 'Carpetas',
      work: 'Trabajo',
      projects: 'Proyectos',
      meetings: 'Reuniones',
      personal: 'Personal',
      ideas: 'Ideas',
      reading: 'Lectura',
      design: 'Diseño',
      dev: 'Desarrollo',
    },
    noteTitle: 'Oportunidad de mercado',
    breadcrumb: { folder: 'Estudio de mercado', note: 'Panorama competitivo' },
    edited: { before: 'Editado por Sofía · ahora', claude: 'Editado por Claude · ahora' },
    note: [
      {
        kind: 'p' as const,
        group: 'intro' as const,
        pass: 0 as const,
        text:
          'El mercado está lleno de herramientas que graban, transcriben y resumen reuniones.\n' +
          'Pero el reto real empieza después: convertir conversaciones en decisiones,\n' +
          'responsables claros y avance real.',
      },
      {
        kind: 'p' as const,
        group: 'intro' as const,
        pass: 0 as const,
        text: 'La oportunidad está en ir más allá del resumen y ayudar a los equipos a pasar a la acción.',
      },
      { kind: 'h2' as const, group: 's1' as const, pass: 1 as const, text: 'Claves del mercado' },
      {
        kind: 'h3' as const,
        group: 's1' as const,
        pass: 1 as const,
        item: 1,
        text: 'Los resúmenes ya son un estándar',
      },
      {
        kind: 'desc' as const,
        group: 's1' as const,
        pass: 1 as const,
        item: 1,
        text:
          'La mayoría compite en precisión de transcripción, resúmenes con IA e historial buscable.\n' +
          'Son funciones útiles, pero cada vez menos diferenciales.',
      },
      {
        kind: 'h3' as const,
        group: 's1' as const,
        pass: 1 as const,
        item: 2,
        text: 'El seguimiento sigue siendo el gran problema',
      },
      {
        kind: 'desc' as const,
        group: 's1' as const,
        pass: 1 as const,
        item: 2,
        text:
          'Los equipos salen de reuniones con responsabilidades difusas, tareas dispersas\n' +
          'y decisiones difíciles de seguir.',
      },
      {
        kind: 'h3' as const,
        group: 's1' as const,
        pass: 1 as const,
        item: 3,
        text: 'La confianza define la adopción',
      },
      {
        kind: 'desc' as const,
        group: 's1' as const,
        pass: 1 as const,
        item: 3,
        text: 'El consentimiento de grabación, la privacidad y el control sobre lo compartido son decisivos, sobre todo en equipos grandes.',
      },
      {
        kind: 'h2' as const,
        group: 's2' as const,
        pass: 2 as const,
        text: 'Experimentos recomendados',
      },
      {
        kind: 'h3' as const,
        group: 's2' as const,
        pass: 2 as const,
        item: 1,
        text: 'Resúmenes orientados a decisiones',
      },
      {
        kind: 'desc' as const,
        group: 's2' as const,
        pass: 2 as const,
        item: 1,
        text: 'Probar resúmenes organizados por decisiones y próximos pasos, en lugar de notas cronológicas.',
      },
      {
        kind: 'h3' as const,
        group: 's2' as const,
        pass: 2 as const,
        item: 2,
        text: 'Integraciones de flujo de trabajo',
      },
      {
        kind: 'desc' as const,
        group: 's2' as const,
        pass: 2 as const,
        item: 2,
        text: 'Probar resúmenes organizados por decisiones y próximos pasos, en lugar de notas cronológicas.',
      },
    ],
    draft: [
      { kind: 'h2' as const, text: 'Claves del mercado' },
      { kind: 'h3' as const, text: 'La transcripción es lo mínimo' },
      {
        kind: 'desc' as const,
        text: 'Todos los competidores graban y transcriben reuniones; la precisión por sí sola ya no diferencia.',
      },
      { kind: 'h3' as const, text: 'Los usuarios piden próximos pasos' },
      {
        kind: 'desc' as const,
        text: 'En las entrevistas pidieron acciones claras con mucha más frecuencia que mejores resúmenes.',
      },
    ],
    chatTitle: 'Estudio de mercado',
    share: 'Compartir',
    placeholder: 'Pregunta a la app',
    exchanges: [
      {
        prompt: 'Reescribe Claves del mercado usando mi estudio de herramientas de IA.',
        reply: '¡Listo! Reescribí Claves del mercado en Oportunidad de mercado.',
      },
      {
        prompt: 'Ahora añade experimentos de lanzamiento para probar.',
        reply: 'Añadí dos experimentos: resúmenes por decisiones e integraciones de flujo.',
      },
    ],
  },

  refineCard: {
    title: 'Viaje a Japón — Abril 2027',
    subtitle: 'Tokio · Hakone · Kioto · Osaka  ·  2–14 abr, 12 días',
    diff: [
      { kind: 'same' as const, text: 'Es temporada de cerezos, así que ' },
      { kind: 'del' as const, text: 'todo se llena' },
      { kind: 'ins' as const, text: 'hoteles y trenes se llenan' },
      { kind: 'same' as const, text: ' ' },
      { kind: 'del' as const, text: 'pronto' },
      { kind: 'ins' as const, text: 'meses antes' },
      { kind: 'same' as const, text: '.' },
    ],
    line2: 'Los vuelos y las primeras noches en Tokio hay que cerrarlos antes de diciembre.',
    before: 'Antes de salir',
    tasks: [
      { text: 'Reservar vuelos a Tokio Haneda', done: true },
      { text: 'Renovar pasaportes', done: true },
      { text: 'Sacar el JR Pass de 14 días', done: false, soft: true },
      { text: 'Entradas para teamLab Planets el 4 de abril', done: false, soft: true },
      { text: 'Pedir eSIM para todos', done: false },
    ],
    menu: {
      prompt: 'Pide a la IA editar este texto…',
      items: ['Reescribir', 'Acortar', 'Reformatear', 'Corregir errores'],
      more: ['Nueva nota desde aquí', 'Eliminar'],
    },
    panel: {
      accept: 'Aceptar',
      discard: 'Descartar',
      tryAgain: 'Otra vez',
      esc: 'Esc',
    },
  },

  tidyCard: {
    place: 'Poner orden',
    title: 'Poner orden',
    history: 'Historial',
    scan: 'Escanear',
    acceptAll: 'Aceptar todo',
    accept: 'Aceptar',
    compare: 'Comparar',
    merge: 'Fusionar',
    status: {
      s6: '6 sugerencias',
      s5: '5 sugerencias',
      s3: '3 sugerencias',
      s2: '2 sugerencias',
      scanning: 'Escaneando…',
    },
    sections: {
      folders: 'Carpetas',
      titles: 'Títulos',
      duplicates: 'Duplicados',
    },
    folders: [
      {
        note: 'Llamar al servicio técnico por la lavadora, ticket 48213',
        from: 'Sin carpeta',
        fromIcon: 'inbox' as const,
        to: 'Personal',
      },
      {
        note: 'Idea de bienvenida: mostrar el selector de vista tras la primera nota',
        from: 'Sin carpeta',
        fromIcon: 'inbox' as const,
        to: 'Ideas',
      },
      {
        note: 'Clave Wi-Fi del coworking: preguntar en recepción en la segunda planta',
        from: 'Personal',
        fromIcon: 'folder' as const,
        to: 'Trabajo',
      },
    ],
    titles: [
      {
        before: 'Llamar al servicio técnico por la lavadora, ticket 48213',
        after: 'Llamar al servicio técnico',
      },
      {
        before: 'Clave Wi-Fi del coworking: preguntar en recepción en la segunda planta',
        after: 'Clave Wi-Fi del coworking',
      },
    ],
    duplicate: {
      hint: 'El contenido único de la segunda nota se añadirá a la primera',
      a: { title: 'Plan de lanzamiento Fixnote 2.0', meta: 'Proyectos · 12 nov · se queda' },
      b: { title: 'Lanzamiento 2.0 — tareas', meta: 'Sin carpeta · 3 nov · a la papelera' },
    },
    menu: {
      search: 'Buscar carpeta',
      current: 'Actual',
      newFolder: 'Nueva carpeta…',
      items: [
        { label: 'Sin carpeta', icon: 'inbox' as const, hint: true },
        { label: 'Trabajo' },
        { label: 'Proyectos', indent: true },
        { label: 'Reuniones', indent: true },
        { label: 'Personal', ai: true },
        { label: 'Ideas' },
        { label: 'Lectura' },
        { label: 'Enlaces' },
      ],
    },
  },

  heroApp: {
    people: { alex: 'Álex', sofia: 'Sofía', ben: 'Ben' },
    sidebar: {
      search: 'Buscar',
      home: 'Inicio',
      today: 'Hoy',
      links: 'Enlaces',
      tidy: 'Poner orden',
      folders: 'Carpetas',
      work: 'Trabajo',
      projects: 'Proyectos',
      meetings: 'Reuniones',
      personal: 'Personal',
      ideas: 'Ideas',
      travel: 'Viajes',
      trip: 'Islandia 2027',
      weekend: 'Fin de semana en Lisboa',
    },
    shared: 'Nota compartida',
    edited: [
      'Editado por Álex · hace 2 min',
      'Editado por Sofía · ahora',
      'Editado por Sofía y Ben · ahora',
      'Editado por Sofía, Ben y Álex · ahora',
    ],
    title: 'Viaje a Islandia — septiembre de 2027',
    subtitle: 'Reikiavik · Costa sur · 6–12 sept. · 7 días',
    lead: 'Una semana juntos en Islandia. ',
    intro: 'La ruta es flexible y dejamos margen por el tiempo.',
    introTo: 'La ruta es flexible y elegimos alojamientos con cancelación gratuita.',
    before: 'Antes de salir',
    tasks: [
      'Reservar vuelos a Keflavík',
      'Revisar la caducidad de los pasaportes',
      'Comparar coches de alquiler',
      'Reservar la primera noche en Reikiavik',
      'Descargar mapas sin conexión',
    ],
    route: 'Ruta',
    stops: [
      {
        place: 'Reikiavik',
        text: 'llegada y una primera tarde tranquila.',
        find: '',
        to: '',
        append: '',
      },
      {
        place: 'Círculo Dorado',
        text: 'un día completo.',
        find: 'un día completo',
        to: 'un día tranquilo con tiempo para paradas',
        append: '',
      },
      {
        place: 'Vík',
        text: '3 noches como base en la costa sur.',
        find: '3 noches',
        to: '2 noches',
        append: ' Dejar tiempo para la costa y la segunda tarde libre.',
      },
      {
        place: 'Reikiavik',
        text: 'última noche antes del vuelo.',
        find: 'vuelo.',
        to: 'vuelo, cerca de la parada del autobús al aeropuerto. La última tarde, libre.',
        append: '',
      },
    ],
    footer: {
      before: 'El presupuesto y las reservas están en ',
      link: 'Presupuesto del viaje',
      after: '.',
    },
    weather: {
      heading: 'Plan B por el tiempo',
      text: 'Dejamos un día libre para cambiar la ruta si hace mal tiempo. Guardamos un plan bajo techo para una tarde de lluvia en Reikiavik.',
      find: 'un plan bajo techo',
      to: 'un museo o un café',
    },
    packing: {
      heading: 'Equipaje compartido',
      text: 'Llevar capas impermeables y un cable de carga de repuesto. Podemos compartir un trípode y tener la lista del equipaje en esta nota.',
    },
    booking: {
      heading: 'Datos de las reservas',
      text: 'Guardar aquí los números de confirmación y las instrucciones de recogida para que todos los encuentren.',
    },
    checklist: {
      title: 'Lista para conducir',
      source: 'Fuente:',
      insert: ' y guardar el número de reserva',
    },
    assistant: {
      title: 'Asistente',
      placeholder: 'Pregunta o pide algo…',
      q1: 'Busca mis notas sobre alojamientos cerca de Vík y conducir en Islandia.',
      q2: 'Convierte la nota de conducir en una lista corta y añádela debajo de la ruta.',
      searching: 'Buscando en tus notas…',
      found: '3 notas encontradas',
      p1: 'He encontrado tres notas para este viaje: alojamientos cerca de Vík, una lista para conducir y vuestro presupuesto compartido.',
      p2: 'La nota de alojamientos incluye opciones con cancelación flexible. La lista para conducir cubre la recogida del coche, los mapas sin conexión y qué revisar antes de cada día al volante.',
      preparing: 'Preparando la lista…',
      ready: 'Lista preparada',
      intro: 'Aquí tienes una lista corta basada en Conducir por Islandia:',
      items: [
        'Confirmar la recogida del coche de alquiler.',
        'Descargar mapas sin conexión.',
        'Revisar carreteras y tiempo antes de cada día al volante.',
      ],
      add: 'Añadir a la nota',
      added: 'Añadido',
      sources: [
        { title: 'Alojamientos en la costa sur', meta: 'Viajes · jun 2026' },
        { title: 'Conducir por Islandia', meta: 'Viajes · ago 2026' },
        { title: 'Presupuesto del viaje', meta: 'Viajes · sept 2026' },
      ],
    },
  },

  landing: {
    faq: {
      eyebrow: 'FAQ',
      title1: 'Todo lo que',
      title2: 'necesitas saber',
      title3: 'antes\nde empezar.',
      contact: 'Contáctanos',
      items: [
        {
          q: '¿Fixnote es realmente gratis?',
          a: 'Sí. Todo lo que funciona en tu dispositivo es gratis, sin límite de tiempo y sin cuenta — incluidas tus notas, la búsqueda, el dictado sin conexión y el servidor MCP local para Claude Desktop, Cursor y Codex. Pro añade sincronización cifrada, colaboración, Fixnote AI y MCP remoto para ChatGPT y claude.ai.',
        },
        {
          q: '¿Necesito Pro para conectar mis notas por MCP?',
          a: 'El servidor MCP local (Claude Desktop, Cursor, Codex y otros clientes de escritorio) es gratis y funciona en tu ordenador sin cuenta. El MCP remoto (ChatGPT, claude.ai y apps de IA en la web a través de mcp.fixnote.space) forma parte de Pro.',
        },
        {
          q: '¿Puedo usar Fixnote sin internet?',
          a: 'Sí. Escribe, busca y organiza tus notas en tu dispositivo sin conexión. La sincronización y las funciones en la nube necesitan internet.',
        },
        {
          q: '¿Quién puede leer mis notas?',
          a: 'Tus notas se cifran en tu dispositivo y los servidores de Fixnote no pueden leerlas. Si usas IA en la nube, la información necesaria para tu consulta se envía al proveedor elegido.',
        },
        {
          q: '¿Puedo importar mis notas?',
          a: 'Sí. Importa desde Bear, Notion, Obsidian o una carpeta Markdown. En macOS también puedes importar Apple Notes. Puedes exportar tus notas a Markdown en cualquier momento.',
        },
        {
          q: '¿Qué pasa si cancelo Pro?',
          a: 'Tus notas permanecen en tus dispositivos. Pro sigue activo hasta el final del periodo pagado y luego vuelves a Free. Las funciones en la nube se pausan hasta que renueves.',
        },
        {
          q: '¿Qué pasa si los servidores de Fixnote se caen o elimino mi cuenta?',
          a: 'Tus notas siguen en tu dispositivo en una base de datos SQLite local junto con tus adjuntos. La app de escritorio, la búsqueda, la IA local (ONNX u Ollama), el servidor MCP local (fixnote-mcp) y la exportación a Markdown siguen funcionando sin cuenta y sin nuestros servidores. Solo dejan de funcionar la sincronización y las funciones en la nube.',
        },
        {
          q: '¿Qué dispositivos admite Fixnote?',
          a: 'Fixnote está disponible para Windows, macOS y en el navegador. También puedes usar la versión web en tu teléfono.',
        },
      ],
    },
    closing: {
      title: 'Convierte ideas dispersas\nen algo útil.',
    },
    footer: {
      question: '¿Tienes alguna pregunta sobre Fixnote?',
      write: 'Escribe a',
      contact: 'Contáctanos',
    },
    tidy: {
      eyebrow: 'Ordenar',
      title1: 'Guarda ahora.',
      title2: 'Ordena después.',
      lead: 'No hace falta organizar cada nota.\nFixnote te ayuda a ponerlo todo en orden cuando lo necesites.',
      items: [
        {
          title: 'Carpetas más listas',
          text: 'Recibe sugerencias de dónde va cada nota.',
        },
        {
          title: 'Adiós a los duplicados',
          text: 'Encuentra notas parecidas y decide cuál conservar.',
        },
        {
          title: 'Mejores títulos',
          text: 'Convierte títulos confusos en algo con sentido.',
        },
      ],
      link: 'Descubre Ordenar',
      alt: 'Ordenar en Fixnote: carpetas, títulos y duplicados sugeridos, cada uno con Aceptar',
    },
    integrations: {
      eyebrow: 'MCP y memoria para IA',
      title: 'Tus notas, a un prompt.',
      lead: 'Conecta Fixnote como memoria privada para ChatGPT, Claude, Cursor y Codex por MCP.\nBusca, crea y actualiza notas desde las herramientas de IA que ya usas.',
      tools: 'Herramientas compatibles',
      mcp: {
        title: 'Funciona con MCP',
        text: 'Conecta herramientas de IA compatibles con tus notas sin copiar nada entre apps.',
        link: 'Cómo funciona MCP',
      },
      control: {
        title: 'Tú tienes el control',
        text: 'Elige qué notas pueden ver las herramientas conectadas y qué pueden hacer.',
        link: 'Cómo funcionan los permisos',
      },
      alt: 'Notas cifradas de Fixnote conectadas a Claude, Cursor y ChatGPT por MCP',
    },
    recall: {
      title1: 'Recuerda la idea.',
      title2: 'No las palabras exactas.',
      lead: 'Busca por significado, en varios idiomas y dentro de imágenes, PDF y documentos.\nSin palabras exactas.',
      meaning: {
        title: 'Búsqueda por significado',
        text: 'Encuentra notas sin recordar las palabras exactas.',
        link: 'Descubre la búsqueda semántica',
      },
      languages: {
        title: 'En varios idiomas',
        text: 'Busca a la vez en notas en español, inglés y ruso.',
        link: 'Descubre la búsqueda multilingüe',
      },
      images: {
        title: 'Texto en imágenes y PDF',
        text: 'Encuentra notas por palabras dentro de capturas, PDF de varias páginas, Word y hojas de cálculo.',
        link: 'Descubre la búsqueda en imágenes',
      },
      keys: {
        title: 'Busca con un atajo',
        text: 'Abre la búsqueda en tus notas con un atajo de teclado.',
        link: 'Descubre los atajos de teclado',
      },
      voice: {
        title: 'Busca en notas de voz',
        text: 'Encuentra ideas que grabaste aunque nunca las escribieras.',
        link: 'Descubre las notas de voz',
      },
      demo: {
        search: 'Buscar',
        esc: 'Esc',
        notes: 'Notas',
        meaning: {
          query: 'opiniones',
          similar: 'Parecidas en significado',
          hits: [
            {
              title: '[Opiniones] sobre el diseño',
              text: 'Notas del equipo. Revisamos las últimas pantallas',
            },
            { title: '12 de noviembre', text: 'Reunimos [opiniones] sobre la nueva portada' },
          ],
          related: [
            {
              title: 'Revisión de diseño',
              text: 'Hablamos de los últimos cambios en la interfaz. El equipo propuso simplificar la navegación.',
            },
            {
              title: 'Mejoras del producto',
              text: 'A los usuarios les confunde el registro. Conviene reducir el número de pasos.',
            },
            {
              title: 'Notas de la reunión',
              text: 'Revisamos juntos el prototipo. Acordamos mejorar la legibilidad y ajustar el diseño.',
            },
          ],
        },
        voice: [
          {
            phrase: 'fechas del lanzamiento',
            notes: [
              'Llamada sobre el lanzamiento',
              'Ideas para el lanzamiento',
              'Calendario de marketing',
              'Lista de la versión',
              'Repaso del lanzamiento',
            ],
          },
          {
            phrase: 'opiniones sobre la web',
            notes: [
              'Revisión de la portada',
              'Opiniones sobre la web',
              'Mejoras de navegación',
              'Charla sobre la landing',
              'Reunión del equipo de diseño',
            ],
          },
          {
            phrase: 'prioridades del sprint',
            notes: [
              'Planificación del sprint',
              'Prioridades del próximo sprint',
              'Revisión del backlog',
              'Reunión de ingeniería',
              'Hoja de ruta del producto',
            ],
          },
        ],
        images: {
          query: 'morning',
          hits: [
            { title: 'Ideas de diseño', text: 'Captura adjunta' },
            { title: 'Fotos del finde', text: 'Foto adjunta' },
            { title: 'App de cartera', text: 'Captura adjunta' },
          ],
        },
        // Reversed: a Spanish query finds a note in English.
        languages: {
          query: 'planes de viaje',
          home: 'Inicio',
          travel: 'Viajes',
          list: [
            { title: 'Lista de lectura', text: 'Libros y ensayos para las próximas semanas.' },
            {
              title: 'Ideas para el escritorio',
              text: 'Una lámpara, ordenar los cables y añadir una estantería.',
            },
            { title: 'Pasta recipe', text: 'Tomatoes, basil, and a simple sauce for dinner.' },
            {
              title: 'Opiniones sobre la web',
              text: 'Simplificar la navegación y que la acción principal se vea mejor.',
            },
          ],
          hits: [
            {
              title: 'Fin de semana en Copenhague',
              text: 'Billetes de tren, el hotel y qué visitar el sábado.',
            },
            {
              title: 'Trip to Barcelona',
              text: 'Book the hotel, save the tickets, and plan the itinerary.',
            },
          ],
          before: [
            {
              heading: 'Lo siguiente',
              text: 'Empezar con una novela corta y terminar los ensayos.',
            },
            {
              heading: 'Recomendaciones',
              text: 'Pedir a los amigos un libro que volverían a leer.',
            },
          ],
          after: [
            {
              heading: 'Before we leave',
              text: 'Confirm the hotel booking and save the tickets on the phone.',
            },
            {
              heading: 'During the trip',
              text: 'Visit the Gothic Quarter and leave time for a walk.',
            },
          ],
        },
        keys: {
          query: 'ideas de proyecto',
          key: 'command',
          hits: [
            {
              title: 'Ideas para la web',
              text: 'Una portada más simple, ventajas claras y una demo corta.',
            },
            {
              title: 'Mejoras del registro',
              text: 'Menos pasos para empezar y llegar antes a la primera nota.',
            },
            {
              title: 'Fotografía de fin de semana',
              text: 'Una pequeña serie sobre la luz, las texturas y los objetos de cada día.',
            },
          ],
        },
      },
    },
    privacy: {
      eyebrow: 'Privacidad y control',
      title1: 'Decide dónde viven tus notas,',
      title2: 'qué se comparte y cómo trabaja',
      title3: 'la IA con tu información.',
      toggle: {
        title: 'Solo en este dispositivo',
        text: 'La nube se activa por separado.',
        activeText: 'Tus notas se quedan aquí. Sin sincronización ni uso compartido.',
      },
      provider: {
        title: 'Elige tu proveedor',
        text: 'Fixnote AI, tu propia clave u Ollama',
        activeTitle: 'Ejecuta la IA en local',
        activeText: 'Usa Ollama para mantener la IA en tu dispositivo.',
      },
      local: {
        title: 'Todo en local',
        text: 'Tus notas se quedan en tu dispositivo, sin nube ni cuenta.',
        link: 'Descubre el modo local',
      },
      terms: {
        title: 'IA a tu manera',
        text: 'Usa Fixnote AI, tu propia clave de API o ejecuta la IA en local con Ollama.',
        link: 'Compara las opciones de IA',
      },
      synced: {
        title: 'Privadas, incluso al sincronizar',
        text: 'Tus notas se cifran antes de sincronizarse.\nNi siquiera Fixnote puede leerlas.',
        link: 'Cómo funciona el cifrado',
      },
    },
    voice: {
      title1: 'Tomar notas debería ser\ntan natural como pensar.',
      title2: 'Escríbelo o dilo en voz alta.',
      eyebrow: 'Notas de voz',
      title: 'Dilo. Guárdalo.',
      text: 'Habla y Fixnote convierte tus ideas en notas fáciles de encontrar.',
      link: 'Descubre las notas de voz',
    },
    plans: {
      eyebrow: 'Precios',
      title1: 'Empieza gratis.',
      title2: 'Mejora cuando lo necesites.',
      lead: 'Todo lo que necesitas para tus notas diarias es gratis.\nPro añade sincronización cifrada, colaboración y funciones en la nube.',
      monthly: 'Mensual',
      annually: 'Anual',
      free: {
        name: 'Free',
        price: '0 $',
        note: 'Gratis para siempre',
        noAccount: 'Sin cuenta.',
        items: [
          'Notas ilimitadas',
          'Sin conexión',
          'Búsqueda inteligente',
          'Dictado por voz',
          'Importar y exportar',
        ],
        button: 'Descargar Fixnote',
      },
      pro: {
        name: 'Pro',
        month: '7 $ / mes',
        year: '60 $ / año',
        perYear: '60 $ al año',
        perMonth: '5 $ al mes',
        cancel: 'Cancela cuando quieras',
        items: [
          'Todo lo de Free',
          'Sincronización cifrada',
          'Fixnote AI',
          'Notas y carpetas compartidas',
          'Integraciones',
          '20 GB de almacenamiento cifrado',
        ],
        button: 'Obtener todas las funciones',
      },
    },
  },

  tiles: [
    {
      id: 'ai',
      eyebrow: 'Fixnote AI',
      title: 'Pregunta a tus notas.\nObtén la respuesta.',
      text: 'El asistente busca por significado en tres idiomas y responde con enlaces a tus notas. Al modelo solo le llegan tu pregunta y las notas que necesita.',
      alt: 'El asistente de Fixnote en modo oscuro responde sobre unas vacaciones con enlaces a dos notas',
    },
    {
      id: 'calls',
      eyebrow: 'Llamadas',
      title: 'Resumen de la llamada.\nEn tu ordenador.',
      text: 'El micrófono y el sonido del ordenador se transcriben en el dispositivo durante la llamada. En la nota quedan el resumen, las decisiones y las tareas.',
      alt: 'Una nota de llamada con Resumen, Decisiones, Tareas y la transcripción plegada',
    },
    {
      id: 'daily',
      eyebrow: 'Nota del día',
      title: 'Las tareas de hoy.\nLo que se repite llega solo.',
      text: 'Ctrl+D abre la nota del día. Una tarea con regla de repetición, como «cada domingo», aparece sola el día que toca.',
      alt: 'Una nota del día con tareas, dos de ellas se repiten cada semana y cada mes',
    },
    {
      id: 'search',
      eyebrow: 'Búsqueda',
      title: 'Cualquier idioma.\nCualquier teclado.',
      text: '«sorteo» encuentra «giveaway», «телеграм» encuentra «Telegram». La búsqueda se abre desde cualquier sitio con Ctrl+K o ⌘K.',
      alt: 'La búsqueda de Fixnote con las notas encontradas y la palabra resaltada',
    },
  ],

  features: {
    headline: 'Escribe, dicta, reenvía.\nTodo se convierte en nota.',
    now: 'En pantalla',
    show: 'Ver',
    items: [
      {
        id: 'voice',
        title: 'Voz',
        text: 'El dictado se reconoce en tu ordenador mientras hablas. La grabación no sale de él.',
        alt: 'Una nota de voz nueva grabándose, el texto aparece mientras hablas',
      },
      {
        id: 'telegram',
        title: 'Telegram',
        text: 'Reenvía al bot un texto, un audio o una foto. Solo tu app puede leerlos.',
        alt: 'Ajustes de Fixnote, Integraciones, con la conexión del bot de Telegram',
      },
      {
        id: 'tidy',
        title: 'Poner orden',
        text: 'Propone títulos y carpetas y encuentra duplicados. Nada cambia sin tu permiso.',
        alt: 'Poner orden en Fixnote con propuestas para aceptar o descartar',
      },
      {
        id: 'folders',
        title: 'Carpetas',
        text: 'Carpetas dentro de carpetas, filtros por tipo y periodo, tarjetas o lista.',
        alt: 'La carpeta Viajes con dos notas',
      },
    ],
  },

  reasons: {
    headline: 'Unas cuantas razones más\npara guardar aquí tus notas.',
    label: 'Por qué Fixnote',
    items: [
      {
        id: 'models',
        title: 'Fixnote AI, tu propia clave\no Ollama.',
        alt: 'Ajustes de AI: Fixnote AI, tu propia clave u Ollama en tu ordenador',
      },
      {
        id: 'import',
        title: 'Múdate desde Notion,\nBear y Obsidian.',
        alt: 'Ajustes de Fixnote, Datos, con importación y exportación',
      },
      {
        id: 'offline',
        title: 'Funciona sin internet\ny sin cuenta.',
        alt: 'Ajustes de Fixnote, Avanzado, con los modelos que funcionan en el dispositivo',
      },
      {
        id: 'dark',
        title: 'Claro y oscuro.\nComo tu sistema.',
        alt: 'La pantalla principal de Fixnote en modo oscuro',
      },
      {
        id: 'languages',
        title: 'Español, inglés\ny ruso.',
        alt: 'Ajustes generales de Fixnote: idioma y tema',
      },
    ],
    privacy: {
      title: 'Todo cifrado con\nuna clave que solo\ntienes tú.',
      link: 'Cómo protegemos tus notas',
    },
    prev: 'Anterior',
    next: 'Siguiente',
  },

  tools: {
    headline: 'Todo lo que necesitan tus notas.\nEn una sola app.',
    compare: 'Comparar con otras apps',
    label: 'Herramientas de Fixnote',
    items: [
      {
        id: 'checklists',
        title: 'Listas de tareas',
        text: 'Tareas dentro del texto. La tarjeta muestra cuántas están hechas.',
        caption: 'Contador en la tarjeta',
      },
      {
        id: 'tables',
        title: 'Tablas',
        text: 'Un presupuesto, la compra, un horario: filas y columnas en una nota.',
        caption: 'Tablas Markdown',
      },
      {
        id: 'daily',
        title: 'Nota del día',
        text: 'Las tareas y las notas de hoy en un solo sitio.',
        caption: 'Ctrl+D',
      },
      {
        id: 'calls',
        title: 'Resumen de llamada',
        text: 'Resumen, decisiones, tareas y la transcripción plegada.',
        caption: 'Windows y macOS 14.2+',
      },
      {
        id: 'folders',
        title: 'Carpetas',
        text: 'Carpetas anidadas, filtros y orden.',
        caption: 'Tarjetas o lista',
      },
      {
        id: 'search',
        title: 'Búsqueda',
        text: 'Por palabras, por significado y por el texto de las imágenes.',
        caption: 'Ctrl+K',
      },
      {
        id: 'dark',
        title: 'Modo oscuro',
        text: 'Sigue a tu sistema o se cambia a mano.',
        caption: 'Como tu sistema',
      },
    ],
  },

  blogTeaser: {
    headline: 'Del blog.',
    all: 'Todos los artículos',
    label: 'Artículos',
    minutes: 'min de lectura',
  },

  compare: {
    headline: '¿Qué app de notas\nte conviene?',
    lead: 'Fixnote junto a Notion, Obsidian, Evernote, Apple Notas y Joplin: qué hace cada una y cuánto cuesta.',
    more: 'Las mejores apps de notas con IA en 2026',
    included: 'Incluido',
    limited: 'Limitado',
    missing: 'No incluido',
    swipe: 'Desliza para ver todas las apps',
    free: 'Gratis',
    perMonth: 'desde {price} al mes',
    rows: {
      free: { label: 'Gratis y sin límite de notas', note: 'Sin límite de tiempo' },
      noAccount: { label: 'Funciona sin cuenta', note: '' },
      windows: { label: 'App para Windows', note: '' },
      web: { label: 'Funciona en el navegador', note: '' },
      e2ee: {
        label: 'Sincronización cifrada de extremo a extremo',
        note: 'El servidor solo guarda el cifrado',
      },
      assistant: {
        label: 'Asistente que responde con tus notas',
        note: 'Pregunta con tus palabras',
      },
      ownModel: { label: 'Tu propia clave de IA o un modelo local', note: 'Sin plugins' },
      dictation: { label: 'Dictado en el dispositivo', note: 'Tu voz no sale a internet' },
      calls: { label: 'Resúmenes de llamadas', note: 'Decisiones y tareas al colgar' },
      telegram: { label: 'Notas desde Telegram', note: '' },
      mcp: { label: 'Notas en Claude y Cursor por MCP', note: '' },
    },
    footnote:
      'Según el sitio y la ayuda de cada servicio en octubre de 2026. Una marca verde significa que la app lo tiene al menos en un plan (Notion AI y AI Meeting Notes vienen con Notion Business). Precio del plan de pago más barato, con pago mensual. Los nombres y los iconos pertenecen a sus dueños.',
    detailed: 'Comparativas detalladas',
    vsLink: 'Fixnote vs {name}',
  },

  pricing: {
    headline: 'Prueba Pro.',
    lead: '7 días gratis, sin tarjeta. Después, 7 $ al mes o 60 $ al año.',
    name: 'Fixnote Pro',
    kind: 'Suscripción',
    price: '7 $',
    year: '60 $ al año',
    period: 'al mes. Cancela cuando quieras.',
    button: 'Probar',
    free: '¿Solo necesitas tu dispositivo? Free es gratis y no caduca.',
    freeLink: 'Descargar',
    includedTitle: 'Qué incluye Pro.',
    included: [
      {
        id: 'sync',
        title: 'Sincronización',
        text: 'Tus notas en todos tus dispositivos, cifradas.',
      },
      {
        id: 'ai',
        title: 'Fixnote AI',
        text: 'El asistente sin clave propia, con un límite mensual.',
      },
      {
        id: 'shared',
        title: 'Notas compartidas',
        text: 'Notas y carpetas con otras personas, por correo.',
      },
      {
        id: 'links',
        title: 'Enlaces',
        text: 'Un enlace a una nota que nuestro servidor no puede leer.',
      },
      {
        id: 'telegram',
        title: 'Bot de Telegram',
        text: 'Lo que reenvías al bot se convierte en nota.',
      },
      {
        id: 'files',
        title: '20 GB de archivos',
        text: 'Imágenes y archivos en el servidor, también cifrados.',
      },
    ],
  },

  steps: {
    headline: 'Listo en un minuto.',
    items: [
      {
        title: 'Descarga',
        text: 'El instalador para Windows o macOS. O abre la versión web en el navegador.',
      },
      {
        title: 'Escribe',
        text: 'La primera nota no necesita registro. Inicia sesión para usar Web Clipper o Pro.',
      },
      {
        title: 'Encuentra',
        text: 'Ctrl+K encuentra una nota por cualquier palabra, y el asistente responde preguntas sobre lo que escribiste.',
      },
    ],
    all: 'Todos los instaladores',
  },

  download: {
    windows: { name: 'Windows', detail: 'Windows 10 y 11, 64 bits', button: 'Descargar .exe' },
    macArm: {
      name: 'macOS · Apple Silicon',
      detail: 'Mac con M1 o posterior',
      button: 'Descargar .dmg',
    },
    macIntel: {
      name: 'macOS · Intel',
      detail: 'Mac con procesador Intel',
      button: 'Descargar .dmg',
    },
    web: { name: 'Versión web', detail: 'Chrome, Edge, Safari, Firefox', button: 'Abrir' },
    macNoteTitle: 'Primer inicio en Mac',
    macNote:
      'Mientras la app no esté notarizada por Apple, macOS puede decir que está dañada. Arrastra Fixnote a Aplicaciones y ejecuta esto una vez en Terminal:',
    windowsNoteTitle: 'Primer inicio en Windows',
    windowsNote:
      'Windows puede mostrar un aviso de SmartScreen: pulsa «Más información» y luego «Ejecutar de todas formas». El instalador firmado llegará más adelante.',
  },

  faqPage: {
    eyebrow: 'FAQ',
    headline: 'Lo que preguntan antes de instalar.',
    lead: 'Respuestas cortas a lo más habitual y la página donde cada una se explica entera.',
  },

  faq: {
    headline: '¿Preguntas? Respuestas.',
    more: '¿Te queda alguna duda? Escríbenos a',
    items: [
      {
        q: '¿Necesito una cuenta?',
        a: 'No. Fixnote funciona en tu dispositivo sin registrarte y sin internet. Inicia sesión para usar Web Clipper gratis. Pro incluye sincronización entre dispositivos, Fixnote AI, notas compartidas y enlaces.',
      },
      {
        q: '¿Quién puede leer mis notas?',
        a: 'Solo tú. Las notas se cifran en tu dispositivo con una clave que guardas tú: en el llavero del sistema y en tu frase de recuperación de 12 palabras. El servidor solo guarda texto cifrado.',
      },
      {
        q: '¿Qué ve el asistente?',
        a: 'Solo tu pregunta, los nombres de tus carpetas y las notas que el asistente encontró o abrió para responder, nunca toda tu biblioteca. En la app de escritorio puedes usar Ollama, y entonces nada sale a internet.',
      },
      {
        q: '¿Cuánto cuesta Fixnote?',
        a: 'Todo lo que funciona en tu dispositivo es gratis y sin límite de tiempo. Pro cuesta 7 $ al mes o 60 $ al año, y puedes probarlo 7 días sin tarjeta.',
      },
      {
        q: '¿Qué pasa con mis notas cuando termina Pro?',
        a: 'Se quedan en tus dispositivos. La sincronización solo descarga cambios, y lo demás que pasa por el servidor se desactiva hasta que renueves.',
      },
      {
        q: '¿Qué pasa si los servidores de Fixnote se caen o elimino mi cuenta?',
        a: 'Tus notas siguen en tu dispositivo en una base de datos SQLite local junto con tus adjuntos. La app de escritorio, la búsqueda, la IA local (ONNX u Ollama), el servidor MCP local (fixnote-mcp) y la exportación a Markdown siguen funcionando sin cuenta y sin nuestros servidores. Solo dejan de funcionar la sincronización y las funciones en la nube.',
      },
      {
        q: '¿Y si pierdo mi frase de 12 palabras?',
        a: 'En los dispositivos donde ya iniciaste sesión conservas tus notas, y desde ahí puedes añadir un dispositivo nuevo sin la frase. Si pierdes la frase y todos los dispositivos, nadie puede recuperar las notas, tampoco nosotros.',
      },
      {
        q: '¿Puedo traer mis notas de Notion, Bear u Obsidian?',
        a: 'Sí. La importación entiende una carpeta de Markdown (también Obsidian), una copia de Bear y una exportación de Notion, y conserva carpetas, fechas e imágenes. En Mac también puedes traer Apple Notes. Puedes exportarlo todo a Markdown cuando quieras.',
      },
      {
        q: '¿En qué idiomas funciona Fixnote?',
        a: 'La app está en español, inglés y ruso. La búsqueda y el asistente entienden notas que mezclan estos idiomas, incluida la transliteración y la jerga.',
      },
    ],
  },

  media: {
    play: 'Reproducir vídeo',
    pause: 'Pausar vídeo',
  },

  cta: {
    title: 'Prueba Fixnote',
    text: 'Gratis y sin cuenta: Windows, macOS y navegador.',
    download: 'Descargar',
    open: 'Abrir en el navegador',
  },

  notes: [
    'La búsqueda funciona en tu dispositivo. Con Fixnote AI, la pregunta y los fragmentos encontrados pasan por nuestro servidor hasta el proveedor del modelo y no se guardan. Con tu propia clave, las peticiones van directamente al servicio que elegiste; con Ollama se quedan en tu ordenador.',
    'Free funciona sin cuenta y sin límite de tiempo, incluido el servidor MCP local en tu ordenador. La cuenta hace falta para Pro: sincronización cifrada, Fixnote AI, notas compartidas, enlaces, MCP remoto (ChatGPT, claude.ai), el bot de Telegram y archivos en el servidor.',
    'El resumen de llamadas está en la app para Windows y para macOS 14.2 o posterior. El audio no se guarda.',
    'La prueba de Pro se activa en la app después de iniciar sesión. Sin tarjeta; al terminar la semana, la cuenta vuelve a Free si no te suscribes.',
  ],

  consent: {
    title: 'Cookies y analítica',
    stats: 'Solo estadísticas',
    text: '¿Permites que PostHog EU mida visitas, tiempo y clics? Con las estadísticas activas, un código de un solo uso en el enlace vincula la visita con la sesión de la app solo si también das permiso allí. «Permitir todo» añade cookies de Google Analytics y del píxel de X.',
    more: 'Cómo funciona',
    accept: 'Permitir todo',
    decline: 'No, gracias',
    settings: 'Cookies',
  },

  footer: {
    notes: 'Notas',
    breadcrumbs: 'Ruta',
    directory: 'Mapa del sitio',
    explore: 'Explorar',
    product: 'Fixnote',
    download: 'Descargar',
    allPosts: 'Todos los artículos',
    support: 'Ayuda',
    webApp: 'Versión web',
    rss: 'RSS',
    privacy: 'Privacidad',
    terms: 'Términos',
    email: 'Escríbenos',
    help: '¿Una pregunta sobre Fixnote? Escribe a ',
    rights: 'Todos los derechos reservados.',
    compare: 'Comparativas',
    guide: 'Las mejores apps de notas',
  },

  featuresIndex: {
    eyebrow: 'Funciones',
    headline: 'Todo lo que hace Fixnote',
    lead: 'Cada función tiene su página: cómo funciona, qué llega al servidor y cuándo te conviene más otra app.',
    groups: {
      ai: 'Asistente e IA',
      capture: 'Capturar e importar',
      find: 'Búsqueda',
      organize: 'Orden',
      together: 'Sincronización y compartir',
      privacy: 'Privacidad',
    },
    plan: { free: 'Free', pro: 'Pro', both: 'Free y Pro' },
  },

  featurePage: {
    problem: 'El problema',
    privacy: 'Sobre la privacidad',
    privacyLink: 'Política de privacidad',
    faq: 'Preguntas',
    related: 'Más funciones',
    all: 'Todas las funciones',
    plan: 'Plan',
  },

  vsPage: {
    eyebrow: 'Comparativa',
    differ: 'En qué se diferencian',
    feature: 'Función',
    choose: 'Cómo elegir',
    why: 'Por qué Fixnote',
    still: 'Cuándo conviene {name}',
    verdict: 'Conclusión',
    faq: 'Preguntas',
    more: 'Más comparativas',
    matrix: 'Todas las apps en la página de inicio',
  },

  securityPage: {
    eyebrow: 'Seguridad',
    headline: ['Tus notas', '\n', 'solo las lees', { text: 'tú', tone: 'green' }],
    lead: 'Fixnote está hecho para que no tengas que confiar en nosotros: el cifrado ocurre en tu dispositivo y el servidor solo guarda lo que no puede leer.',
    sections: [
      {
        title: 'Cifrado en tu dispositivo',
        text: 'Al crear la cuenta, Fixnote genera una clave aleatoria y te la muestra como 12 palabras. Cada nota se cifra en el dispositivo (XChaCha20-Poly1305) con una clave nueva, envuelta con la clave de tu cuenta. El cifrado está ligado a su nota, así que el servidor no puede cambiar una nota por otra.',
      },
      {
        title: 'Qué guarda el servidor',
        text: 'Notas, carpetas y adjuntos cifrados, lo que la sincronización necesita (números de versión, fechas de creación y edición, qué nota es la del día) y tu correo para los códigos de acceso. El texto de las notas, los nombres de carpetas y las imágenes nunca están legibles en el servidor.',
      },
      {
        title: 'Qué ve el asistente',
        text: 'La búsqueda en tus notas ocurre en tu dispositivo. Al modelo de lenguaje solo le llegan tu pregunta y los fragmentos no protegidos que el asistente encontró o abrió. Elige Fixnote AI (pasa al proveedor del modelo sin guardar notas), tu propia clave API (va directo a OpenAI, OpenRouter, Groq o DeepSeek) o ejecuta todo en local con el LLM ONNX integrado u Ollama — en ese modo nada sale de tu ordenador.',
      },
      {
        title: 'MCP para agentes de IA (local y remoto)',
        text: 'El servidor MCP local (Free, para Claude Desktop, Claude Code, Cursor y Codex) funciona en tu ordenador contra tu base de datos local y nunca toca nuestros servidores. El MCP remoto (Pro, mcp.fixnote.space para ChatGPT y claude.ai) no tiene claves ni guarda contenido: reenvía peticiones en memoria a tu app de escritorio o web abierta con Fixnote, donde el descifrado y el alcance de carpetas ocurren en local. El texto permitido que lea un cliente de IA externo lo procesa el modelo de ese cliente según sus propias condiciones.',
      },
      {
        title: 'Fragmentos protegidos',
        text: 'Las líneas sensibles dentro de una nota — como claves API, contraseñas o identificadores de clientes — pueden marcarse como Fragmentos protegidos. Se cifran por separado y se sustituyen por un marcador antes de indexar la búsqueda, usar la IA integrada, MCP local o remoto, exportar o compartir enlaces.',
      },
      {
        title: 'Voz y Telegram',
        text: 'La voz la reconoce un modelo Whisper en tu propio dispositivo. El bot de Telegram nunca guarda mensajes legibles: los sella al instante con tu clave pública y solo tu app puede abrirlos.',
      },
      {
        title: 'Un dispositivo nuevo sin escribir la frase',
        text: 'Puedes añadir un dispositivo nuevo desde uno en el que ya iniciaste sesión: ambas pantallas muestran el mismo código de seis cifras y la clave va, cifrada, solo al dispositivo nuevo.',
      },
      {
        title: 'Enlaces a notas',
        text: 'Cuando compartes una nota, la copia se cifra con una clave que vive solo en la parte del enlace tras «#». Los navegadores nunca envían esa parte a un servidor, así que el servidor guarda una copia que no puede leer. Puedes desactivar el enlace cuando quieras.',
      },
      {
        title: 'Totalmente local',
        text: 'Fixnote funciona sin cuenta y sin internet. La app de escritorio tiene el modo Solo en este dispositivo: desactiva la sincronización, Telegram y los enlaces, y el asistente funciona solo con Ollama.',
      },
      {
        title: 'Si nuestros servidores se caen o decides irte',
        text: 'El acceso a tus notas nunca depende de nuestros servidores ni de tener una cuenta activa. En escritorio, tus notas y adjuntos viven en tu base SQLite local y su carpeta de archivos, y tus claves de cifrado permanecen contigo. Si nuestros servidores no están disponibles o eliminas tu cuenta, puedes seguir abriendo, buscando y editando tus notas en local, conectar cualquier cliente MCP mediante el servidor MCP local (fixnote-mcp), usar IA local (ONNX u Ollama) o tu propia clave API sin quedar atado a un proveedor, y exportar todo a archivos Markdown en cualquier momento.',
      },
    ],
    stored: 'Así guarda el servidor una nota',
  },

  downloadPage: {
    eyebrow: 'Descargar',
    headline: ['Fixnote para', { text: 'tus', tone: 'brand' }, 'dispositivos'],
    lead: 'Elige el instalador para tu sistema o abre la versión web. Al iniciar sesión, las notas se sincronizan entre todos tus dispositivos.',
    windows: 'Qué hace Fixnote en Windows',
    pickTitle: 'Qué instalador elegir',
    pick: 'En un Mac con chip de Apple, descarga la versión para Apple silicon; la de Intel es para Macs más antiguos y en un chip de Apple solo funciona con Rosetta, más lenta. En Windows, un único .exe sirve para 10 y 11. Si solo quieres leer tus notas en el ordenador de otra persona, abre la versión web e inicia sesión: no hay nada que instalar.',
    afterTitle: 'Qué tienes cuando ya está instalado',
    after: [
      'Una app para escribir y encontrar notas, no otra pestaña del navegador. Un atajo la abre sobre cualquier ventana, la búsqueda sigue funcionando sin internet y tus notas viven en una base de datos local en tu ordenador que puedes exportar a Markdown cuando quieras.',
      'La versión gratuita no tiene límite de tiempo y no pide cuenta: instálala y escribe. Pro añade la sincronización entre tus dispositivos, Fixnote AI y las notas compartidas, y la prueba de 7 días empieza sin tarjeta.',
      'La app de escritorio se actualiza sola y la versión web siempre es la última.',
    ],
    bringTitle: 'Trae tus notas contigo',
    bring:
      'La importación lee una carpeta Markdown (también un vault de Obsidian), una copia de Bear y una exportación de Notion, y conserva carpetas, fechas e imágenes; en un Mac también acepta Apple Notes. Todo puede volver a salir en Markdown cuando quieras.',
    bringMore: 'Cómo funciona la importación',
    requirementsTitle: 'Requisitos del sistema',
    requirements: [
      'Windows 10 u 11 (64 bits); WebView2 se instala automáticamente',
      'macOS 11 Big Sur o posterior',
      'Para el dictado: unos 80 MB para el modelo de voz',
      'Para la búsqueda por significado: unos 120 MB para el modelo de lenguaje',
    ],
  },

  blogPage: {
    more: 'Más artículos',
    eyebrow: 'Blog',
    headline: ['Notas', { text: 'sobre notas', tone: 'brand' }],
    lead: 'Cómo apuntar ideas para encontrarlas después, y cómo funciona Fixnote por dentro.',
    read: 'Leer',
    minutes: 'min',
    back: 'Todos los artículos',
    published: 'Publicado',
    updated: 'Actualizado',
    author: 'Autor',
    authorPosts: 'Artículos',
    empty: 'Pronto habrá artículos aquí.',
    otherLanguages: 'Este artículo en otros idiomas',
  },

  privacyPage: {
    eyebrow: 'Privacidad',
    title: 'Política de privacidad',
    updated: 'Actualizada el 26 de diciembre de 2026',
    lead: 'Fixnote cifra tus notas antes de sincronizarlas. No vendemos tus datos ni mostramos anuncios. Aquí explicamos qué envía cada función, quién procesa los datos y cómo eliminarlos.',
    sections: [
      {
        title: 'Sin cuenta',
        text: [
          'Fixnote funciona sin cuenta. En ese caso tus notas, adjuntos y ajustes se quedan solo en tu dispositivo. En el modo Solo en este dispositivo, la app de escritorio no envía nada a nuestro servidor.',
        ],
      },
      {
        title: 'Cuenta',
        text: [
          'Para entrar hace falta un correo, al que enviamos un código. Guardamos la dirección, la clave pública de tu cuenta (para que puedan enviarte invitaciones y mensajes de Telegram) y los datos de sesión que te mantienen conectado.',
        ],
      },
      {
        title: 'Notas y sincronización',
        text: [
          'Las notas, carpetas y adjuntos se cifran en tu dispositivo con una clave que solo tienes tú. El servidor los guarda cifrados, junto con datos de sincronización: números de versión, fechas de creación y edición y si una nota es la nota del día. No podemos leer el contenido.',
        ],
      },
      {
        title: 'Notas y carpetas compartidas',
        text: [
          'Cuando invitas a alguien, guardamos su correo, su rol y la fecha de la invitación. Los miembros ven las direcciones de los demás. El texto de las notas, los nombres de las carpetas y las imágenes y archivos de las notas compartidas se cifran con una clave que solo tienen los miembros. Los cambios en la edición conjunta también pasan cifrados por el servidor.',
        ],
      },
      {
        title: 'Enlaces a notas',
        text: [
          'La copia de una nota enlazada se cifra con una clave que va en la parte del enlace después de «#». Los navegadores no envían esa parte al servidor, así que guardamos una copia que no podemos leer. Puedes desactivar el enlace cuando quieras.',
        ],
      },
      {
        title: 'Asistente',
        text: [
          'La búsqueda en tus notas funciona en tu dispositivo. Cuando preguntas a Fixnote AI, tu pregunta y los fragmentos encontrados pasan por nuestro servidor a un proveedor de modelos de lenguaje para obtener la respuesta. No guardamos ni registramos el contenido de estas solicitudes.',
          'Con tu propia clave, las solicitudes van directamente al servicio que elegiste y siguen sus condiciones. Con Ollama todo se queda en tu ordenador.',
        ],
      },
      {
        title: 'Apps de IA (acceso remoto)',
        text: [
          'Si conectas una app de IA a Fixnote, como ChatGPT o Claude, sus solicitudes llegan a nuestro servidor mcp.fixnote.space y se pasan a tu dispositivo donde Fixnote está abierto. El dispositivo descifra las notas y responde, y la respuesta con las notas necesarias pasa por nuestro servidor hasta esa app. Las solicitudes y respuestas solo pasan por la memoria: no las guardamos ni las registramos. El servidor no tiene las llaves de tus notas. Cuando apruebas la conexión en la app de Fixnote, el servidor guarda la dirección de vuelta a la app de IA como máximo dos minutos, hasta que la recoge la página de conexión de tu navegador.',
          'Solo guardamos lo necesario para que funcione: qué apps conectaste, cuándo preguntaron por última vez, qué accesos revocaste y los identificadores de las carpetas y notas que les dejas ver. Puedes revocar el acceso en Ajustes → Integraciones. Lo que recibe la app de IA queda sujeto a las reglas de su proveedor.',
        ],
      },
      {
        title: 'Voz',
        text: ['La voz se reconoce en tu dispositivo. La grabación no se envía a ninguna parte.'],
      },
      {
        title: 'Telegram',
        text: [
          'Si conectas el bot, los mensajes nos llegan desde Telegram y se sellan al instante con tu clave pública. Los guardamos sellados hasta que tu app los recoge, y guardamos el vínculo entre tu cuenta y el chat. Telegram trata los mensajes según sus propias condiciones.',
        ],
      },
      {
        id: 'web-clipper',
        title: 'Fixnote Web Clipper',
        text: [
          'Al abrir Fixnote Web Clipper, la extensión lee la pestaña activa en tu dispositivo para mostrarte una vista previa. Al guardar una nota, envía el título, la URL y el texto seleccionado. Si no seleccionas nada, puede incluir el texto, la descripción, el formato, los enlaces, el autor, la fecha, el nombre del sitio, la hora de guardado y archivos multimedia. Al elegir Enlace, envía la dirección y el título si está disponible. El atajo de teclado y el menú contextual guardan directamente. La opción específica para imágenes guarda su URL. Las páginas privadas y sus direcciones pueden contener información sensible.',
          'Al guardar una nota con archivos multimedia, la extensión puede solicitar imágenes, audio y vídeo a los sitios que los alojan. Estos sitios ven las solicitudes y tu dirección IP. La extensión omite las cookies y la cabecera Referer en estas solicitudes. Cifra los archivos en tu navegador antes de enviarlos a Fixnote. Si un archivo no está disponible, la nota puede conservar el enlace.',
          'En X (incluido Twitter), Reddit, YouTube e Instagram se carga un script que puede detectar cuándo pulsas el botón de guardar del sitio. Esta opción está desactivada por defecto. Si la activas para un sitio, cada pulsación reconocida envía la dirección de la publicación, el identificador del sitio y el título y el texto disponibles. Tu navegador puede sincronizar estas preferencias. La extensión consulta en fixnote.space las reglas para reconocer los botones. No recopila tu historial de navegación. En X también pueden incluirse el autor, la fecha, el formato, los enlaces y los archivos multimedia de la publicación.',
          'Al conectar la extensión, Fixnote recibe el nombre del navegador y del sistema operativo. Fixnote guarda el identificador de la última sesión que autorizó un navegador. En Free, solo esa sesión recibe los enlaces, las citas y el texto de los artículos pendientes. Pro añade archivos multimedia, guardado automático desde redes sociales y sincronización entre dispositivos. La solicitud dura diez minutos. El navegador guarda un secreto temporal y, tras la autorización, un token de conexión, tu clave pública y el estado del plan. Fixnote vincula a tu cuenta el nombre del navegador y un hash del token. El token permite enviar contenido, pero no leer tus notas. El servidor usa la dirección IP para limitar las solicitudes de conexión.',
          'La extensión cifra cada envío en el navegador con tu clave pública. Supabase conserva el contenido cifrado, el identificador de cuenta, el canal y la hora de recepción hasta que la app lo recoge y lo elimina de la cola. Tras descifrarlo, Fixnote puede pedir al modelo de IA configurado que elija una carpeta. Para ello, el modelo recibe el título, el dominio, hasta 600 caracteres de contexto, los nombres de las carpetas y ejemplos de enlaces que hayas movido. Si el modelo está en la nube, estos datos llegan al proveedor. Consulta los apartados sobre el asistente y otros servicios para conocer los detalles de la IA y las vistas previas.',
          'Puedes desconectar la extensión en sus ajustes o revocar el acceso en Ajustes → Integraciones de Fixnote. Esto impide nuevos envíos. El contenido ya enviado puede llegar después. Elimina las notas importadas en Fixnote y desinstala la extensión para borrar sus datos locales. Más abajo explicamos cómo eliminar tu cuenta.',
          'El uso y la transferencia de información recibida a través de las API de Chrome cumplen la política de datos de usuario de Chrome Web Store, incluidos sus requisitos de uso limitado (Limited Use). Usamos los datos de la extensión para ofrecer las funciones descritas aquí. No los vendemos ni los usamos con fines publicitarios.',
        ],
      },
      {
        title: 'Otros servicios',
        text: [
          'Los datos de la cuenta y las notas cifradas se guardan en Supabase, y los correos con el código los envía Resend. Los pagos de Pro con tarjeta los procesa ListoPays y los pagos en cripto, Suby: recibimos el estado del pago o de la suscripción, nunca los datos de la tarjeta.',
          'La app descarga sus modelos de búsqueda y de voz desde Hugging Face. Las tarjetas de enlaces en el navegador se obtienen a través de nuestro servidor (sin registrar las direcciones) y directamente en la app de escritorio. La app de escritorio busca actualizaciones en fixnote.space y GitHub; la versión de Microsoft Store las recibe desde la Store.',
        ],
      },
      {
        title: 'Analítica opcional de la app',
        id: 'app-analytics',
        text: [
          'La analítica de uso está desactivada por defecto en la web y en la app de escritorio. Puedes activarla o desactivarla cuando quieras en Ajustes → Datos, por separado en cada navegador y app de escritorio. En el modo «Solo en este dispositivo» siempre está desactivada. Tu elección no afecta al acceso a las funciones ni a los regalos.',
          'Con tu permiso, nuestro servidor envía algunos eventos a PostHog EU para ayudarnos a detectar dónde surgen dificultades. Por ejemplo, vemos cuándo alguien empieza a escribir su correo, solicita un código de acceso, graba una llamada o activa un regalo. Los eventos pueden incluir la sección de la app, el paso, el resultado, los intentos repetidos, la duración aproximada, la plataforma, el sistema operativo, la versión de la app y el idioma. En los enlaces de regalo también pueden indicar el origen y la variante del anuncio.',
          'Cuando ocurre un fallo en la app, también puede enviarse un informe técnico del error con el tipo de error, un mensaje técnico saneado, la traza de pila, el área de la app, el sistema operativo, la plataforma y la versión. Antes del envío se eliminan correos, tokens, parámetros y fragmentos de URL, identificadores y rutas locales de usuario. Nunca se incluye el texto de las notas ni las transcripciones de llamadas.',
          'Un identificador aleatorio agrupa los eventos de una sesión, que termina cuando cierras o recargas la app o tras 30 minutos de inactividad. Otro código aleatorio crea un perfil seudónimo en PostHog EU y vincula las sesiones del mismo navegador o app de escritorio. Al iniciar sesión, nuestro servidor genera un código aleatorio común que permite unificar la actividad de la misma cuenta en los dispositivos donde activaste la analítica. Ambos códigos cambian al menos cada 90 días.',
          'Un código de un solo uso permite vincular una visita al sitio con una sesión de la app web o seguir el paso de un regalo de la app web a la de escritorio. En cada caso necesitamos tu permiso tanto en el origen como en el destino.',
          'Al desactivar la analítica, ese navegador o app deja de enviar eventos. Cambiar los códigos o desactivar la analítica no borra los eventos anteriores. PostHog no recibe tu identificador de cuenta de Fixnote, correo, códigos de acceso o de regalo, notas, texto escrito ni búsquedas. No grabamos tu pantalla ni reenviamos tu dirección IP ni la cabecera User-Agent a PostHog.',
        ],
      },
      {
        title: 'Estadísticas del servicio y enlaces de regalo',
        text: [
          'Por separado, nuestro servidor cuenta registros, suscripciones y activaciones de regalos. En los enlaces de regalo con etiquetas de anuncios de X, el navegador guarda un identificador de visita aleatorio en la pestaña. Durante un máximo de siete días, el servidor puede vincular la visita y la variante del anuncio a una cuenta nueva o a la activación del regalo para evitar contar la misma acción dos veces. De estos informes solo enviamos los totales a PostHog EU.',
        ],
      },
      {
        title: 'Cookies y analítica del sitio web',
        id: 'cookies',
        text: [
          'La app no tiene anuncios. No vendemos tus datos ni compartimos tu actividad en la app con anunciantes. Las preferencias de cookies de fixnote.space son independientes de la analítica de la app.',
          'Cloudflare, que sirve el sitio fixnote.space, cuenta las visitas sin cookies (Cloudflare Web Analytics): qué páginas se leen, desde qué sitio llega la gente, su país y su navegador. No te identifica, así que no necesita permiso. Las pulsaciones en Descargar se cuentan por las peticiones a nuestros enlaces de descarga.',
          'Con permiso enviamos a PostHog EU un identificador aleatorio de visitante (localStorage, renovado cada 90 días y borrado al retirar el permiso), un identificador de pestaña (sessionStorage), ruta, campaña, dominio de origen, país, tipo de dispositivo, idioma, clics, desplazamiento y tiempos de lectura. No reenviamos tu IP.',
          'Si permites las estadísticas del sitio, añadimos temporalmente un código aleatorio de un solo uso y el código de visitante del sitio al enlace cuando abres la app web. La app los quita de la dirección al instante y une la visita del sitio con tu perfil seudónimo en PostHog EU solo si también permites la analítica en la app. El navegador recuerda tu elección para este sitio. Puedes cambiarla en «Cookies» al pie de página.',
          '«Permitir todo» también activa Google Analytics y el píxel de conversión de X. Ambos usan cookies para medir visitas al sitio. Ninguno recibe tus notas ni tu actividad en la app.',
        ],
      },
      {
        title: 'Conservación y borrado',
        text: [
          'Guardamos tus datos mientras tengas una cuenta. Puedes exportar tus notas cuando quieras: Ajustes → Datos.',
          'Una excepción: si una cuenta nunca ha pagado Pro, la copia de sus imágenes y archivos en el servidor se elimina 90 días después de que termine su prueba de Pro. La app avisa un mes antes y guarda los archivos en tus dispositivos. A quien ha pagado no se le elimina nada.',
          'Para borrar tu cuenta y todo lo vinculado a ella en el servidor, escríbenos desde la dirección con la que entras. Borramos los datos en un plazo de 30 días. Las notas en tus dispositivos se quedan contigo.',
        ],
      },
      {
        title: 'Menores',
        text: [
          'Fixnote no está pensado para menores de 13 años, y no recopilamos sus datos a sabiendas.',
        ],
      },
      {
        title: 'Cambios',
        text: ['Si esta política cambia, actualizaremos esta página y la fecha de arriba.'],
      },
    ],
    contact: 'Preguntas sobre tus datos y solicitudes de borrado:',
  },

  termsPage: {
    eyebrow: 'Términos',
    title: 'Términos del servicio',
    updated: 'Actualizados el 29 de noviembre de 2026',
    lead: 'Condiciones claras para usar Fixnote en Windows, macOS, la web y mediante MCP local o remoto.',
    sections: [
      {
        title: 'Uso de Fixnote',
        text: [
          'Fixnote es una aplicación para notas personales y de equipo. Mantienes la propiedad total de todo lo que escribes, adjuntas o guardas en Fixnote.',
          'Puedes tomar notas locales gratis sin cuenta. Web Clipper requiere una cuenta gratuita para guardar enlaces, citas y el texto de artículos. Para funciones Pro como sincronización cifrada, notas compartidas, Fixnote AI, captura desde Telegram y Discord y MCP remoto necesitas una cuenta y una suscripción activa o periodo prepagado.',
        ],
      },
      {
        title: 'Tus claves y frase de recuperación',
        text: [
          'Las notas sincronizadas se cifran de extremo a extremo en tu dispositivo con una clave representada por una frase de recuperación de 12 palabras. No guardamos tu frase y no podemos restablecerla ni recuperarla.',
          'Guarda una copia segura de tu frase de recuperación. Si pierdes todos tus dispositivos y tu frase, tus notas sincronizadas cifradas no se podrán descifrar.',
        ],
      },
      {
        title: 'Asistentes de IA conectados y MCP',
        text: [
          'El MCP local funciona en tu ordenador; el MCP remoto (mcp.fixnote.space) reenvía solicitudes a tu dispositivo Fixnote abierto sin almacenar contenido de notas ni claves.',
          'Cuando conectas un cliente de IA externo como ChatGPT, Claude, Cursor o Codex, el contenido de las carpetas que autorices se envía a ese proveedor bajo sus propios términos y política de privacidad. Tú controlas el alcance de carpetas, el nivel de acceso y los Fragmentos protegidos en Fixnote.',
        ],
      },
      {
        title: 'Planes, facturación y cancelación',
        text: [
          'Pro está disponible en plan mensual o anual. Puedes cancelar una suscripción recurrente en cualquier momento en Ajustes → Facturación; Pro sigue activo hasta el final del periodo pagado.',
          'Si dejas de pagar Pro, tus notas locales permanecen en tus dispositivos y siguen siendo exportables en Markdown en cualquier momento.',
        ],
      },
      {
        title: 'Uso aceptable',
        text: [
          'No abuses del servicio, no intentes interrumpir nuestros servidores o el relay, no eludas los límites del plan ni uses Fixnote para actividades ilícitas. Podemos suspender cuentas que pongan en riesgo la estabilidad o seguridad del servicio.',
        ],
      },
      {
        title: 'Disponibilidad y responsabilidad',
        text: [
          'Trabajamos para que Fixnote sea fiable, pero el software y los servicios en la nube se ofrecen «tal cual», sin garantía de disponibilidad ininterrumpida. En la máxima medida permitida por la ley, nuestra responsabilidad se limita a los importes pagados por Fixnote en los doce meses previos a una reclamación.',
        ],
      },
      {
        title: 'Cambios en estos términos',
        text: [
          'Podemos actualizar estos términos a medida que Fixnote evolucione. Cuando lo hagamos, actualizaremos la fecha en la parte superior de esta página.',
        ],
      },
    ],
    contact: 'Preguntas sobre estos términos:',
  },

  releasePage: {
    eyebrow: 'Novedades',
    title: 'Historial de versiones de Fixnote',
    lead: 'Qué añadió y qué corrigió cada versión. La app de escritorio se actualiza sola y la versión web siempre es la última.',
    version: 'Versión',
    latest: 'La última',
    site: 'Solo el sitio web: en la app no cambió nada.',
  },

  setupPage: {
    eyebrow: 'Instalación',
    title: 'Cómo instalar Fixnote',
    lead: 'Descarga el instalador, responde una vez al sistema la primera vez que lo abras e inicia sesión si quieres Pro.',
    steps: [
      {
        title: 'Descarga Fixnote',
        text: 'Elige el instalador para Windows o para tu Mac: con chip de Apple (M1 o posterior) o Intel. En el Mac, abre el .dmg y arrastra Fixnote a Aplicaciones.',
      },
      {
        title: 'Ábrelo por primera vez',
        text: 'Mientras Apple no haya notarizado Fixnote, macOS preguntará por él la primera vez que lo abras, y Windows puede mostrar SmartScreen. Se responde una vez; después se abre como cualquier otra app y se actualiza sola.',
      },
      {
        title: 'Inicia sesión si quieres Pro',
        text: 'Sin cuenta, Fixnote funciona desde el primer momento. Para sincronizar, usar Fixnote AI y compartir notas, inicia sesión con tu correo en Ajustes → Cuenta y sincronización. La prueba de 7 días de Pro no pide tarjeta; la suscripción se contrata en Ajustes → Facturación y Pro funciona al instante en todos los dispositivos de la cuenta.',
      },
    ],
    macTitle: 'El Mac dice que no se puede abrir Fixnote',
    mac: [
      'macOS 15 Sequoia o posterior: abre Ajustes del Sistema → Privacidad y seguridad, baja hasta el final y pulsa «Abrir igualmente».',
      'macOS 14 Sonoma o anterior: en el Finder, haz clic derecho en Fixnote, elige «Abrir» y confirma.',
      'Si macOS dice que la app está dañada, ejecuta esto una vez en el Terminal:',
    ],
    windowsTitle: 'Si Windows muestra SmartScreen',
    windows:
      'Pulsa «Más información» y luego «Ejecutar de todas formas». SmartScreen muestra esta ventana con los programas que aún no tienen firma de editor.',
    afterTitle: 'Qué pasa después',
    after: [
      {
        title: 'Los modelos de idioma llegan en segundo plano',
        text: 'El dictado necesita un modelo de voz de unos 80 MB y la búsqueda por significado un modelo de lenguaje de unos 120 MB. Los dos se descargan de Hugging Face la primera vez que los usas, y mientras tanto la app sigue funcionando: nada bloquea lo que escribes.',
      },
      {
        title: 'Tus notas se quedan en tu ordenador',
        text: 'Las notas son Markdown —títulos, casillas, tablas, imágenes y archivos— y viven en tu dispositivo, así que se abren sin internet y sin cuenta. Al iniciar sesión se activa la sincronización: las notas se cifran en el dispositivo con XChaCha20-Poly1305 antes de salir, y la clave se queda contigo.',
      },
      {
        title: 'Un asistente de IA puede leerlas',
        text: 'Fixnote lleva un servidor MCP incorporado, así que Claude Desktop, Cursor, Codex y ChatGPT pueden buscar en tus notas en vez de que las reescribas. Tú eliges el nivel de acceso —solo lectura por defecto— y qué carpetas ve cada app.',
      },
      {
        title: 'El segundo dispositivo es un solo inicio de sesión',
        text: 'Instala Fixnote allí, inicia sesión con el mismo correo en Ajustes → Cuenta y sincronización y tus notas llegan. Pro cubre toda la cuenta, no una máquina.',
      },
    ],
    help: '¿No consigues instalarlo? Escribe a',
    helpAfter: 'con una captura del mensaje del sistema.',
  },

  windowsPage: {
    eyebrow: 'Windows',
    headline: 'Una app de notas para tu PC con Windows',
    lead: 'Fixnote es una app de notas para Windows 10 y 11 que funciona sin internet y sin cuenta. Resume tus llamadas sin meter un bot en la reunión, convierte el dictado en texto en tu propio ordenador y se abre con un atajo sobre cualquier ventana.',
    facts: 'Windows 10 y 11, 64 bits · Gratis y sin límite de tiempo · Sin cuenta',
    shotAlt:
      'Fixnote en Windows: las notas de hoy y el asistente respondiendo con enlaces a las notas',
    sections: [
      {
        id: 'calls',
        title: 'Resumen de llamadas sin bot en la reunión',
        text: 'Zoom, Teams, Telegram o cualquier otra app: Fixnote toma el sonido del ordenador con WASAPI, la interfaz de audio estándar de Windows, y tu micrófono. Ningún bot entra en la llamada, sin drivers ni extensiones. La voz se transcribe en tu ordenador mientras hablas y, al pulsar «Terminar», el modelo escribe un resumen, las decisiones y las tareas. El audio no se guarda.',
        link: 'Cómo funciona el resumen de llamadas',
      },
      {
        id: 'shortcuts',
        title: 'Atajos desde cualquier ventana e icono en la bandeja',
        text: 'Fixnote no tiene que estar en pantalla. Al cerrar la ventana se oculta en la bandeja del sistema, y los atajos globales funcionan aunque delante haya un navegador o un editor. El menú del icono tiene nota nueva, nota de voz, nota de hoy, búsqueda y grabación de llamadas. Los atajos dentro de la app siguen la posición de la tecla, así que Ctrl+K funciona con cualquier distribución de teclado. Puedes cambiar cada uno en Ajustes → Atajos.',
        link: 'Cómo funciona la búsqueda',
      },
      {
        id: 'voice',
        title: 'Dictado sin internet',
        text: 'Una nota de voz se transcribe en tu ordenador mientras hablas: la grabación se corta en las pausas, así que el texto está casi listo cuando terminas. El sonido no sale a ninguna parte. El modelo de voz se descarga una vez y después el dictado funciona sin conexión. El ruso lo reconoce GigaAM; el inglés y el español, Whisper.',
        link: 'Más sobre las notas de voz',
      },
      {
        id: 'mcp',
        title: 'Tus notas en Claude, Cursor y Codex',
        text: 'La app para Windows trae su propio servidor MCP. Los botones «Añadir a Claude Desktop», «Añadir a Cursor» y «Añadir a Codex» de Ajustes → Fixnote MCP lo escriben en la configuración de esa app por ti. Tú eliges el nivel de acceso y las carpetas que puede ver, y cada cambio queda en el registro de IA, desde donde se puede deshacer. El servidor funciona en tu ordenador, sin cuenta y en el plan gratuito.',
        link: 'Cómo conectar el servidor MCP',
      },
      {
        id: 'privacy',
        title: 'Cifrado y un modo sin servidor',
        text: 'Para sincronizar, las notas se cifran en tu ordenador y la clave se guarda en el Administrador de credenciales de Windows y en una frase de 12 palabras. El servidor solo guarda texto cifrado. ¿Quieres que las notas no salgan nunca del ordenador? «Solo en este dispositivo» apaga todo lo que llega a nuestro servidor, y el asistente funciona con Ollama.',
        link: 'Cómo funciona el cifrado',
      },
      {
        id: 'markdown',
        title: 'Markdown, importación y tus otros dispositivos',
        text: 'Las notas son Markdown: títulos, listas de tareas, tablas, imágenes y archivos. Puedes traerlas de una carpeta de Markdown u Obsidian, de una copia de Bear o de una exportación de Notion, y exportarlo todo a Markdown cuando quieras. Con Pro, las mismas notas se sincronizan con tu Mac y con la versión web.',
        link: 'Importar y exportar notas',
      },
    ],
    shortcutsTitle: 'Atajos globales por defecto',
    shortcuts: [
      { keys: 'Ctrl+Alt+N', text: 'Nota nueva' },
      { keys: 'Ctrl+Alt+R', text: 'Nota de voz' },
      { keys: 'Ctrl+Alt+K', text: 'Buscar' },
      { keys: 'Ctrl+Alt+Espacio', text: 'Mostrar u ocultar Fixnote' },
    ],
    installTitle: 'Instalación y actualizaciones',
    install:
      'El instalador .exe instala Fixnote en Windows 10 y 11 (64 bits) y añade WebView2 si falta. Después la app se actualiza sola. La primera vez, Windows puede mostrar SmartScreen: pulsa «Más información» y luego «Ejecutar de todas formas». Estamos preparando una versión para Microsoft Store: la firma la Store, las actualizaciones llegarán por la Store y compartirá las notas con la versión de esta web.',
    setup: 'Cómo instalar Fixnote',
    compareTitle: 'Fixnote y otras apps de notas',
    compareText:
      'En qué se diferencia Fixnote de Notion, Obsidian, Evernote y Joplin en Windows, y qué usar en lugar de Notas de Apple si tu ordenador no es un Mac.',
    faq: [
      {
        q: '¿Windows tiene una app de notas?',
        a: 'Tiene el Bloc de notas y Notas rápidas (Sticky Notes), que bastan para un par de líneas. Fixnote sirve cuando las notas se acumulan: carpetas, nota diaria, búsqueda por significado, un asistente que responde a partir de tus notas y resúmenes de llamadas.',
      },
      {
        q: '¿Fixnote para Windows es gratis?',
        a: 'Sí. Todo lo que funciona en tu ordenador es gratis y sin límite de tiempo: notas, búsqueda, dictado, resúmenes de llamadas con tu propia clave u Ollama, MCP local (Claude Desktop, Cursor, Codex), importación y exportación. Pro, por 7 $ al mes, añade sincronización cifrada, Fixnote AI, notas compartidas, MCP remoto (ChatGPT, claude.ai) y el bot de Telegram.',
      },
      {
        q: '¿Fixnote funciona en Windows 10?',
        a: 'Sí, en Windows 10 y 11 de 64 bits. El instalador añade WebView2, con el que funciona la ventana de la app, si falta.',
      },
      {
        q: '¿Puedo usar Fixnote en Windows y en Mac?',
        a: 'Sí. Hay apps para Windows y macOS y una versión web. Con Pro, las notas se sincronizan entre ellas con cifrado de extremo a extremo.',
      },
      {
        q: '¿Fixnote funciona sin internet?',
        a: 'Sí. Las notas se guardan en tu ordenador, y la búsqueda y el dictado funcionan allí mismo. Internet hace falta una vez para descargar los modelos y para lo que pasa por el servidor: la sincronización y Fixnote AI.',
      },
    ],
  },

  notFound: {
    title: 'Esta página no existe',
    text: 'Puede que el enlace esté desactualizado. Empieza por la página de inicio.',
    home: 'Inicio',
  },
}
