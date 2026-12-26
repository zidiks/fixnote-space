---
title: 'Agent Skills (SKILL.md) para tus flujos con IA'
metaTitle: 'Agent Skills (SKILL.md) con MCP y Outbox | Fixnote'
description: 'Guarda guías SKILL.md reutilizables en Fixnote, compártelas con Claude, Cursor y ChatGPT por MCP (SEP-2640) y aprueba cambios en el Outbox.'
eyebrow: Agent Skills
intro: 'Las notas guardan hechos y decisiones; los Agent Skills guardan procedimientos repetibles. Mantén archivos SKILL.md versionados dentro de tus carpetas cifradas de Fixnote para que Claude, Cursor, Codex y ChatGPT sigan tus pasos exactos sin repetir prompts.'
card:
  title: Agent Skills (SKILL.md)
  text: Procedimientos reutilizables para agentes de IA vía MCP con aprobación en Outbox.
problem: 'Explicas el mismo checklist de lanzamiento, guía de revisión de código o estilo editorial una y otra vez. Guardar instrucciones repartidas en repositorios o ajustes de cada chat se rompe en cuanto cambias de cliente.'
stepsTitle: Cómo funciona
steps:
  - title: Crea un skill en una carpeta
    text: 'Escribe una nota SKILL.md en una carpeta de proyecto o en la raíz. Los skills se heredan hacia abajo, así cada proyecto combina reglas propias y globales.'
  - title: Expón los skills por MCP
    text: 'Los clientes conectados descubren tus guías con list_skills y get_skill (o SEP-2640 skills/list y resources/read), tanto en MCP local como en MCP remoto.'
  - title: Revisa propuestas en el Outbox
    text: 'Un agente nunca sobrescribe un skill en silencio. Si detecta un paso faltante, llama a propose_skill_edit y el cambio queda en el Outbox de Fixnote esperando tu aprobación.'
privacy: 'Los skills se guardan en tu base cifrada local y se sincronizan con cifrado de extremo a extremo en Pro. El MCP local los lee directamente en tu equipo; el MCP remoto los reenvía desde tu dispositivo abierto sin almacenar texto plano en el servidor.'
faq:
  - q: '¿En qué se diferencia una nota de un Agent Skill?'
    a: 'Una nota guarda contexto de proyecto, reuniones o borradores. Un Agent Skill es un archivo SKILL.md estructurado con slug, descripción y versión que los clientes MCP cargan cuando coincide con la tarea.'
  - q: '¿Puede un agente de IA modificar mis skills directamente?'
    a: 'No. Los agentes solo tienen propose_skill_edit, que crea una propuesta pendiente en el Outbox de Fixnote. El skill activo solo cambia cuando revisas el diff y lo apruebas.'
  - q: '¿Fixnote sincroniza skills con .agents/skills en disco?'
    a: 'Sí. Puedes mantener los skills en Fixnote y sincronizarlos o exportarlos a carpetas .agents/skills de tus proyectos para que los agentes CLI y de escritorio lean exactamente las mismas reglas.'
  - q: '¿Los Agent Skills requieren Fixnote Pro?'
    a: 'Crear skills y servirlos por MCP local a Claude Desktop, Claude Code, Cursor y Codex es parte del plan gratuito. Sincronizarlos entre dispositivos y usarlos por MCP remoto en ChatGPT o claude.ai requiere Pro.'
---

## Un solo manual para todos tus clientes de IA

[Valida tu SKILL.md](/es/tools/skill-linter/) para detectar errores de formato antes de importar el archivo.

La mayoría de los equipos combinan varios asistentes: Claude Code o Cursor en el editor, Claude Desktop para planificar y ChatGPT o claude.ai para investigar. En lugar de copiar instrucciones en cuatro paneles distintos, guarda cada procedimiento una sola vez en Fixnote como `SKILL.md`.

Fixnote implementa la extensión MCP de Skills (**SEP-2640**: `skills/list`, `skills/get`, `resources/read`) junto con las herramientas estándar (`list_skills`, `get_skill`, `propose_skill_edit`). Así cualquier cliente MCP puede descubrir tus skills y cargar las instrucciones exactas bajo demanda.

## Herencia y límites por carpeta

Los skills respetan tu árbol de carpetas. Un skill en la raíz aplica en todo el espacio; uno dentro de `Trabajo / Lanzamiento` aplica solo a ese proyecto. Como los [límites por carpeta de MCP](/es/features/mcp/) también cubren los skills, un agente restringido a una carpeta solo ve los skills de esa carpeta.

## Aprendizaje seguro con el Outbox

Los procesos cambian cuando se actualiza un comando o un checklist. Si un agente encuentra un paso desactualizado, propone el cambio mediante `propose_skill_edit` con un motivo y el Markdown sugerido. Esa propuesta no toca el skill activo: queda en el Outbox hasta que revises el diff y decidas aplicarlo o descartarlo.

## Cuándo conviene otra herramienta

Si tu equipo de ingeniería ya gestiona todas las instrucciones de agentes dentro de pull requests en Git con CI y no comparte procedimientos con perfiles no técnicos, mantener `SKILL.md` en el propio repositorio es más directo. Fixnote encaja cuando necesitas manuales cifrados disponibles en escritorio, web y asistentes en la nube.
