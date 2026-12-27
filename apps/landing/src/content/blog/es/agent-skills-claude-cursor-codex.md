---
title: "Cómo usar los mismos Agent Skills en Claude, Cursor y Codex"
metaTitle: "Cómo usar Agent Skills en Claude, Cursor y Codex | Fixnote"
description: "Importa un SKILL.md en Fixnote, cárgalo por MCP desde Claude Desktop, Cursor y Codex y compara tres revisiones del mismo anuncio de lanzamiento."
date: 2026-12-27
translationKey: agent-skills-claude-cursor-codex
faq:
  - q: "¿Se ejecuta el skill de forma automática?"
    a: "Depende del cliente. Pide que cargue el skill y comprueba la versión en el resultado de la herramienta."
  - q: "¿Necesito tres copias de SKILL.md?"
    a: "No. Los tres clientes pueden consultar el mismo skill en Fixnote por MCP. Comprueba si hay instrucciones distintas en el repositorio."
---

Guarda un SKILL.md en Fixnote y pide a Claude Desktop, Cursor y Codex que lo lean por MCP. Podrás comprobar la versión que ha usado cada uno y comparar las respuestas con un mismo ejemplo.

Para continuar un proyecto en otro chat, prueba [Project Handoff de la colección de skills gratuitos](/es/skills/#project-handoff). Resume tus decisiones y el siguiente paso en un solo mensaje.

Imagina un anuncio que promete exportar archivos en Windows y macOS. Solo tienes una prueba superada en Windows. Los tres clientes deberían detectar que falta comprobar macOS.

## 1. Guarda un skill sencillo

Guarda el texto siguiente como `SKILL.md`. En Fixnote, abre **Skills → Importar SKILL.md**. Comprueba que se llame `release-check`. Si las instrucciones solo sirven para Atlas, elige la carpeta de ese proyecto.

```markdown
---
name: release-check
description: Revisar un anuncio con los resultados de las pruebas.
---

1. Cita cada afirmación sobre una función publicada.
2. Busca un resultado que la respalde en las pruebas adjuntas.
3. Marca las afirmaciones sin respaldo como «Faltan pruebas».
4. Devuelve una tabla con Afirmación, Prueba y Veredicto.
5. Conserva el borrador original.
```

[Comprueba tu SKILL.md en el navegador](/es/tools/skill-linter/) antes de importarlo. Guarda el procedimiento en el skill. Los resultados de esta semana pueden ir en la tarea o en una [nota del proyecto](/es/ai-memory/persistent-memory-for-ai-agents/).

## 2. Conecta los tres clientes

Abre **Ajustes → Fixnote MCP** en el ordenador. Deja visible Atlas y pulsa **Añadir a Claude Desktop**, **Añadir a Cursor** y **Añadir a Codex**. Reinicia las tres aplicaciones. El plan gratuito incluye la conexión local. [Revisa los permisos de MCP](/es/features/mcp/) antes de dar acceso.

Abre un chat nuevo en cada cliente y haz la misma petición.

> Usa list_skills de Fixnote para Atlas. Busca release-check, indica la versión y cárgalo con get_skill. Si falla la lectura, detente sin inventar una lista de revisión.

Mira el resultado de la herramienta. Si falta el skill, revisa la carpeta elegida y comprueba que las herramientas de Fixnote estén activadas en el cliente. También puede haber instrucciones incompatibles en un archivo antiguo del repositorio.

## 3. Revisa el mismo anuncio tres veces

Pega este ejemplo en los tres chats.

> Aplica release-check. Borrador — «La exportación de CSV funciona en Windows y macOS». Prueba — «Windows 11, exportación de CSV correcta». No hay más resultados.

Cada revisión debería distinguir las dos plataformas, citar la prueba de Windows y marcar macOS como pendiente. Compara los veredictos. Pueden expresarse con palabras distintas. La falta de pruebas impide dar la promesa por buena, pero tampoco demuestra que falle la exportación.

## 4. Actualiza la lista una sola vez

Pide a uno de los clientes que use `propose_skill_edit` para proponer una fila por sistema operativo. Revisa los cambios en **Skills → Propuestas**. Aprueba solo la modificación que pediste. Carga de nuevo el skill en chats nuevos y comprueba que los tres clientes lean la nueva versión.

[Configura Codex en tu equipo](/es/mcp/codex/) o [compara MCP local y remoto](/es/mcp/memory-server/).
