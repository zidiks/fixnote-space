---
label: "Servidor MCP de memoria"
title: "Un servidor MCP de memoria para tus notas"
metaTitle: "Servidor MCP de memoria local y remota | Fixnote"
description: "Compara MCP local por stdio y el acceso remoto en Fixnote. Conecta agentes de escritorio o asistentes web, elige carpetas y prueba los permisos."
intro: "El servidor MCP de Fixnote permite buscar y leer notas del proyecto cuando el asistente las solicita. Elige la conexión según dónde se ejecute el cliente y empieza con una prueba pequeña."
example: "Prueba de solo lectura"
prompt: "Busca «Lanzamiento de Atlas» en Fixnote. Devuelve el título y la primera línea. Si falla el acceso, dime qué petición ha fallado."
faq:
  - q: "¿Sigue funcionando el acceso remoto al cerrar Fixnote?"
    a: "Necesitas al menos un dispositivo conectado con Fixnote abierto y Relay activado."
  - q: "¿El servidor de memoria es un modelo de IA?"
    a: "No. El servidor proporciona herramientas para buscar y consultar datos. El modelo del cliente interpreta el texto que recibe."
---

## Un cliente de escritorio en el mismo equipo

Elige **MCP local (stdio)** para Claude Desktop, Cursor o [Codex](/es/mcp/codex/). El cliente inicia un proceso que consulta la base de datos local. El plan gratuito incluye esta conexión y puedes cerrar la ventana de Fixnote. El cliente de IA podría necesitar internet.

Usa el botón del cliente en **Ajustes → Fixnote MCP**. Si tu cliente admite servidores locales y no tiene botón propio, pulsa **Copiar ajustes** y sigue sus instrucciones.

## Una aplicación web en otro dispositivo

Para [ChatGPT o Claude en la web](/es/ai-memory/shared-memory-chatgpt-claude/), activa **Relay** en Fixnote Pro y autoriza la conexión remota. La dirección es `https://mcp.fixnote.space/mcp`. Mantén Fixnote abierto en un dispositivo conectado. Las peticiones y respuestas pasan por Relay y pueden incluir texto de tus notas.

## Comprueba los permisos

Elige **Solo lectura** y selecciona una carpeta de prueba. Crea dos notas sin información privada y con títulos distintos, una dentro y otra fuera de la carpeta. El cliente solo debería encontrar la primera. Si aparecen las dos, revisa las notas visibles y las subcarpetas.

El permiso de escritura es opcional. Puedes revisar los cambios en el registro de IA. Los clientes remotos no pueden borrar notas. [Consulta los permisos de MCP](/es/features/mcp/) o [elige qué quieres que recuerden los agentes](/es/ai-memory/).
