---
title: 'Por qué el «91% menos de tokens» de Notion MCP engaña — y cuánto ahorra MCP de verdad'
metaTitle: 'Notion MCP «91% menos tokens» vs ahorro real semanal | Fixnote'
description: 'El 91% de Notion compara contra su propio JSON antiguo. Medimos 60 turnos reales sin Fixnote frente a Fixnote MCP: 23-41% menos coste con caché y hasta 52% menos contexto.'
date: 2026-12-03
updated: 2026-12-03
translationKey: mcp-token-benchmark
author: vladimir
faq:
  - q: '¿De dónde sale el «hasta un 91% menos de tokens» de Notion MCP?'
    a: 'La API REST antigua de Notion y los primeros conectores OpenAPI devolvían cada párrafo envuelto en JSON de bloques con IDs, fechas y metadatos. Pasar a Markdown reduce una lectura aislada en ~85-91%, pero eso mide una mejora frente a la propia API vieja de Notion, no frente a trabajar sin MCP.'
  - q: '¿Cuánto ahorra Fixnote MCP frente a trabajar con un agente sin Fixnote?'
    a: 'Medido el 3 de diciembre de 2026 con el tokenizador BPE o200k_base de OpenAI en una semana de 10 sesiones (60 turnos, 90% de descuento en caché, relación entrada:salida 1:4): entre un 22,7% y un 41,0% menos de coste con caché y entre un 27,3% y un 52,1% menos de contexto bruto en proyectos activos.'
  - q: '¿Cuándo cuesta MÁS usar Fixnote MCP que trabajar sin él?'
    a: 'En un proyecto diminuto con un AGENTS.md de 400 tokens y casi sin notas (+33,7% de coste semanal con caché), o en una consulta única sobre una nota corta de 200 palabras (178 tokens pegados a mano frente a 2.748 con Local MCP).'
  - q: '¿Cuántos tokens consume Fixnote MCP al arrancar una sesión?'
    a: '1.190 tokens en Local MCP en modo solo lectura por defecto (8 herramientas), 2.278 en escritura local (17 herramientas), 1.152 en Remote MCP en solo lectura (7 herramientas) y 1.969 en escritura remota (14 herramientas).'
---

La página de Notion MCP promete «hasta un 91% menos de tokens». La cifra impresiona hasta que miras contra qué compara: **contra la propia API antigua de bloques JSON de Notion**, donde cada párrafo viene envuelto en IDs, fechas y metadatos. Pasar de JSON inflado a Markdown ahorra un 85–91% en una sola lectura, pero eso solo demuestra lo pesada que era su API vieja.

Quien trabaja hoy con Codex, Cursor, Claude o ChatGPT sin un MCP de notas no pega JSON crudo de Notion en el chat. Guarda reglas en `AGENTS.md`, pega notas o transcripciones en cada chat nuevo, reescribe planes largos y sube capturas de pantalla a modelos de visión.

El 3 de diciembre de 2026 ejecutamos un benchmark reproducible de 60 turnos semanales (tokenizador BPE `o200k_base` de OpenAI, 90% de descuento por caché y precio entrada:salida 1:4) comparando **trabajar sin Fixnote frente a trabajar con Fixnote MCP**. El ahorro real en proyectos activos: **entre un 23% y un 41% menos de coste con caché** y **entre un 27% y un 52% menos de contexto bruto**.

## 1. Por qué el «91% menos de tokens» no refleja una semana real

Los benchmarks aislados de JSON frente a Markdown ocultan tres realidades de tu factura:

1. **Nadie pega bloques JSON en el chat.** Convertir una especificación de 1.600 palabras de JSON estilo Notion (27.636 tokens) a Markdown de Fixnote (4.275 tokens) da **-84,5%** (y **-97,0%** buscando fragmentos frente a ocho páginas JSON). Es una mejora de formato, no un ahorro frente a tu flujo real.
2. **Todo servidor MCP cobra un coste de arranque.** Antes de tu primer mensaje, el modelo carga `tools/list` y las instrucciones. Los conectores OpenAPI clásicos gastan 12.000–21.000 tokens al inicio. Fixnote filtra `tools/list` según tu nivel de acceso (`solo lectura` por defecto): **1.190 tokens** en local (8 herramientas) y **1.152** en remoto (7 herramientas), o **2.278 / 1.969 tokens** con escritura activada.
3. **La caché de prompts cambia el cálculo.** Las API modernas descuentan alrededor de un 90% en prefijos repetidos, mientras que los tokens de salida cuestan unas cuatro veces más que los de entrada.

## 2. Ahorro real: agente sin Fixnote frente a agente con Fixnote MCP

Simulamos una semana laboral de 10 sesiones (6 turnos cada una, 60 turnos en total): tres correcciones rápidas que no tocan notas, tres sesiones de producto/hoja de ruta, dos tareas con skills, una depuración con tres capturas y un traspaso de ChatGPT a Codex.

**Sin Fixnote:** ocho instrucciones de equipo (~4.236 tokens) fijas en `AGENTS.md` en cada chat; decisiones y chats de ChatGPT pegados a mano; reescritura completa del plan al marcar tareas; tres capturas 1280×900 enviadas a visión.

**Con Fixnote MCP:** una sola línea en `AGENTS.md` apuntando a `list_skills`; el agente recupera solo párrafos relevantes con `search_notes`, carga un skill bajo demanda con `get_skill`, edita líneas puntuales con `edit_note` y lee el OCR local integrado en `get_note`.

| Configuración semanal (10 sesiones / 60 turnos) | Entrada bruta | Entrada con caché | Salida | Coste (90% caché) | Ahorro frente a sin Fixnote |
|---|---:|---:|---:|---:|---:|
| Sin Fixnote (`AGENTS.md` + pegado + visión) | 370.789 | 90.000 | 16.183 | 154.733 uds. | base |
| Con Fixnote Local MCP (escritura, 17 herramientas) | 269.412 | 66.460 | 13.281 | 119.587 uds. | **-22,7%** (-27,3% contexto) |
| Con Fixnote Remote MCP (escritura, 14 herramientas) | 250.872 | 61.826 | 13.281 | 114.951 uds. | **-25,7%** (-32,3% contexto) |
| Con Fixnote Local MCP (solo lectura, 8 herramientas) | 204.132 | 50.142 | 13.281 | 103.267 uds. | **-33,3%** (-44,9% contexto) |

## 3. De dónde sale exactamente ese 23%–41% de ahorro

Cuatro hábitos diarios desperdician tokens cuando trabajas sin Fixnote MCP:

| Hábito diario sin Fixnote | Qué hace Fixnote MCP en su lugar | Diferencia medida (`o200k_base`) |
|---|---|---|
| Reescribir un plan de 2.400 palabras para cambiar un párrafo | Parche exacto con `edit_note` (`find`/`replace`) | **98 vs 4.457 tokens de salida (-97,8% salida, -78,4% coste ponderado)** |
| Enviar capturas 1280×900 de errores o facturas a visión | OCR local (Tesseract) incluido dentro de `get_note` | **160 vs 1.127 OpenAI / 1.558 Claude (-85,8% / -89,7%)** |
| Llevar los 8 skills del equipo en `AGENTS.md` en cada chat | Catálogo `list_skills` + 1 `get_skill` solo si hace falta | **966 vs 4.236 tokens (-77,2%)** |
| Pegar una carpeta de 12 notas o un hilo de ChatGPT al empezar | Fragmentos exactos con `search_notes` (1.er turno con arranque) | **3.422 vs 8.492 tokens (-59,7%)** |

Solo en la sesión de depuración con tres capturas, el contexto pico cayó un **44,4%** y el coste con caché un **35,8%**. En el traspaso de ChatGPT a Codex, la entrada bruta bajó un **36,8%** y el coste con caché un **24,3%**.

## 4. Cuándo Fixnote MCP NO ahorra (punto de equilibrio)

| Perfil de proyecto | Contexto bruto | Coste con caché | Resultado |
|---|---:|---:|---|
| 1. Proyecto diminuto (`AGENTS.md` 400 tokens, sin pegados) | +85,9% | **+33,7%** | Más barato sin MCP |
| 2. App individual pequeña (3 skills, pocas notas) | +14,8% | **-0,9%** | Punto de equilibrio |
| 3. Producto activo (8 skills, 35+ notas, capturas) | -27,3% | **-22,7%** | Ahorro claro |
| 4. Equipo grande (15 skills, traspasos largos) | -52,1% | **-41,0%** | Ahorro alto |

En un chat de un turno sobre una nota corta de 200 palabras ocurre lo mismo: pegarla a mano cuesta **178 tokens**, frente a **2.748 tokens** pasando por Local MCP.

## Límites actuales

- **La búsqueda de Local MCP hoy es por palabras clave.** El asistente integrado combina búsqueda semántica y texto completo, mientras que el binario local `fixnote-mcp` usa SQLite FTS5 con lematización y transliteración; el índice vectorial local para `apps/mcp` está en nuestra hoja de ruta.
- **Aún no hay app nativa móvil.** En teléfonos se abre en el navegador; Local MCP es gratis en Windows y macOS sin cuenta, y Remote MCP (`mcp.fixnote.space`) va incluido en Pro con descifrado en tu propio dispositivo.

Prueba el [servidor MCP de Fixnote](/es/features/mcp/) gratis en escritorio en modo solo lectura sobre una carpeta, o sigue la guía para [conectar tus notas a Claude, ChatGPT, Cursor y Codex](/es/blog/servidor-mcp-para-notas/).
