---
title: 'Local AI on your device: built-in ONNX LLM and Ollama'
metaTitle: 'Local AI Notes with ONNX LLM & Ollama | Fixnote'
description: 'Run Fixnote AI completely offline with the built-in ONNX model or Ollama. Summarize calls, search by meaning and ask your notes with zero bytes sent to the network.'
eyebrow: Local AI
intro: 'Want an AI assistant over your notes without sending a single word to a cloud API? Fixnote runs search embeddings, Whisper dictation, OCR and an optional local LLM right on your computer — either via the built-in ONNX runtime or your own Ollama models.'
card:
  title: Local AI (ONNX & Ollama)
  text: Built-in local LLM and Ollama support for a strict zero-bytes-to-network mode.
problem: 'Most AI note apps force a binary choice: either upload your entire workspace to a cloud provider so their model can read it, or give up semantic search, call summaries and assistant answers altogether.'
stepsTitle: How to run 100% locally
steps:
  - title: Pick a local model
    text: 'Open Settings → AI and choose either the built-in local ONNX model (downloads once inside Fixnote) or connect your local Ollama server.'
  - title: Keep all processing on device
    text: 'Semantic search (multilingual-e5-small), image and PDF OCR (Tesseract), and voice/call transcription (Whisper or GigaAM) already run locally on your machine.'
  - title: Turn on device-only mode
    text: 'Use Fixnote without an account or enable "Only on this device" mode. Every query, summary and Local MCP request stays inside your computer with zero bytes sent over the network.'
privacy: 'With the built-in ONNX LLM or Ollama, note text never leaves your machine. No account is required, no telemetry reads your notes, and everything continues working on a flight with Wi-Fi turned off.'
faq:
  - q: 'Do I need to install Ollama to use Local AI?'
    a: 'No. Fixnote includes a built-in ONNX LLM option that downloads and runs inside the app. If you already run larger models in Ollama (such as Llama, Qwen or Gemma), you can point Fixnote to Ollama in Settings → AI.'
  - q: 'Is Local AI free?'
    a: 'Yes. Built-in ONNX models, Ollama, local semantic search, OCR, Whisper dictation and Local MCP are all included in the Free plan with no account.'
  - q: 'What works offline besides the chat assistant?'
    a: 'Word search, search by meaning, image and PDF OCR, voice dictation, call transcription and call summaries (when using a local LLM) all work without an internet connection.'
  - q: 'Can I switch between Local AI and a cloud model later?'
    a: 'Yes. You can switch between built-in ONNX, Ollama, your own OpenAI-compatible API key, or Fixnote AI (Pro) at any time in Settings → AI.'
---

## Zero bytes to the network

Fixnote is built local-first from the storage engine up. When you pair the desktop app with a local model, every stage of the pipeline runs on your CPU or GPU:

- **Search by meaning:** `multilingual-e5-small` (~120 MB) runs locally across English, Spanish and Russian.
- **Voice and calls:** Whisper (or GigaAM for Russian) transcribes your microphone and system audio locally without saving audio files.
- **Image and PDF OCR:** Tesseract reads screenshots, photos and scanned PDFs in the background on your device.
- **Assistant and summaries:** Either the built-in ONNX LLM or your local Ollama instance answers questions with `[1]`, `[2]` citations and writes meeting summaries.

For full architectural details, see our [security overview](/security/) and [offline notes page](/features/offline/).

## Choosing between built-in ONNX and Ollama

The built-in ONNX model requires no external software and works right out of Settings → AI for quick summaries, cleanups and Q&A. If you have 16 GB+ of RAM or Apple Silicon and want stronger reasoning over long notes, connect Ollama and choose any model you have pulled locally.

## When another tool is better

Local models are limited by your laptop's RAM and battery, and they are slower on long multi-note synthesis than frontier cloud models. When you need top-tier reasoning across dozens of notes and do not mind sending selected passages to an API, switch to your own API key or Fixnote AI on Pro — and mark sensitive lines with [Protected Fragments](/features/protected-fragments/) first.
