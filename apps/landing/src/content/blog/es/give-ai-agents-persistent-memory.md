---
title: "Cómo dar memoria persistente a los agentes de IA"
metaTitle: "Cómo dar memoria persistente a los agentes de IA con MCP"
description: "Crea una nota de proyecto, indica al agente cuándo leerla y comprueba en otra sesión si distingue una regla vigente de un límite antiguo."
date: 2026-12-27
translationKey: give-ai-agents-persistent-memory
faq:
  - q: "¿Hace falta una base de datos vectorial?"
    a: "Para esta prueba basta con una carpeta, una nota con título y un cliente MCP que pueda buscar y leer notas."
  - q: "¿Qué hago si el agente no encuentra la nota?"
    a: "Pídele que se detenga y diga qué falta. Comprueba la conexión, los permisos de la carpeta y el título antes de continuar."
---

Para dar memoria persistente a un agente, guarda el estado del proyecto fuera del chat e indica cuándo debe consultarlo. Empieza con una nota, una instrucción de lectura y una prueba en otra sesión.

Imagina que antes se podían importar archivos de hasta 10 MB. El equipo subió el límite a 25 MB y la última prueba se hizo con 24 MB. El siguiente agente tiene que saber qué significa cada cifra.

## Escribe una ficha que puedas revisar

Crea en Fixnote la carpeta Atlas y añade una nota titulada **Límites de importación**. Puedes usar esta plantilla.

> Regla vigente — Admitir archivos de hasta 25 MB inclusive.\
> Último resultado — Se importó correctamente un archivo de 24 MB.\
> Próxima prueba — Probar 25 MB y un byte más del límite.\
> Historial — El antiguo límite de 10 MB dejó de aplicarse.

Aclara las unidades. Para automatizar la prueba, comprueba si el producto cuenta 1.000.000 o 1.048.576 bytes por unidad. Si la especificación no lo indica, conviene que el agente pregunte.

## Indica cuándo leer la nota

[Conecta un cliente local o activa Relay](/es/mcp/memory-server/). Dale acceso de lectura a Atlas. Guarda esta petición en las instrucciones del proyecto o pégala al comenzar cada sesión.

> Antes de proponer cambios en el importador, lee «Límites de importación» de la carpeta Atlas en Fixnote. Cita la regla vigente. Separa los resultados observados de las pruebas pendientes. Si falta la nota o contradice la especificación, detente y avísame.

Pide las dos pruebas siguientes. Deberían cubrir el límite exacto y el primer byte que lo supera. Comprueba que se haya llamado a la herramienta de Fixnote.

## Pon a prueba la memoria

Cambia el límite actual a 30 MB. Pasa los 25 MB al historial y actualiza la próxima prueba. Conserva el resultado de 24 MB. Abre otra sesión y repite la petición sin mencionar cifras.

| Respuesta | Qué comprobar |
|---|---|
| 30 MB y 24 MB como último resultado | El agente encontró la revisión y conservó el resultado. |
| 25 MB | Busca una versión anterior o una nota duplicada en el resultado de la consulta. |
| 24 MB | Pregunta qué línea define la regla. |
| Una cifra exacta de bytes sin definir la unidad | Aclara la unidad antes de que escriba la prueba. |

## Mantén la nota al día

Al terminar la sesión, pide una propuesta para actualizar solo el resultado y la próxima prueba. Guarda los resultados que puedas comprobar. Si has dado permiso de escritura, revisa el cambio en el registro de IA. Mantén las credenciales fuera de la carpeta visible.

[Consulta cómo organizar la memoria del proyecto](/es/ai-memory/persistent-memory-for-ai-agents/) o [convierte la prueba en una habilidad reutilizable](/es/blog/agent-skills-claude-cursor-codex/).
