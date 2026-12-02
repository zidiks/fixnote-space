---
title: 'Fragmentos protegidos: oculta secretos de la IA y la búsqueda'
metaTitle: 'Fragmentos protegidos: oculta claves a IA y MCP | Fixnote'
description: 'Marca claves API, contraseñas y datos sensibles dentro de cualquier nota. Los Fragmentos protegidos se cifran aparte y quedan ocultos para la búsqueda, la IA y MCP.'
eyebrow: Fragmentos protegidos
intro: 'A veces una nota de proyecto necesita un token de pruebas, un código de recuperación o un dato de cliente junto al contexto técnico. Los Fragmentos protegidos marcan esas líneas para cifrarlas aparte y enmascararlas automáticamente antes de que la búsqueda, el asistente o MCP lean la nota.'
card:
  title: Fragmentos protegidos
  text: Líneas sensibles cifradas aparte y enmascaradas ante la IA y MCP.
problem: 'Dar acceso a una carpeta de trabajo a un asistente de IA conlleva un riesgo real: una sola clave API, contraseña o dato personal pegado en una nota puede acabar enviado a un proveedor externo o indexado en embeddings.'
stepsTitle: Cómo funciona
steps:
  - title: Marca el fragmento sensible
    text: 'Selecciona una clave, contraseña o párrafo en cualquier nota y conviértelo en un Fragmento protegido. En el editor queda plegado como bloque bloqueado.'
  - title: Cifrado separado y enmascarado automático
    text: 'Fixnote cifra el fragmento aparte en tu equipo y lo sustituye por un marcador antes de que el índice de búsqueda, los vectores semánticos, el asistente o MCP lean la nota.'
  - title: Revela solo cuando lo necesites
    text: 'Desbloquea el fragmento en local dentro de Fixnote para verlo o copiarlo. Los clientes conectados como Claude, Cursor y ChatGPT siguen viendo solo el marcador oculto.'
privacy: 'Los Fragmentos protegidos se aplican en tu dispositivo antes de que salga cualquier consulta. Ni nuestro servidor de sincronización, ni Fixnote AI, ni los clientes MCP locales o remotos reciben el texto real.'
faq:
  - q: '¿Pueden Claude, ChatGPT o Cursor leer un Fragmento protegido por MCP?'
    a: 'No. Tanto el MCP local como el remoto reciben un marcador redactado en lugar del texto protegido, incluso si el cliente tiene permiso de lectura y escritura en esa carpeta.'
  - q: '¿La búsqueda por palabras o por significado indexa los Fragmentos protegidos?'
    a: 'No. Los pasajes protegidos quedan excluidos del índice SQLite local y de los vectores de búsqueda por significado.'
  - q: '¿Los Fragmentos protegidos están en el plan gratuito?'
    a: 'Sí. Funcionan en local en tu dispositivo y forman parte del plan gratuito sin necesidad de cuenta.'
  - q: '¿Sustituyen a un gestor de contraseñas?'
    a: 'No. Para autorrelleno del navegador y bóvedas de equipo usa 1Password o Bitwarden. Usa Fragmentos protegidos para datos sensibles que conviven dentro de tus notas de trabajo.'
---

## Por qué limitar carpetas no siempre basta

Los permisos por carpeta en [MCP](/es/features/mcp/) impiden que un asistente abra tus carpetas personales o financieras, pero las notas reales mezclan contexto y credenciales. Una guía de despliegue tiene los pasos que quieres que Claude lea y, dos líneas más abajo, un secreto de webhook que no debe salir de tu ordenador.

Los Fragmentos protegidos trazan esa frontera dentro de la propia nota. El contexto sigue siendo buscable y útil para el asistente y MCP, mientras que las líneas marcadas se sustituyen por un marcador antes de construir cualquier prompt.

## Defensa frente a fugas a terceros

Aunque tus notas tengan [cifrado de extremo a extremo](/es/features/encryption/) en reposo y sincronización, enviar una nota a un modelo en la nube expone su texto plano al proveedor del modelo. Enmascarar secretos en la capa de notas evita fugas accidentales antes de que exista la petición.

## Cuándo conviene otra herramienta

Los Fragmentos protegidos están pensados para secretos puntuales dentro de notas en Markdown, no para reemplazar un gestor de contraseñas ni un sistema empresarial como HashiCorp Vault. Mantén las credenciales de producción en tu bóveda y usa Fragmentos protegidos en notas de trabajo.
