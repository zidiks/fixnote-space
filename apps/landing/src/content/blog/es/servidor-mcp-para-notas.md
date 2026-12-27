---
title: 'Cómo conectar tus notas a Claude, ChatGPT, Cursor y Codex con MCP'
metaTitle: 'Conectar tus notas a Claude, ChatGPT, Cursor y Codex'
description: 'Cómo conectar tus notas de Fixnote a Claude Desktop, Claude Code, Cursor, Codex, ChatGPT y claude.ai mediante MCP local o remoto, elegir permisos y limitar carpetas.'
date: 2026-10-03
updated: 2026-12-27
translationKey: mcp
faq:
  - q: '¿Hace falta Fixnote Pro para usar el servidor MCP?'
    a: 'Para clientes de escritorio, no. El MCP local para Claude Desktop, Claude Code, Cursor y Codex está incluido en el plan Free y no necesita cuenta ni internet. El MCP remoto (https://mcp.fixnote.space/mcp) para ChatGPT y claude.ai forma parte de Pro.'
  - q: '¿Funciona MCP en la versión web de Fixnote?'
    a: 'El MCP local solo funciona en escritorio (Windows y macOS). El MCP remoto para ChatGPT y claude.ai funciona tanto desde la app de escritorio como desde una pestaña abierta de app.fixnote.space con el acceso remoto activado (Pro).'
  - q: '¿Puede Claude borrar mis notas a través de MCP?'
    a: 'En MCP local, solo si el acceso está en «Completo». El MCP remoto nunca borra ni renombra notas ni carpetas. Todo lo borrado en local se puede recuperar en «Actividad de la IA», en Ajustes → IA.'
  - q: '¿Claude, ChatGPT o Cursor envían mis notas a su modelo?'
    a: 'Nuestros servidores nunca guardan el contenido de tus notas ni tus claves. Las notas permitidas que lea un cliente conectado por MCP local o remoto van al modelo de ese cliente según sus condiciones, así que abre solo las carpetas necesarias y protege los datos sensibles con Fragmentos protegidos.'
---

Quieres que Claude Desktop, ChatGPT, Cursor o Codex sepan qué decidiste en un proyecto y, de paso, que añadan a una nota lo que salió de una conversación. Fixnote incluye tanto un **servidor MCP local** (Free, en tu ordenador) como un **relay MCP remoto** (Pro, para ChatGPT y `claude.ai`). Aquí verás cómo funcionan ambos modos, qué permisos dar y cómo limitar al asistente a una sola carpeta de trabajo.

## MCP local frente a MCP remoto

| Cliente | Modo | Plan | ¿Necesita Fixnote abierto? | Acceso máximo |
|---|---|---|---|---|
| Claude Desktop, Claude Code, Cursor, Codex | MCP local (`fixnote-mcp`) | Free (sin cuenta) | No (lee la BD local) | Desactivado / Solo lectura / Lectura y escritura / Completo |
| ChatGPT, claude.ai y apps de IA web | MCP remoto (`https://mcp.fixnote.space/mcp`) | Pro | Sí (app de escritorio o pestaña `app.fixnote.space`) | Solo lectura / Lectura y escritura (no borra ni renombra) |

## Qué es MCP y qué hace el servidor de Fixnote

Model Context Protocol (MCP) es un estándar con el que las apps de IA conectan herramientas externas. Lo entienden Claude Desktop, Claude Code, ChatGPT, `claude.ai`, Cursor, Codex y otros clientes. Fixnote les ofrece sus herramientas de notas (las mismas que usa el asistente integrado) además de **Agent Skills** (`SKILL.md`, SEP-2640: `list_skills`, `get_skill` y `propose_skill_edit` mediante Outbox).

Con acceso de lectura, la app conectada busca notas, las lee junto con sus imágenes y archivos, consulta las notas recientes y la lista de carpetas, abre la nota del día y lee los Agent Skills autorizados. Con acceso de escritura, además crea notas, les añade texto y las edita, las mueve entre carpetas, crea carpetas, adjunta archivos y propone cambios a skills para que tú los apruebes. Para borrar notas y carpetas necesita acceso completo (solo MCP local). Los datos marcados como **Fragmentos protegidos** se ocultan antes de que MCP lea la nota.

## Dónde funciona el servidor

El **MCP local** viene con las apps de escritorio para Windows y macOS y está incluido en el plan Free. La app conectada lo inicia cuando lo necesita y lee la base de datos local de Fixnote en ese ordenador — sin internet ni cuenta, así que sigue funcionando en el modo «Solo en este dispositivo» ([Fixnote sin internet](/es/blog/app-de-notas-sin-internet/)).

El **MCP remoto** (`https://mcp.fixnote.space/mcp`) forma parte de Pro y conecta ChatGPT, `claude.ai` y otros clientes web desde cualquier dispositivo. El relay no guarda claves ni contenido de notas: reenvía cada petición en memoria a tu app de escritorio o a una pestaña abierta de `app.fixnote.space` con el acceso remoto activado, donde tu dispositivo descifra las notas y aplica el alcance de carpetas. Consulta todos los detalles en la [página de MCP](/es/features/mcp/).

Abre Fixnote al menos una vez en el ordenador para que exista la base de datos. Después de actualizar Fixnote, reinicia también la app conectada; el aviso de actualización te lo recuerda.

## Cómo conectarlo

Ve a Ajustes → Fixnote MCP y pulsa «Añadir a Claude Desktop», «Añadir a Cursor» o «Añadir a Codex». Fixnote escribe su configuración en el archivo de esa app y te dice cuál ha cambiado. Luego reinicia la app.

Para cualquier otro cliente MCP, pulsa «Copiar ajustes». Obtendrás un fragmento JSON corto con el comando que inicia el servidor; pégalo donde tu cliente guarde su lista de servidores MCP.

En un Mac, mueve primero Fixnote a Aplicaciones y ábrelo desde ahí. Si se ejecuta desde otra carpeta, Fixnote te pedirá que lo muevas, porque la ruta del servidor tiene que mantenerse igual.

## Niveles de acceso

| Acceso | Qué pueden hacer las apps conectadas |
|---|---|
| Desactivado | Nada |
| Solo lectura | Buscar y leer notas, ver sus imágenes y archivos. Es el nivel por defecto |
| Lectura y escritura | Crear y editar notas y carpetas, pero no borrarlas |
| Completo | Todo lo anterior y además borrar |

Cada cambio hecho por MCP aparece en «Actividad de la IA», en la misma sección de ajustes. Puedes deshacerlo mientras nadie haya editado la nota después, y las notas y carpetas borradas se recuperan desde ahí.

## Qué notas ve la app

Por defecto, la app conectada ve todas tus notas. En «Notas visibles», elige «Carpetas y notas elegidas» y marca las carpetas que quieras (las subcarpetas van incluidas) y las notas sueltas. Todo lo demás, para la app, no existe: la búsqueda no lo encuentra y, si lo pide directamente, recibe un «no encontrado». Las notas nuevas solo se pueden crear dentro de las carpetas elegidas.

Una imagen o un archivo de una nota solo está disponible si la app ve esa nota.

Crea una nota dentro de la carpeta elegida y otra fuera. Después, [comprueba qué notas puede leer el cliente por MCP](/es/mcp/memory-server/).

## Qué pedirle a Claude o a Cursor

Para [compartir la memoria del proyecto entre asistentes de IA](/es/ai-memory/), guarda una decisión en una nota y pide a otro asistente que la cite.

Con acceso de lectura, prueba algo como «Busca en mis notas qué decidimos sobre el diseño de la landing y conviértelo en una lista de tareas» o «¿Qué preguntas para el proveedor anoté la semana pasada?». Con acceso de escritura puedes pedir «Añade un resumen de esta conversación a la nota de hoy» o «Crea en la carpeta Proyecto una nota con el plan de lanzamiento».

En Cursor y Claude Code esto viene bien para las notas sobre tu código: decisiones de arquitectura, comandos que siempre se olvidan, lo que queda por terminar. La [página de MCP](/es/features/mcp/) reúne todo lo que hace el servidor.

Empieza con «Solo lectura» y una carpeta de notas de trabajo, y hazle a Claude una pregunta que solo tus notas puedan responder. Activa la escritura cuando veas cómo trata la app tu texto.
