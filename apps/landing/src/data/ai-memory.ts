import type { SiteLang } from '../i18n'
import type { McpClientSlug } from './mcp-clients'

export const AI_MEMORY_SLUGS = [
  'private-ai-memory-for-chatgpt',
  'ai-memory-for-claude-desktop',
  'encrypted-notes-for-chatgpt',
] as const
export type AiMemorySlug = (typeof AI_MEMORY_SLUGS)[number]

export interface AiMemoryCopy {
  metaTitle: string
  description: string
  eyebrow: string
  title: string
  intro: string
  mcpSlug: McpClientSlug
  mcpLabel: string
  sections: { title: string; text: string }[]
  faq: { q: string; a: string }[]
}

export const AI_MEMORY_DATA: Record<AiMemorySlug, Record<SiteLang, AiMemoryCopy>> = {
  'private-ai-memory-for-chatgpt': {
    en: {
      metaTitle: 'Private AI Memory for ChatGPT with End-to-End Encryption',
      description:
        'Give ChatGPT lasting, private AI memory backed by end-to-end encrypted notes in Fixnote. Folder-scoped Remote MCP, Protected Fragments, and zero-knowledge relay.',
      eyebrow: 'AI Memory · ChatGPT',
      title: 'Private AI memory for ChatGPT you actually control',
      intro:
        'ChatGPT’s built-in memory is a flat list of snippets stored on OpenAI’s servers. Fixnote gives ChatGPT structured, editable, end-to-end encrypted memory in your own Markdown notes — connected on demand via Remote MCP.',
      mcpSlug: 'chatgpt',
      mcpLabel: 'Step-by-step ChatGPT Remote MCP setup',
      sections: [
        {
          title: 'Why store AI memory in encrypted notes instead of chat history',
          text: 'ChatGPT memory mixes work, personal preferences, and stale facts into one opaque list that only works inside ChatGPT. Keeping your memory in Fixnote gives you real folders, Markdown notes, meeting transcripts, and versioned Agent Skills that work across ChatGPT, Claude, and Cursor — and stay readable offline on your computer.',
        },
        {
          title: 'Zero-knowledge relay and folder scoping',
          text: 'Fixnote encrypts your notes on your device with XChaCha20-Poly1305. When ChatGPT queries `https://mcp.fixnote.space/mcp`, our relay passes the request in memory to your open desktop or web app without storing keys or plain text. You pick the exact folders ChatGPT may see, and Protected Fragments mask API keys or passwords before any response leaves your device.',
        },
        {
          title: 'Every edit is logged and reversible',
          text: 'Remote MCP never exposes delete or rename tools. When ChatGPT creates a note or appends a decision to today’s daily note, the change appears in Fixnote’s AI activity log with one-click undo.',
        },
      ],
      faq: [
        {
          q: 'Does Fixnote send my entire note library to ChatGPT?',
          a: 'No. ChatGPT only receives the specific passages or notes it searches for inside the folders you allow, and Protected Fragments are redacted before leaving your device.',
        },
        {
          q: 'Can I use the same memory in Claude and Cursor too?',
          a: 'Yes. The same Fixnote folders connect to Claude Desktop, Claude Code, and Cursor via free Local MCP, and to claude.ai and ChatGPT via Remote MCP on Pro.',
        },
        {
          q: 'What if I want to turn ChatGPT off?',
          a: 'Revoke the OAuth connection in Settings → Integrations in one click. All your notes remain encrypted on your devices.',
        },
      ],
    },
    es: {
      metaTitle: 'Memoria IA privada para ChatGPT con cifrado E2EE | Fixnote',
      description:
        'Dale a ChatGPT memoria privada y estructurada sobre tus notas cifradas en Fixnote. MCP remoto por carpetas, Fragmentos protegidos y relay zero-knowledge.',
      eyebrow: 'Memoria IA · ChatGPT',
      title: 'Memoria de IA privada para ChatGPT bajo tu control',
      intro:
        'La memoria integrada de ChatGPT es una lista plana guardada en servidores de OpenAI. Fixnote le da a ChatGPT memoria estructurada y cifrada de extremo a extremo en tus propias notas Markdown mediante MCP remoto.',
      mcpSlug: 'chatgpt',
      mcpLabel: 'Guía paso a paso de MCP remoto para ChatGPT',
      sections: [
        {
          title: 'Por qué guardar la memoria de IA en notas cifradas',
          text: 'La memoria de ChatGPT mezcla proyectos y datos antiguos en una lista opaca que solo sirve dentro de ChatGPT. Con Fixnote mantienes carpetas reales, resúmenes de llamadas y Agent Skills que funcionan en ChatGPT, Claude y Cursor y siguen siendo tuyos sin conexión.',
        },
        {
          title: 'Relay zero-knowledge y límites por carpeta',
          text: 'Fixnote cifra tus notas en tu equipo con XChaCha20-Poly1305. Cuando ChatGPT consulta `https://mcp.fixnote.space/mcp`, el relay pasa la petición en memoria a tu dispositivo abierto sin almacenar claves ni texto plano. Tú eliges las carpetas visibles y los Fragmentos protegidos ocultan contraseñas y claves API.',
        },
        {
          title: 'Cambios auditados y reversibles',
          text: 'El MCP remoto nunca expone borrado ni renombrado. Cada nota creada o actualizada por ChatGPT queda en el historial de IA de Fixnote y se puede deshacer en un clic.',
        },
      ],
      faq: [
        {
          q: '¿Fixnote envía todas mis notas a ChatGPT?',
          a: 'No. ChatGPT solo recibe las notas o pasajes que consulta dentro de las carpetas permitidas, con los Fragmentos protegidos enmascarados.',
        },
        {
          q: '¿Sirve la misma memoria para Claude y Cursor?',
          a: 'Sí. Las mismas carpetas se conectan gratis a Claude Desktop, Claude Code y Cursor por MCP local, y a claude.ai y ChatGPT por MCP remoto en Pro.',
        },
        {
          q: '¿Cómo desconecto ChatGPT?',
          a: 'Revoca el acceso en Ajustes → Integraciones con un clic. Tus notas permanecen cifradas en tus dispositivos.',
        },
      ],
    },
  },
  'ai-memory-for-claude-desktop': {
    en: {
      metaTitle: 'AI Memory for Claude Desktop: Encrypted Notes | Fixnote',
      description:
        'Give Claude Desktop persistent local AI memory with Fixnote over free Local MCP. Search by meaning, folder scoping, Protected Fragments, and Agent Skills.',
      eyebrow: 'AI Memory · Claude Desktop',
      title: 'Persistent local AI memory for Claude Desktop',
      intro:
        'Stop re-explaining your projects at the start of every Claude Desktop chat. Fixnote turns your local encrypted Markdown notes into a persistent, folder-scoped memory layer for Claude Desktop — completely free over Local MCP.',
      mcpSlug: 'claude-desktop',
      mcpLabel: 'Connect Claude Desktop in one click',
      sections: [
        {
          title: 'One click, zero cloud hops, free forever',
          text: 'Install Fixnote on Windows or macOS, open Settings → AI → Connected apps (MCP), and click "Add to Claude Desktop". Fixnote’s bundled local MCP server reads your SQLite database directly on your machine with no account and no Fixnote cloud involvement.',
        },
        {
          title: 'Semantic recall plus Agent Skills',
          text: 'Claude Desktop searches your notes by keywords, Cyrillic-Latin transliteration, and multilingual meaning, reads text inside screenshots and scanned PDFs, and loads reusable SKILL.md playbooks from your project folders. Any skill edit Claude suggests waits in the Fixnote Outbox for your approval.',
        },
        {
          title: 'Keep secrets out of Claude’s context',
          text: 'Restrict Claude Desktop to specific work folders under "Visible notes" and wrap sensitive tokens in Protected Fragments so they are replaced with placeholders before Claude reads the note.',
        },
      ],
      faq: [
        {
          q: 'Is AI memory for Claude Desktop free in Fixnote?',
          a: 'Yes. Local MCP for Claude Desktop, Claude Code, Cursor, and Codex is part of the Free plan with no account required.',
        },
        {
          q: 'Does Claude Desktop need Fixnote to be open?',
          a: 'No. Claude Desktop spawns Fixnote’s local MCP binary directly against your local database.',
        },
        {
          q: 'Can Claude Desktop update my daily note?',
          a: 'Yes, if you switch access from "Read only" to "Read and write". Every change is logged in AI activity and can be undone.',
        },
      ],
    },
    es: {
      metaTitle: 'Memoria IA para Claude Desktop: notas locales | Fixnote',
      description:
        'Dale a Claude Desktop memoria persistente y cifrada en local con Fixnote por MCP local gratis. Búsqueda semántica, límites por carpeta y Agent Skills.',
      eyebrow: 'Memoria IA · Claude Desktop',
      title: 'Memoria IA local y persistente para Claude Desktop',
      intro:
        'Deja de explicar tus proyectos desde cero en cada chat de Claude Desktop. Fixnote convierte tus notas Markdown locales en una capa de memoria por carpetas para Claude Desktop, gratis mediante MCP local.',
      mcpSlug: 'claude-desktop',
      mcpLabel: 'Conectar Claude Desktop en un clic',
      sections: [
        {
          title: 'Un clic, sin servidores intermedios y gratis',
          text: 'Instala Fixnote en Windows o macOS, abre Ajustes → IA → Apps conectadas (MCP) y pulsa «Añadir a Claude Desktop». El servidor MCP local lee tu base SQLite en tu propio equipo sin cuenta ni nube de Fixnote.',
        },
        {
          title: 'Búsqueda por significado y Agent Skills',
          text: 'Claude Desktop busca por palabras, transliteración y significado, lee capturas y PDFs escaneados y carga playbooks SKILL.md de tus carpetas. Cualquier cambio propuesto a un skill espera tu aprobación en el Outbox.',
        },
        {
          title: 'Mantén los secretos fuera del contexto de Claude',
          text: 'Limita Claude Desktop a las carpetas elegidas en «Notas visibles» y marca claves o contraseñas como Fragmentos protegidos para enmascararlas antes de que Claude lea la nota.',
        },
      ],
      faq: [
        {
          q: '¿Es gratis la memoria IA para Claude Desktop en Fixnote?',
          a: 'Sí. El MCP local para Claude Desktop, Claude Code, Cursor y Codex es parte del plan gratuito sin cuenta.',
        },
        {
          q: '¿Fixnote tiene que estar abierto para Claude Desktop?',
          a: 'No. Claude Desktop inicia el binario MCP local directamente sobre tu base local.',
        },
        {
          q: '¿Puede Claude escribir en mi nota diaria?',
          a: 'Sí, si cambias el permiso a «Lectura y escritura». Cada cambio queda registrado y es reversible.',
        },
      ],
    },
  },
  'encrypted-notes-for-chatgpt': {
    en: {
      metaTitle: 'Encrypted Notes for ChatGPT: Zero-Knowledge MCP | Fixnote',
      description:
        'Use end-to-end encrypted notes with ChatGPT without storing plain text on third-party servers. Fixnote Remote MCP decrypts only on your device with folder scopes.',
      eyebrow: 'Encrypted Notes · ChatGPT',
      title: 'End-to-end encrypted notes that work with ChatGPT',
      intro:
        'Most note apps make you choose between end-to-end encryption and connecting ChatGPT. Fixnote keeps your notes encrypted with your 12-word recovery phrase and lets ChatGPT query only the folders you approve through your own device.',
      mcpSlug: 'chatgpt',
      mcpLabel: 'How to connect ChatGPT via Remote MCP',
      sections: [
        {
          title: 'How E2EE and ChatGPT work together',
          text: 'Every note and attachment in Fixnote is encrypted locally with XChaCha20-Poly1305 before syncing. Our Remote MCP relay (`mcp.fixnote.space`) holds no keys and no note text: it forwards ChatGPT’s tool call to your running desktop or web app, which decrypts the requested note locally and returns only what matches your folder scope.',
        },
        {
          title: 'Four honest privacy layers',
          text: '1) Storage and sync are end-to-end encrypted on your device. 2) Folder scoping hides personal or sensitive folders from ChatGPT entirely. 3) Protected Fragments mask inline API keys and passwords before leaving Fixnote. 4) Whatever plain text you do allow ChatGPT to read goes to OpenAI under your ChatGPT account terms — so you always know the exact boundary.',
        },
        {
          title: 'Works offline when you do not want cloud AI',
          text: 'Disconnect ChatGPT whenever you like and switch to Fixnote’s built-in Local AI (ONNX LLM or Ollama) for a strict zero-bytes-to-network workflow.',
        },
      ],
      faq: [
        {
          q: 'Can Fixnote’s server read my notes when I use ChatGPT?',
          a: 'No. Sync storage holds only ciphertext and the Remote MCP relay forwards requests in memory to your device without storing keys or note text.',
        },
        {
          q: 'How do I keep passwords out of ChatGPT prompts?',
          a: 'Wrap sensitive lines in Protected Fragments. Fixnote replaces them with placeholders before Remote MCP sends any note text to ChatGPT.',
        },
        {
          q: 'What plan is needed to connect ChatGPT?',
          a: 'Remote MCP is part of Fixnote Pro ($7/month or $60/year, with a 7-day trial). Local MCP for Claude Desktop, Claude Code, and Cursor is free.',
        },
      ],
    },
    es: {
      metaTitle: 'Notas cifradas para ChatGPT con MCP zero-knowledge | Fixnote',
      description:
        'Conecta notas con cifrado de extremo a extremo a ChatGPT sin guardar texto plano en servidores. El MCP remoto de Fixnote descifra solo en tu dispositivo.',
      eyebrow: 'Notas cifradas · ChatGPT',
      title: 'Notas con cifrado de extremo a extremo compatibles con ChatGPT',
      intro:
        'Casi todas las apps obligan a elegir entre cifrado de extremo a extremo o conectar ChatGPT. Fixnote mantiene tus notas cifradas con tu frase de 12 palabras y deja que ChatGPT consulte solo las carpetas que autorices a través de tu propio dispositivo.',
      mcpSlug: 'chatgpt',
      mcpLabel: 'Cómo conectar ChatGPT con MCP remoto',
      sections: [
        {
          title: 'Cómo conviven E2EE y ChatGPT',
          text: 'Cada nota y adjunto se cifra en local con XChaCha20-Poly1305 antes de sincronizarse. Nuestro relay MCP remoto (`mcp.fixnote.space`) no guarda claves ni texto: envía la consulta de ChatGPT a tu app abierta, tu equipo descifra solo dentro de las carpetas autorizadas y devuelve la respuesta.',
        },
        {
          title: 'Cuatro capas claras de privacidad',
          text: '1) Almacenamiento y sincronización cifrados de extremo a extremo. 2) Límites por carpeta para ocultar carpetas personales. 3) Fragmentos protegidos que enmascaran claves API y contraseñas antes de salir de Fixnote. 4) El texto que autorizas a leer llega a OpenAI bajo las condiciones de tu cuenta de ChatGPT.',
        },
        {
          title: 'Sin conexión cuando no quieras IA en la nube',
          text: 'Puedes revocar ChatGPT en cualquier momento y trabajar 100 % en local con la IA local de Fixnote (ONNX LLM u Ollama).',
        },
      ],
      faq: [
        {
          q: '¿Puede el servidor de Fixnote leer mis notas cuando uso ChatGPT?',
          a: 'No. La sincronización guarda solo texto cifrado y el relay MCP remoto reenvía peticiones en memoria sin guardar claves ni contenido.',
        },
        {
          q: '¿Cómo evito que ChatGPT vea contraseñas o claves API?',
          a: 'Márcalas como Fragmentos protegidos: Fixnote las sustituye por marcadores antes de enviar cualquier nota a ChatGPT.',
        },
        {
          q: '¿Qué plan necesito para conectar ChatGPT?',
          a: 'El MCP remoto forma parte de Fixnote Pro ($7/mes o $60/año, con prueba de 7 días). El MCP local para Claude Desktop y Cursor es gratis.',
        },
      ],
    },
  },
}
