---
title: '¿Cuántos tokens ahorra de verdad un servidor MCP de notas?'
metaTitle: 'Benchmark de tokens MCP: ahorro real de contexto | Fixnote'
description: 'Medimos Fixnote MCP con o200k_base en una semana de 60 turnos: 1.152 tokens al iniciar en solo lectura, 23-41% menos coste con caché y dónde MCP cuesta más.'
date: 2026-12-03
updated: 2026-12-03
translationKey: mcp-token-benchmark
author: vladimir
faq:
  - q: '¿Cuántos tokens consume Fixnote MCP al iniciar una sesión?'
    a: 'Medido el 3 de diciembre de 2026 con o200k_base (GPT-4o, GPT-5, Codex): 1.190 tokens en Local MCP en modo solo lectura por defecto (8 herramientas), 2.278 en escritura (17 herramientas), 1.152 en Remote MCP en solo lectura (7 herramientas) y 1.969 en Remote escritura (14 herramientas).'
  - q: '¿Fixnote MCP sigue ahorrando tokens cuando hay caché de prompts?'
    a: 'Sí, a partir de un proyecto con notas o varias instrucciones. En nuestra simulación semanal de 10 sesiones y 60 turnos con 90% de descuento en caché y relación de precio entrada:salida 1:4, Local MCP redujo el coste con caché en un 22,7% en escritura, un 33,3% en solo lectura y hasta un 41,0% en un espacio de trabajo con 15 skills.'
  - q: '¿Cuándo cuesta MÁS tokens usar un servidor MCP que copiar y pegar?'
    a: 'En un proyecto muy pequeño con un AGENTS.md de 400 tokens y casi sin notas (+33,7% de coste semanal con caché), o en un chat de un solo turno sobre una nota corta de 200 palabras (178 tokens pegados a mano frente a 2.748 con MCP local).'
  - q: '¿Cómo mantiene Fixnote pequeñas las respuestas de MCP?'
    a: 'Fixnote filtra tools/list según tu nivel de acceso actual, devuelve Markdown limpio en lugar de JSON anidado de bloques, entrega fragmentos relevantes en la búsqueda, edita párrafos exactos con edit_note, carga Agent Skills bajo demanda e incluye el texto OCR local dentro de get_note.'
---

Cuando ves afirmaciones como «hasta un 91% menos de tokens» en páginas de servidores MCP, conviene comprobar qué pasa en una semana real de trabajo con un agente. El 3 de diciembre de 2026 ejecutamos dos benchmarks sintéticos reproducibles contra los servidores Local y Remote MCP de Fixnote usando el tokenizador BPE `o200k_base` (GPT-4o, GPT-5 y Codex).

La respuesta corta: en una semana realista de 10 sesiones (60 turnos) con un 90% de descuento por caché de prompts, Fixnote MCP reduce el contexto bruto de entrada entre un **27% y un 52%** y el coste ajustado con caché entre un **23% y un 41%** en un proyecto activo. En un proyecto pequeño o con una sola nota corta, copiar y pegar sigue siendo más barato.

## Qué consume tokens al conectar un servidor MCP

Cada servidor MCP cobra un «impuesto de contexto» antes de escribir la primera frase: los esquemas JSON de `tools/list` más las instrucciones del servidor. Muchos conectores generados desde OpenAPI vuelcan decenas de endpoints y consumen entre 12.000 y 21.000 tokens solo al arrancar.

Fixnote filtra `tools/list` de forma dinámica según tu ajuste `mcp.access` (desactivado, solo lectura, escritura o completo). Solo lectura viene activado por defecto, así que los esquemas de escritura y borrado no entran en la ventana de contexto hasta que tú lo permitas.

| Servidor y nivel de acceso | Herramientas | Esquemas (`o200k`) | Instrucciones | Tokens totales al inicio |
|---|---:|---:|---:|---:|
| Fixnote Local MCP (solo lectura, por defecto) | 8 | 908 | 282 | **1.190** |
| Fixnote Local MCP (escritura) | 17 | 1.996 | 282 | **2.278** |
| Fixnote Local MCP (completo) | 19 | 2.190 | 282 | **2.472** |
| Fixnote Remote MCP (solo lectura, por defecto) | 7 | 790 | 362 | **1.152** |
| Fixnote Remote MCP (escritura, máx. remoto) | 14 | 1.607 | 362 | **1.969** |

Filtrar `tools/list` por nivel de acceso reduce el arranque de Local MCP en un **51,9%** en solo lectura (y un **41,5%** en Remote MCP), manteniendo la verificación de permisos en cada llamada.

## Una semana real: agente sin Fixnote frente a agente con Fixnote MCP

Medir una llamada aislada esconde dos factores reales: el historial crece en cada turno y las API modernas aplican alrededor de un 90% de descuento a los prefijos en caché.

Simulamos una semana de 10 sesiones (6 turnos cada una, 60 turnos en total) con un 90% de descuento de caché y una proporción de precio entrada:salida de 1:4. La base («Sin Fixnote») guarda ocho skills de flujo de trabajo (~4.236 tokens) en un `AGENTS.md` estático, pega decisiones pasadas o transcripciones de ChatGPT en cada chat nuevo, reescribe un documento largo al marcar tareas y envía tres capturas de pantalla a visión.

| Configuración semanal (10 sesiones / 60 turnos) | Entrada bruta | Entrada con caché | Salida | Coste (90% caché) | Ahorro |
|---|---:|---:|---:|---:|---:|
| Sin Fixnote (`AGENTS.md` + pegado + visión) | 370.789 | 90.000 | 16.183 | 154.733 uds. | base |
| Con Fixnote Local MCP (escritura, 17 herramientas) | 269.412 | 66.460 | 13.281 | 119.587 uds. | **-22,7%** |
| Con Fixnote Remote MCP (escritura, 14 herramientas) | 250.872 | 61.826 | 13.281 | 114.951 uds. | **-25,7%** |
| Con Fixnote Local MCP (solo lectura, 8 herramientas) | 204.132 | 50.142 | 13.281 | 103.267 uds. | **-33,3%** |

Incluso en las tres sesiones rápidas de corrección de errores donde el agente no consultó ninguna nota, Fixnote Local MCP gastó un **13,8% menos con caché** porque sus esquemas pesaban menos que arrastrar ocho skills fijos en `AGENTS.md`.

## Cinco puntos concretos de ahorro

En tareas aisladas sobre una biblioteca sintética de 60 notas (en inglés y ruso), ocho Agent Skills y una nota con captura y OCR local:

| Tarea | Base | Fixnote MCP | Ahorro |
|---|---:|---:|---:|
| Leer una especificación larga (Markdown vs JSON de bloques) | 27.636 (JSON) | 4.275 (`get_note`) | **-84,5%** |
| Buscar en 60 notas vs pegar carpeta de 12 (1.er turno con arranque) | 8.492 (carpeta) | 3.422 (arranque + `search_notes`) | **-59,7%** |
| Editar un párrafo en una nota de 2.400 palabras (tokens de salida) | 4.457 (`update_note`) | 98 (`edit_note`) | **-97,8%** |
| Cargar un Agent Skill de ocho disponibles | 4.236 (todos en prompt) | 966 (`list_skills` + `get_skill`) | **-77,2%** |
| Leer una factura en captura 1280×900 (OCR local vs Visión) | 1.127 OpenAI / 1.558 Claude | 160 (`get_note` con OCR) | **-85,8% / -89,7%** |

Las dos mayores ganancias prácticas vienen de `edit_note` (recorta un **97,8%** los tokens de salida, los más caros, bajando el coste ponderado de la edición un **78,4%**) y del OCR local en el dispositivo, que evita enviar imágenes a modelos de visión y redujo el contexto pico de la sesión de depuración en un **44,4%**.

## Cuándo MCP NO ahorra tokens (punto de equilibrio)

Probamos la misma semana de 60 turnos en cuatro tamaños de proyecto:

| Perfil de proyecto | Entrada bruta | Coste con caché | Resultado |
|---|---:|---:|---|
| 1. Proyecto muy pequeño (`AGENTS.md` de 400 tokens, sin pegados) | +85,9% | **+33,7%** | Más barato sin MCP |
| 2. App individual pequeña (3 skills, pocas notas) | +14,8% | **-0,9%** | Punto de equilibrio |
| 3. Producto activo (8 skills, 35+ notas, capturas) | -27,3% | **-22,7%** | Ahorro claro |
| 4. Equipo grande (15 skills, documentos largos) | -52,1% | **-41,0%** | Ahorro alto |

Lo mismo ocurre en una consulta puntual sobre una nota corta de 200 palabras: pegarla a mano cuesta **178 tokens**, frente a **2.748 tokens** pasando por Local MCP.

## Límites actuales que conviene saber

- **La búsqueda de Local MCP hoy funciona por palabras clave.** El asistente integrado de Fixnote combina búsqueda semántica y texto completo, mientras que el binario local `fixnote-mcp` usa SQLite FTS5 con lematización y transliteración. Si una consulta no coincide con las palabras exactas, el agente puede hacer dos búsquedas en vez de una; añadir el índice vectorial local a `apps/mcp` está en nuestra hoja de ruta.
- **Aún no hay app nativa móvil.** En teléfonos Fixnote se usa como aplicación web en el navegador; Local MCP funciona gratis en escritorio (Windows y macOS, sin cuenta) y Remote MCP (`mcp.fixnote.space`) forma parte de Pro con cifrado de extremo a extremo en tu dispositivo.

Puedes probar el [servidor MCP de Fixnote](/es/features/mcp/) gratis en escritorio en modo solo lectura sobre una sola carpeta, o seguir la guía paso a paso para [conectar tus notas a Claude, ChatGPT, Cursor y Codex](/es/blog/servidor-mcp-para-notas/).
