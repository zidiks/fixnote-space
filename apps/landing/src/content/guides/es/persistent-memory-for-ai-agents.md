---
label: "Memoria de agentes"
title: "Memoria persistente para agentes de IA"
metaTitle: "Memoria persistente para agentes de IA por MCP | Fixnote"
description: "Deja que un agente retome el proyecto en otra sesión. Guarda decisiones vigentes, resultados y dudas pendientes en notas editables de Fixnote."
intro: "Para retomar el trabajo de ayer, el agente necesita saber dónde buscar. Guarda la decisión vigente y la próxima comprobación en una nota de Fixnote que puedas consultar al cerrar el chat."
example: "Estado del proyecto · Importaciones de Atlas"
prompt: "Límite actual · 25 MB por archivo. Antes eran 10 MB.\nResultado · La importación de 24 MB ha funcionado.\nPendiente · ¿Qué pasa con un archivo de 25 MB exactos?"
faq:
  - q: "¿Se lee la nota automáticamente en cada sesión?"
    a: "La nota se conserva. La consulta depende del cliente y de tus instrucciones. Pide al agente que la lea al empezar cada tarea."
  - q: "¿Pueden dos agentes modificar la misma nota?"
    a: "Sí, si ambos tienen acceso de escritura. Para evitar cambios simultáneos, elige quién va a escribir y revisa sus propuestas."
---

## Separa los acuerdos de los resultados

La prueba de 24 MB dice algo útil sobre el importador. Queda por saber si admite un archivo de 25 MB exactos. Al dejar esa duda por escrito, otro agente puede preparar la prueba que falta sin repetir la anterior.

Usa un título estable como «Límites de importación de Atlas». Pide al agente que cite la regla vigente antes de empezar. Cuando cambie, sustituye la línea actual y pasa la anterior al historial con su fecha.

## Qué necesita saber el agente

Guarda los datos del producto en la nota. Si repites un procedimiento en varios proyectos, como comprobar los valores límite, puedes [usar el mismo Agent Skill en varios clientes](/es/blog/agent-skills-claude-cursor-codex/). Así, cuando cambie el límite solo tendrás que editar la nota del proyecto.

## Quién puede editar la nota

Empieza con acceso de lectura a la carpeta. Después de cada prueba, pide al agente que proponga una actualización y revisa el resultado. Si quieres programar tareas remotas, recuerda que Fixnote debe estar abierto en algún dispositivo.

[Crea una nota y pon a prueba la memoria en dos sesiones](/es/blog/give-ai-agents-persistent-memory/) o [elige una conexión MCP](/es/mcp/memory-server/).
