---
label: "Codex"
title: "Conecta Codex a tus notas por MCP"
metaTitle: "Cómo conectar Codex por MCP a tus notas | Fixnote"
description: "Añade el servidor MCP de Fixnote a Codex en Windows o Mac. Limita el acceso a una carpeta y comprueba que Codex puede consultar una decisión del proyecto."
intro: "Deja que Codex consulte una decisión antes de tocar el código. El servidor MCP local lee las notas en tu equipo. Está incluido en el plan gratuito y funciona sin cuenta de Fixnote."
example: "Primera petición en Codex"
prompt: "Busca «Exportación de Atlas» en Fixnote. Cita la codificación acordada y el título de la nota. Localiza la prueba correspondiente en este repositorio. Deja los archivos intactos."
faq:
  - q: "¿Sirve para un entorno de Codex en la nube?"
    a: "Esta configuración registra un servidor en tu equipo. Un entorno en la nube no puede iniciar ese proceso local."
  - q: "¿Con «Solo lectura» puede editar el código?"
    a: "Ese permiso solo afecta a Fixnote. El repositorio y la terminal tienen sus propios permisos."
---

## Configura el servidor local

1. [Instala Fixnote](/es/download/) en el mismo PC o Mac que usas para Codex. En macOS, mueve Fixnote a Aplicaciones antes de abrirlo.
2. Crea la carpeta Atlas y una nota titulada «Exportación de Atlas». Escribe «Exportar CSV en UTF-8» y añade debajo una palabra de prueba que solo tú conozcas.
3. En **Ajustes → Fixnote MCP**, elige **Solo lectura**. En **Notas visibles**, selecciona **Carpetas y notas elegidas** y marca Atlas. Se incluyen sus subcarpetas.
4. Pulsa **Añadir a Codex**. Reinicia Codex y abre el proyecto.

## Comprueba el acceso antes de editar

Usa la petición de arriba. Luego pregunta por la palabra de prueba sin escribirla en el chat. Es fácil adivinar la codificación de un CSV. Acertar la palabra y ver una consulta a Fixnote te da una prueba más fiable.

Si faltan las herramientas, comprueba que has reiniciado el cliente local en el mismo equipo. Si aparecen pero falta la nota, revisa el título y la carpeta elegida. Aunque guardes las notas en tu dispositivo, el proveedor del modelo puede recibir el texto consultado.

## Repite la misma revisión en otros clientes

[Usa una lista de revisión en Claude, Cursor y Codex](/es/blog/agent-skills-claude-cursor-codex/) o [compara las dos formas de conectar MCP](/es/mcp/memory-server/).
