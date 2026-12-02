import type { SiteLang } from '../i18n'

export const MCP_CLIENTS = ['claude-desktop', 'claude-code', 'cursor', 'chatgpt'] as const
export type McpClientSlug = (typeof MCP_CLIENTS)[number]

export interface McpClientCopy {
  name: string
  metaTitle: string
  description: string
  eyebrow: string
  title: string
  intro: string
  facts: string
  transport: string
  plan: string
  requiresOpenApp: string
  maxAccess: string
  steps: { title: string; text: string }[]
  sections: { title: string; text: string }[]
  faq: { q: string; a: string }[]
}

export const MCP_CLIENT_DATA: Record<McpClientSlug, Record<SiteLang, McpClientCopy>> = {
  'claude-desktop': {
    en: {
      name: 'Claude Desktop',
      metaTitle: 'Fixnote MCP for Claude Desktop: Private Notes Setup',
      description:
        'Connect Fixnote to Claude Desktop over Local MCP for free. One-click setup, folder scoping, Protected Fragments, Agent Skills, and an undoable AI log.',
      eyebrow: 'MCP · Claude Desktop',
      title: 'Connect your Fixnote notes to Claude Desktop',
      intro:
        'Give Claude Desktop live access to your project notes, meeting summaries, and Agent Skills without pasting text into chats. Fixnote runs a Local MCP server directly on your computer — free, with no account required.',
      facts: 'Local MCP (stdio) · Free plan · No account required · Windows & macOS',
      transport: 'Local MCP (`fixnote-mcp`) directly against your local SQLite database',
      plan: 'Free (no account or internet required for Fixnote itself)',
      requiresOpenApp: 'No — Claude Desktop launches the bundled local server automatically',
      maxAccess: 'Off / Read only / Read & write / Full (every change logged and undoable)',
      steps: [
        {
          title: 'Open Connected apps in Fixnote',
          text: 'Install Fixnote on Windows or macOS (on Mac, move it to Applications first) and open Settings → AI → Connected apps (MCP).',
        },
        {
          title: 'Click "Add to Claude Desktop"',
          text: 'Fixnote writes the MCP entry into claude_desktop_config.json automatically. Quit and reopen Claude Desktop so it loads the server.',
        },
        {
          title: 'Limit folders and permissions',
          text: 'Leave access on "Read only" to start, and under "Visible notes" pick only the folders Claude needs. Mark any API keys or passwords as Protected Fragments.',
        },
      ],
      sections: [
        {
          title: 'What Claude Desktop can do with Fixnote',
          text: 'Claude can search your notes by keywords, transliteration, and meaning, read full notes and attachments, inspect your daily note, load reusable Agent Skills (SKILL.md), and — if you enable write access — draft or update notes with every edit recorded in Fixnote’s AI activity log.',
        },
        {
          title: 'Privacy boundaries on your machine',
          text: 'The local MCP server never touches Fixnote’s cloud. Folders outside your allow-list do not exist to Claude, and Protected Fragments are replaced with placeholders before Claude sees the note. Keep in mind that any note text you allow Claude to read is sent to Anthropic under your Claude plan.',
        },
      ],
      faq: [
        {
          q: 'Is Fixnote MCP for Claude Desktop free?',
          a: 'Yes. Local MCP is included in the Free plan with no account required.',
        },
        {
          q: 'Does Fixnote need to stay open while I use Claude Desktop?',
          a: 'No. Claude Desktop spawns Fixnote’s local MCP binary directly against your local database.',
        },
        {
          q: 'What if I want to connect claude.ai in the browser instead?',
          a: 'Browser claude.ai uses Remote MCP (https://mcp.fixnote.space/mcp), which is part of Fixnote Pro and relays requests to your open Fixnote app.',
        },
      ],
    },
    es: {
      name: 'Claude Desktop',
      metaTitle: 'MCP de Fixnote para Claude Desktop: configuración',
      description:
        'Conecta tus notas cifradas de Fixnote a Claude Desktop con MCP local gratis. Configuración en un clic, límites por carpeta, Fragmentos protegidos y registro reversible.',
      eyebrow: 'MCP · Claude Desktop',
      title: 'Conecta tus notas de Fixnote a Claude Desktop',
      intro:
        'Dale a Claude Desktop acceso directo a tus notas de proyecto, resúmenes de llamadas y Agent Skills sin copiar texto a mano. Fixnote incluye un servidor MCP local gratuito en tu equipo, sin cuenta.',
      facts: 'MCP local (stdio) · Plan gratuito · Sin cuenta · Windows y macOS',
      transport: 'MCP local (`fixnote-mcp`) sobre tu base SQLite local',
      plan: 'Gratis (sin cuenta ni conexión para Fixnote)',
      requiresOpenApp: 'No — Claude Desktop inicia el binario local automáticamente',
      maxAccess: 'Desactivado / Solo lectura / Lectura y escritura / Completo',
      steps: [
        {
          title: 'Abre Apps conectadas en Fixnote',
          text: 'Instala Fixnote en Windows o macOS (en Mac muévelo a Aplicaciones) y ve a Ajustes → IA → Apps conectadas (MCP).',
        },
        {
          title: 'Pulsa «Añadir a Claude Desktop»',
          text: 'Fixnote escribe la configuración en claude_desktop_config.json por ti. Reinicia Claude Desktop para cargar el servidor.',
        },
        {
          title: 'Define carpetas y permisos',
          text: 'Empieza en «Solo lectura» y elige en «Notas visibles» únicamente las carpetas que Claude necesita. Oculta claves con Fragmentos protegidos.',
        },
      ],
      sections: [
        {
          title: 'Qué puede hacer Claude Desktop con Fixnote',
          text: 'Claude busca por palabras, transliteración y significado, lee notas y adjuntos, abre tu nota diaria, carga Agent Skills (SKILL.md) y — si permites escritura — crea o edita notas dejando cada cambio reversible en el historial de IA.',
        },
        {
          title: 'Límites de privacidad en tu equipo',
          text: 'El servidor MCP local no pasa por los servidores de Fixnote. Las carpetas fuera de tu selección son invisibles para Claude y los Fragmentos protegidos llegan enmascarados.',
        },
      ],
      faq: [
        {
          q: '¿El MCP de Fixnote para Claude Desktop es gratis?',
          a: 'Sí. El MCP local forma parte del plan gratuito sin necesidad de cuenta.',
        },
        {
          q: '¿Debe estar abierto Fixnote mientras uso Claude Desktop?',
          a: 'No. Claude Desktop ejecuta el servidor local directamente sobre tu base de datos local.',
        },
        {
          q: '¿Y si uso claude.ai en el navegador?',
          a: 'claude.ai en web usa el MCP remoto (https://mcp.fixnote.space/mcp), incluido en Fixnote Pro.',
        },
      ],
    },
  },
  'claude-code': {
    en: {
      name: 'Claude Code',
      metaTitle: 'Fixnote MCP for Claude Code: Project Memory & Skills',
      description:
        'Connect Claude Code to Fixnote over Local MCP for free. Read project decisions, architecture notes, and SKILL.md playbooks straight from your terminal.',
      eyebrow: 'MCP · Claude Code',
      title: 'Give Claude Code private project memory from Fixnote',
      intro:
        'Keep architecture decisions, meeting notes, and reusable SKILL.md checklists in Fixnote and let Claude Code read them over Local MCP — without committing personal notes into your Git repository.',
      facts: 'Local MCP (stdio) · Free plan · Works in terminal & IDE · Windows & macOS',
      transport: 'Local MCP (`fixnote-mcp`) registered via `claude mcp add` or `.mcp.json`',
      plan: 'Free (no account required)',
      requiresOpenApp: 'No — reads the local encrypted database directly on your machine',
      maxAccess: 'Off / Read only / Read & write / Full (folder-scoped)',
      steps: [
        {
          title: 'Copy the MCP config from Fixnote',
          text: 'Open Settings → AI → Connected apps (MCP) in the Fixnote desktop app and click "Copy settings" to get the exact local `fixnote-mcp` command and path.',
        },
        {
          title: 'Register Fixnote in Claude Code',
          text: 'Add the server in your user-level Claude Code config (`~/.claude.json`) or project `.mcp.json` using the copied command, then run `/mcp` in Claude Code to verify the connection.',
        },
        {
          title: 'Scope to your project folder',
          text: 'Under "Visible notes" in Fixnote, pick only the project folders you want Claude Code to access. Sensitive env vars stay hidden inside Protected Fragments.',
        },
      ],
      sections: [
        {
          title: 'Why keep context in Fixnote alongside Git',
          text: 'Code belongs in Git, but client calls, rough architecture drafts, release checklists, and cross-repo decisions often do not. With Local MCP, Claude Code queries your notes and loads your SKILL.md playbooks via `list_skills` and `get_skill`, then proposes skill updates into the Fixnote Outbox instead of editing instructions silently.',
        },
        {
          title: 'Zero cloud hops on the Fixnote side',
          text: 'Because `fixnote-mcp` runs locally on your machine, your notes never pass through Fixnote’s servers to reach Claude Code. Every write operation is logged in Settings → AI → AI activity and can be rolled back in one click.',
        },
      ],
      faq: [
        {
          q: 'Does Claude Code work on Fixnote’s Free plan?',
          a: 'Yes. Local MCP for Claude Code is completely free and works without a Fixnote account.',
        },
        {
          q: 'Can Claude Code read my Agent Skills in Fixnote?',
          a: 'Yes. Fixnote exposes `list_skills`, `get_skill`, `propose_skill_edit`, and SEP-2640 (`skills/list`, `resources/read`) over Local MCP.',
        },
        {
          q: 'Can I restrict Claude Code to read-only access?',
          a: 'Yes. "Read only" is the default access level in Fixnote, and you can also restrict visibility to specific folders.',
        },
      ],
    },
    es: {
      name: 'Claude Code',
      metaTitle: 'MCP de Fixnote para Claude Code: memoria y skills',
      description:
        'Conecta Claude Code a Fixnote por MCP local gratis. Lee decisiones de proyecto, notas de reuniones y playbooks SKILL.md desde tu terminal.',
      eyebrow: 'MCP · Claude Code',
      title: 'Dale a Claude Code memoria privada de proyecto con Fixnote',
      intro:
        'Guarda decisiones de arquitectura, resúmenes de llamadas y checklists SKILL.md en Fixnote para que Claude Code los consulte por MCP local sin subir notas personales a tu repositorio Git.',
      facts: 'MCP local (stdio) · Plan gratuito · Terminal e IDE · Windows y macOS',
      transport: 'MCP local (`fixnote-mcp`) registrado en `~/.claude.json` o `.mcp.json`',
      plan: 'Gratis (sin cuenta)',
      requiresOpenApp: 'No — lee directamente la base local en tu equipo',
      maxAccess: 'Desactivado / Solo lectura / Lectura y escritura / Completo',
      steps: [
        {
          title: 'Copia la configuración en Fixnote',
          text: 'Abre Ajustes → IA → Apps conectadas (MCP) en la app de escritorio y pulsa «Copiar configuración» para obtener la ruta exacta de `fixnote-mcp`.',
        },
        {
          title: 'Añade el servidor a Claude Code',
          text: 'Pega el bloque en `~/.claude.json` o en el `.mcp.json` del proyecto y ejecuta `/mcp` dentro de Claude Code para comprobar la conexión.',
        },
        {
          title: 'Limita carpetas y protege secretos',
          text: 'Selecciona en «Notas visibles» solo las carpetas del proyecto y usa Fragmentos protegidos para cualquier clave o token.',
        },
      ],
      sections: [
        {
          title: 'Contexto de proyecto sin ensuciar Git',
          text: 'El código vive en Git, pero las llamadas con clientes, borradores y decisiones entre varios repositorios encajan mejor en notas. Claude Code consulta tus notas y carga tus Agent Skills (`list_skills`, `get_skill`), enviando propuestas de mejora al Outbox de Fixnote.',
        },
        {
          title: 'Todo en local en tu máquina',
          text: '`fixnote-mcp` corre en tu ordenador sin pasar por servidores de Fixnote. Cada edición queda registrada en Actividad de IA y se puede deshacer.',
        },
      ],
      faq: [
        {
          q: '¿Claude Code funciona con Fixnote Gratis?',
          a: 'Sí. El MCP local para Claude Code es gratuito y no requiere cuenta.',
        },
        {
          q: '¿Puede leer mis Agent Skills en Fixnote?',
          a: 'Sí, mediante `list_skills`, `get_skill`, `propose_skill_edit` y SEP-2640.',
        },
        {
          q: '¿Puedo dejarlo en solo lectura?',
          a: 'Sí, «Solo lectura» es el modo por defecto y puedes limitar las carpetas visibles.',
        },
      ],
    },
  },
  cursor: {
    en: {
      name: 'Cursor',
      metaTitle: 'Fixnote MCP for Cursor: Connect Private Notes & Specs',
      description:
        'Add Fixnote to Cursor in one click over Local MCP (free). Let Cursor read specs, meeting decisions, and Agent Skills with folder scoping and Protected Fragments.',
      eyebrow: 'MCP · Cursor',
      title: 'Connect Fixnote to Cursor in one click',
      intro:
        'Ask Cursor to implement a feature using the exact product specs, API decisions, and call notes sitting in Fixnote. One click adds the Local MCP server to Cursor — free and strictly scoped to the folders you pick.',
      facts: 'Local MCP (stdio) · One-click install · Free plan · Windows & macOS',
      transport: 'Local MCP (`fixnote-mcp`) configured automatically in Cursor',
      plan: 'Free (no account required)',
      requiresOpenApp: 'No — Cursor launches Fixnote’s local MCP server directly',
      maxAccess: 'Off / Read only / Read & write / Full (folder-scoped)',
      steps: [
        {
          title: 'Open Connected apps in Fixnote',
          text: 'In the Fixnote desktop app, go to Settings → AI → Connected apps (MCP).',
        },
        {
          title: 'Click "Add to Cursor"',
          text: 'Fixnote writes the MCP configuration directly for Cursor. Restart Cursor and check Settings → MCP to confirm Fixnote is active.',
        },
        {
          title: 'Choose visible folders',
          text: 'Under "Visible notes", expose only your engineering or product folders. Personal notes and Protected Fragments stay invisible to Cursor.',
        },
      ],
      sections: [
        {
          title: 'Specs, bugs, and call takeaways inside your editor',
          text: 'Instead of hunting through Slack or pasting meeting notes into Composer, ask Cursor: "Check my Fixnote notes for the auth rollout decisions and update the handler." Cursor searches your local database by keyword and meaning, reads the relevant note, and follows any Agent Skills stored in that folder.',
        },
        {
          title: 'Safe write-back with full undo',
          text: 'If you grant "Read and write" access, Cursor can append implementation notes or update today’s daily note while never deleting anything. Every change appears in Settings → AI → AI activity with one-click undo.',
        },
      ],
      faq: [
        {
          q: 'Do I need Fixnote Pro to use MCP in Cursor?',
          a: 'No. Local MCP for Cursor is included in the Free plan with no account required.',
        },
        {
          q: 'Can Cursor read my personal notes?',
          a: 'Not if you use "Visible notes" to restrict access to specific work folders. Anything outside those folders is hidden from Cursor.',
        },
        {
          q: 'Does Fixnote also work with Codex and Windsurf?',
          a: 'Yes. Fixnote has a one-click "Add to Codex" button and a "Copy settings" option for Windsurf or any standard MCP client.',
        },
      ],
    },
    es: {
      name: 'Cursor',
      metaTitle: 'MCP de Fixnote para Cursor: notas y specs en un clic',
      description:
        'Añade Fixnote a Cursor en un clic por MCP local gratis. Consulta especificaciones, decisiones de reuniones y Agent Skills con límites por carpeta.',
      eyebrow: 'MCP · Cursor',
      title: 'Conecta Fixnote a Cursor en un clic',
      intro:
        'Pide a Cursor que implemente una función siguiendo las especificaciones, decisiones de API y resúmenes de llamadas que ya tienes en Fixnote. Un clic añade el servidor MCP local gratis.',
      facts: 'MCP local (stdio) · Instalación en un clic · Plan gratuito · Windows y macOS',
      transport: 'MCP local (`fixnote-mcp`) configurado automáticamente en Cursor',
      plan: 'Gratis (sin cuenta)',
      requiresOpenApp: 'No — Cursor inicia el servidor MCP local directamente',
      maxAccess: 'Desactivado / Solo lectura / Lectura y escritura / Completo',
      steps: [
        {
          title: 'Abre Apps conectadas en Fixnote',
          text: 'En la app de escritorio, entra en Ajustes → IA → Apps conectadas (MCP).',
        },
        {
          title: 'Pulsa «Añadir a Cursor»',
          text: 'Fixnote escribe la configuración automáticamente. Reinicia Cursor y comprueba en Ajustes → MCP que Fixnote está activo.',
        },
        {
          title: 'Elige las carpetas visibles',
          text: 'En «Notas visibles», selecciona solo tus carpetas de producto o ingeniería. Las notas personales y los Fragmentos protegidos quedan ocultos.',
        },
      ],
      sections: [
        {
          title: 'Especificaciones y decisiones directo en el editor',
          text: 'En lugar de pegar notas en el chat, pide a Cursor que consulte tus decisiones en Fixnote. Cursor busca por palabras y significado en tu base local y sigue los Agent Skills de esa carpeta.',
        },
        {
          title: 'Escritura segura y reversible',
          text: 'Con «Lectura y escritura», Cursor puede añadir notas de avance a tu nota diaria sin poder borrar nada, y cada cambio se puede deshacer desde Actividad de IA.',
        },
      ],
      faq: [
        {
          q: '¿Necesito Fixnote Pro para usar MCP en Cursor?',
          a: 'No. El MCP local para Cursor es gratis y funciona sin cuenta.',
        },
        {
          q: '¿Puede Cursor ver mis notas personales?',
          a: 'No si limitas «Notas visibles» a tus carpetas de trabajo.',
        },
        {
          q: '¿Funciona también con Codex u otros editores?',
          a: 'Sí. Fixnote incluye botón «Añadir a Codex» y «Copiar configuración» para cualquier cliente MCP.',
        },
      ],
    },
  },
  chatgpt: {
    en: {
      name: 'ChatGPT',
      metaTitle: 'Fixnote Remote MCP for ChatGPT: Encrypted Notes Setup',
      description:
        'Connect your end-to-end encrypted Fixnote notes to ChatGPT via Remote MCP (mcp.fixnote.space). Zero-knowledge relay, OAuth, folder scopes, and Protected Fragments.',
      eyebrow: 'Remote MCP · ChatGPT',
      title: 'Connect your encrypted Fixnote notes to ChatGPT',
      intro:
        'Let ChatGPT search, read, and update your Fixnote notes without uploading your note database to OpenAI or keeping plain text on our servers. Remote MCP relays each request through your own open device.',
      facts:
        'Remote MCP (`https://mcp.fixnote.space/mcp`) · Fixnote Pro · OAuth 2.0 · Never deletes or renames',
      transport: 'Remote MCP over Streamable HTTP (`https://mcp.fixnote.space/mcp`)',
      plan: 'Fixnote Pro ($7/mo or $60/yr, 7-day trial)',
      requiresOpenApp:
        'Yes — one device with Fixnote desktop or `app.fixnote.space` open and Remote access turned on',
      maxAccess: 'Read only / Read & write (Remote MCP never deletes or renames anything)',
      steps: [
        {
          title: 'Turn on Remote access in Fixnote',
          text: 'Open Settings → Integrations → "Remote access (ChatGPT, Claude…)" in the desktop app or at app.fixnote.space and switch it on.',
        },
        {
          title: 'Add the custom connector in ChatGPT',
          text: 'In ChatGPT settings, add a new MCP connector pointing to `https://mcp.fixnote.space/mcp` and sign in with your Fixnote account over OAuth.',
        },
        {
          title: 'Pick folders and approve scopes',
          text: 'Review the permissions screen before clicking Allow. Use "Visible notes" and Protected Fragments in Fixnote to control exactly what ChatGPT can see.',
        },
      ],
      sections: [
        {
          title: 'How the zero-knowledge relay works',
          text: 'Because Fixnote notes are end-to-end encrypted with keys derived from your 12-word phrase, our relay server at `mcp.fixnote.space` cannot decrypt your database. When ChatGPT calls a tool, the relay forwards the request in memory to your open desktop or web app, your device decrypts and answers within your folder scope, and nothing is stored on the relay.',
        },
        {
          title: 'Strict safety guardrails for cloud AI',
          text: 'Remote MCP supports 14 tools (search, read, list, daily note, create, append, edit, rewrite, move, create folder, and Agent Skills) and intentionally omits delete and rename. Protected Fragments are stripped before any response leaves your device, and you can revoke ChatGPT’s token in one click under Settings → Integrations.',
        },
      ],
      faq: [
        {
          q: 'Why does Fixnote need to be open for ChatGPT Remote MCP?',
          a: 'Your notes are end-to-end encrypted and our server has no decryption keys. Only your own desktop app or open browser tab at app.fixnote.space can decrypt notes to answer ChatGPT.',
        },
        {
          q: 'Can ChatGPT delete my notes?',
          a: 'No. Remote MCP never exposes delete or rename tools, and any write can be undone from Fixnote’s AI activity log.',
        },
        {
          q: 'Does Remote MCP work with claude.ai too?',
          a: 'Yes. The exact same connector URL (`https://mcp.fixnote.space/mcp`) works in both ChatGPT and claude.ai.',
        },
      ],
    },
    es: {
      name: 'ChatGPT',
      metaTitle: 'MCP remoto de Fixnote para ChatGPT: notas cifradas',
      description:
        'Conecta tus notas cifradas de Fixnote a ChatGPT por MCP remoto (mcp.fixnote.space). Relay zero-knowledge, OAuth, límites por carpeta y Fragmentos protegidos.',
      eyebrow: 'MCP remoto · ChatGPT',
      title: 'Conecta tus notas cifradas de Fixnote a ChatGPT',
      intro:
        'Deja que ChatGPT busque, lea y añada notas en Fixnote sin subir tu base en texto plano ni a OpenAI ni a nuestros servidores. El MCP remoto reenvía cada petición a tu propio dispositivo abierto.',
      facts:
        'MCP remoto (`https://mcp.fixnote.space/mcp`) · Fixnote Pro · OAuth 2.0 · Nunca borra ni renombra',
      transport: 'MCP remoto por Streamable HTTP (`https://mcp.fixnote.space/mcp`)',
      plan: 'Fixnote Pro ($7/mes o $60/año, prueba de 7 días)',
      requiresOpenApp:
        'Sí — un dispositivo con Fixnote de escritorio o `app.fixnote.space` abierto y Acceso remoto activado',
      maxAccess: 'Solo lectura / Lectura y escritura (el MCP remoto nunca borra ni renombra)',
      steps: [
        {
          title: 'Activa el Acceso remoto en Fixnote',
          text: 'Abre Ajustes → Integraciones → «Acceso remoto (ChatGPT, Claude…)» en el escritorio o en app.fixnote.space y actívalo.',
        },
        {
          title: 'Añade el conector en ChatGPT',
          text: 'En los ajustes de ChatGPT, añade un conector MCP con la URL `https://mcp.fixnote.space/mcp` e inicia sesión con tu cuenta de Fixnote por OAuth.',
        },
        {
          title: 'Elige carpetas y confirma permisos',
          text: 'Revisa los permisos antes de aceptar y usa «Notas visibles» y Fragmentos protegidos en Fixnote para controlar qué puede ver ChatGPT.',
        },
      ],
      sections: [
        {
          title: 'Cómo funciona el relay zero-knowledge',
          text: 'Como tus notas están cifradas de extremo a extremo con tu frase de 12 palabras, `mcp.fixnote.space` no tiene claves ni puede leer nada. Cada consulta pasa en memoria a tu app abierta, tu dispositivo descifra dentro de tus carpetas permitidas y devuelve la respuesta sin guardar nada en el servidor.',
        },
        {
          title: 'Protección estricta para IA en la nube',
          text: 'El MCP remoto expone 14 herramientas (búsqueda, lectura, nota diaria, escritura y Agent Skills) y nunca incluye borrado ni renombrado. Los Fragmentos protegidos se enmascaran antes de salir de tu equipo y puedes revocar el acceso en un clic.',
        },
      ],
      faq: [
        {
          q: '¿Por qué debe estar abierto Fixnote para ChatGPT?',
          a: 'Porque el cifrado es de extremo a extremo y nuestro servidor no tiene las claves. Solo tu equipo o tu pestaña de app.fixnote.space puede descifrar las notas.',
        },
        {
          q: '¿Puede ChatGPT borrar mis notas?',
          a: 'No. El MCP remoto no ofrece herramientas de borrado ni renombrado, y cada cambio es reversible en el registro de IA.',
        },
        {
          q: '¿Sirve la misma URL para claude.ai?',
          a: 'Sí. `https://mcp.fixnote.space/mcp` funciona tanto en ChatGPT como en claude.ai.',
        },
      ],
    },
  },
}
