---
title: 'IA local en tu equipo: ONNX LLM integrado y Ollama'
metaTitle: 'IA local en tus notas con ONNX LLM y Ollama | Fixnote'
description: 'Usa la IA de Fixnote sin internet con el modelo ONNX integrado o con Ollama. Resume llamadas, busca por significado y consulta tus notas con cero bytes enviados a la red.'
eyebrow: IA local
intro: '¿Quieres un asistente sobre tus notas sin enviar una sola palabra a una API en la nube? Fixnote ejecuta la búsqueda semántica, el dictado con Whisper, el OCR y un modelo de lenguaje local directamente en tu ordenador, ya sea con el motor ONNX integrado o con Ollama.'
card:
  title: IA local (ONNX y Ollama)
  text: Modelo local integrado y soporte para Ollama con modo cero bytes a la red.
problem: 'Casi todas las apps de notas con IA te obligan a elegir: subir toda tu base a un servidor externo para que un modelo la lea, o renunciar a la búsqueda por significado, a los resúmenes de llamadas y al asistente.'
stepsTitle: Cómo trabajar 100 % en local
steps:
  - title: Elige un modelo local
    text: 'Abre Ajustes → IA y selecciona el modelo ONNX integrado (se descarga una vez dentro de Fixnote) o conecta tu servidor local de Ollama.'
  - title: Todo el procesado ocurre en tu equipo
    text: 'La búsqueda semántica (multilingual-e5-small), el OCR de imágenes y PDF (Tesseract) y la transcripción de voz y llamadas (Whisper o GigaAM) ya se ejecutan en local.'
  - title: Activa el modo solo en este dispositivo
    text: 'Usa Fixnote sin cuenta o activa «Solo en este dispositivo». Cada consulta, resumen y llamada de MCP local ocurre en tu ordenador con cero bytes enviados por la red.'
privacy: 'Con el modelo ONNX integrado o con Ollama, el texto de tus notas nunca sale de tu equipo. No hace falta cuenta y todo sigue funcionando sin Wi-Fi.'
faq:
  - q: '¿Necesito instalar Ollama para usar IA local?'
    a: 'No. Fixnote incluye una opción ONNX integrada que se descarga y corre dentro de la propia app. Si ya usas modelos más grandes en Ollama (Llama, Qwen o Gemma), puedes conectarlos en Ajustes → IA.'
  - q: '¿La IA local es gratuita?'
    a: 'Sí. El modelo ONNX integrado, Ollama, la búsqueda por significado, el OCR, el dictado Whisper y el MCP local están incluidos en el plan gratuito sin cuenta.'
  - q: '¿Qué más funciona sin internet además del chat?'
    a: 'La búsqueda por palabras y significado, el OCR de imágenes y PDF, el dictado por voz, la transcripción de llamadas y sus resúmenes (con modelo local) funcionan sin conexión.'
  - q: '¿Puedo cambiar entre IA local y un modelo en la nube cuando quiera?'
    a: 'Sí. En Ajustes → IA puedes alternar entre ONNX integrado, Ollama, tu propia clave compatible con OpenAI o Fixnote AI (Pro) en cualquier momento.'
---

## Cero bytes a la red

Fixnote está diseñado para funcionar en local desde la base de datos. Al combinar la app de escritorio con un modelo local, cada etapa corre en tu CPU o GPU:

- **Búsqueda por significado:** `multilingual-e5-small` (~120 MB) funciona en local en español, inglés y ruso.
- **Voz y llamadas:** Whisper transcribe tu micrófono y el audio del sistema en tu ordenador sin guardar archivos de audio.
- **OCR en imágenes y PDF:** Tesseract lee capturas, fotos y PDFs escaneados en segundo plano.
- **Asistente y resúmenes:** El modelo ONNX integrado o Ollama responde con citas `[1]`, `[2]` y genera resúmenes de reuniones.

Puedes consultar la arquitectura completa en [seguridad](/es/security/) y en [notas sin conexión](/es/features/offline/).

## ONNX integrado frente a Ollama

El modelo ONNX integrado no pide software externo y sirve desde el primer minuto para resúmenes rápidos, limpieza y preguntas. Si tienes 16 GB de RAM o más o un Mac con Apple Silicon y necesitas mayor capacidad sobre notas largas, conecta Ollama y elige cualquier modelo descargado en tu equipo.

## Cuándo conviene otra herramienta

Los modelos locales dependen de la RAM y la batería del portátil, y tardan más en sintetizar decenas de notas que los modelos de frontera en la nube. Cuando necesites máximo razonamiento y no te importe enviar fragmentos seleccionados a una API, cambia a tu propia clave o a Fixnote AI en Pro — marcando antes cualquier dato sensible con [Fragmentos protegidos](/es/features/protected-fragments/).
