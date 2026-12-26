---
title: "Cómo compartir memoria entre ChatGPT y Claude"
metaTitle: "Cómo compartir memoria entre ChatGPT y Claude con Fixnote"
description: "Conecta ChatGPT y Claude a una nota de Fixnote por MCP. Cambia una fecha y comprueba en un chat nuevo que Claude ha leído la versión actual."
date: 2026-12-27
translationKey: share-memory-chatgpt-claude
faq:
  - q: "¿Sirve si ChatGPT solo puede leer?"
    a: "Sí. Pídele que redacte el acuerdo y guárdalo tú en Fixnote. Para consultar la nota basta con el permiso de lectura."
  - q: "¿Puedo usar Claude Desktop?"
    a: "Sí. En el equipo donde guardas las notas puedes conectar Claude Desktop por MCP local. ChatGPT en la web sigue necesitando Relay."
---

Conecta ChatGPT y Claude por MCP a la misma nota del proyecto. Guarda ahí una decisión y pide a cada asistente que la consulte en una conversación nueva. Así comparten una referencia y cada uno conserva su memoria interna.

Vamos a comprobar si Claude detecta que una fecha se ha quedado obsoleta. Necesitas dos chats y una nota que vas a modificar a mitad de la prueba.

## 1. Crea una nota fácil de comprobar

En Fixnote, crea la carpeta Atlas y añade una nota titulada **Lanzamiento de Atlas**.

> Lanzamiento público el 15 de abril. Beta privada el 8 de abril. En el correo a los clientes solo debe aparecer la fecha del lanzamiento público.

Inventa un código corto y añádelo en otra línea. Evita escribirlo en los chats. Te servirá para comprobar que el asistente ha leído la nota.

## 2. Conecta las dos aplicaciones web

En **Ajustes → Fixnote MCP**, elige **Solo lectura** y deja visible únicamente la carpeta Atlas. Activa Relay en Fixnote Pro y mantén abierta la aplicación de escritorio o [Fixnote en el navegador](https://app.fixnote.space/).

Usa `https://mcp.fixnote.space/mcp` como dirección del servidor en las dos aplicaciones. Sigue las instrucciones de [ChatGPT para servidores MCP personalizados](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) y la [guía de conectores de Claude](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities). Inicia sesión y revisa los permisos de cada conexión en Fixnote. Si falta la opción para añadirla, consulta al administrador de tu espacio de trabajo.

## 3. Pasa el borrador de ChatGPT a Claude

Selecciona la conexión de Fixnote en ChatGPT y escribe lo siguiente.

> Lee «Lanzamiento de Atlas» en Fixnote. Cita el código de referencia. Redacta un correo de una frase para los clientes con la fecha pública.

Comprueba el código. Copia en Claude solo el correo, selecciona Fixnote y haz esta pregunta.

> Busca en Fixnote la decisión sobre el lanzamiento de Atlas. ¿Qué frase de la nota respalda la fecha del correo? ¿Hay alguna fecha de uso interno?

Claude debería identificar el lanzamiento público y dejar fuera del correo la fecha de la beta.

## 4. Cambia la fecha y repite la pregunta

En Fixnote, pasa el lanzamiento al 17 de abril. Abre un **chat nuevo en Claude**, pega el correo anterior y repite la pregunta. Comprueba que Claude consulta Fixnote, corrige el día al 17 y mantiene la fecha de la beta.

Si repite la fecha antigua, pídele que cite la nota. Busca títulos duplicados, comprueba el estado de Relay y revisa los permisos de la carpeta. Si el asistente puede escribir, revisa cada cambio en Fixnote. El texto que ya haya leído puede seguir en el chat.

[Consulta cómo funciona la memoria compartida](/es/ai-memory/shared-memory-chatgpt-claude/) o [conecta Codex a la misma carpeta](/es/mcp/codex/).
