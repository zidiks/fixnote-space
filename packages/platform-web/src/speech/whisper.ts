import {
  isHallucinationLoop,
  isRepeatedShortPiece,
  sanitizePromptContext,
  splitAtQuiet,
} from '@fixnote/core/speech'
import type { AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'
import { Tensor } from '@huggingface/transformers'

/** The languages Fixnote speaks; detection chooses among these unless told otherwise. */
export const DEFAULT_LANGUAGES = ['en', 'ru', 'es']
/** Whisper hears 30 s at a time; longer recordings go in pieces cut at pauses. */
const WINDOW_S = 28
/** How sure detection must be to take another language than the preferred one. */
const OVERRIDE = 0.8
/** Lower switching hysteresis for multilingual calls where speakers switch languages frequently. */
const MULTILINGUAL_OVERRIDE = 0.6
/** Confidence required across all Whisper language tokens to detect a language outside DEFAULT_LANGUAGES. */
const GLOBAL_LANGUAGE_MIN_PROB = 0.8
const CYRILLIC_LANGS = new Set(['ru', 'uk', 'be', 'kk', 'bg', 'sr'])

function hasCyrillic(text: string): boolean {
  return /\p{Script=Cyrillic}/u.test(text)
}
/** Whisper's decoder holds 448 tokens; a prompt may take at most half (as OpenAI's does). */
const MAX_TOKENS = 448
const MAX_PROMPT = 160
/** A model stuck in a loop repeats itself; the same 4 tokens never come twice in a piece. */
const NO_REPEAT = 4
/** Skip decoding a piece when Whisper's own <|nospeech|> probability is this high. */
const NO_SPEECH_THRESHOLD = 0.85

/**
 * The language among the candidates, from the decoder's scores of their language tokens. Short or
 * quiet phrases are often misheard as English (and then "translated"), so the preferred language
 * (the app's, or the one spoken last) stays unless another one is clearly more likely.
 */
export function pickLanguage(
  scores: Record<string, number>,
  prefer?: string,
  override = OVERRIDE,
): string | undefined {
  const codes = Object.keys(scores)
  if (!codes.length) return prefer
  const max = Math.max(...codes.map((c) => scores[c] ?? -Infinity))
  const weights = codes.map((c) => Math.exp((scores[c] ?? -Infinity) - max))
  const sum = weights.reduce((a, b) => a + b, 0)
  let best = codes[0] as string
  let p = 0
  codes.forEach((c, i) => {
    const q = (weights[i] ?? 0) / sum
    if (q > p) {
      p = q
      best = c
    }
  })
  if (prefer && prefer in scores && best !== prefer && p < override) return prefer
  return best
}

/**
 * Detects a clear language outside `DEFAULT_LANGUAGES` (e.g. de, fr, uk, pl, ja) when its softmax
 * share across ALL Whisper language tokens exceeds `GLOBAL_LANGUAGE_MIN_PROB`. Prevents noisy
 * clips from misfiring as rare languages while allowing genuine non-en/ru/es speech on calls.
 */
function detectGlobalLanguage(
  langToId: Record<string, number>,
  row: Float32Array,
  defaults: readonly string[],
): string | undefined {
  let max = -Infinity
  let bestCode: string | undefined
  const entries: [string, number][] = []
  for (const [token, id] of Object.entries(langToId)) {
    const logit = row[id]
    if (logit === undefined || !Number.isFinite(logit)) continue
    const code = token.slice(2, -2)
    if (!code) continue
    entries.push([code, logit])
    if (logit > max) {
      max = logit
      bestCode = code
    }
  }
  if (!bestCode || defaults.includes(bestCode)) return undefined
  let sum = 0
  for (const [, logit] of entries) sum += Math.exp(logit - max)
  const prob = sum > 0 ? 1 / sum : 0
  return prob >= GLOBAL_LANGUAGE_MIN_PROB ? bestCode : undefined
}

type WhisperModel = {
  generation_config: {
    decoder_start_token_id: number
    lang_to_id: Record<string, number>
    task_to_id: Record<string, number>
    no_timestamps_token_id: number
  }
  _prepare_encoder_decoder_kwargs_for_generation(args: object): Promise<{ encoder_outputs: Tensor }>
  (inputs: object): Promise<{ logits: Tensor } & Record<string, unknown>>
  generate(args: object): Promise<Tensor>
}

function disposeOutputs(outputs: Record<string, unknown>, skip?: unknown): void {
  const seen = new Set<unknown>()
  const visit = (value: unknown) => {
    if (!value || value === skip || typeof value !== 'object' || seen.has(value)) return
    seen.add(value)
    if ('dispose' in value && typeof (value as { dispose?: unknown }).dispose === 'function') {
      void (value as { dispose: () => unknown }).dispose()
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item)
      return
    }
    for (const nested of Object.values(value)) visit(nested)
  }
  for (const value of Object.values(outputs)) visit(value)
}

/**
 * The tokens the decoder starts from: the prompt after <|startofprev|> (the words it should
 * expect and what was said just before, so names and punctuation carry over), then the usual
 * start, language, task and no timestamps.
 */
function startTokens(
  asr: AutomaticSpeechRecognitionPipeline,
  model: WhisperModel,
  language: string,
  prompt: string | undefined,
): number[] {
  const config = model.generation_config
  const start = [
    config.decoder_start_token_id,
    config.lang_to_id[`<|${language}|>`] ?? config.lang_to_id['<|en|>'],
    config.task_to_id.transcribe,
    config.no_timestamps_token_id,
  ].filter((id): id is number => id !== undefined)
  const previous = asr.tokenizer.convert_tokens_to_ids('<|startofprev|>')
  const text = prompt?.trim()
  if (!text || previous === undefined || previous === null) return start
  const ids = asr.tokenizer.encode(` ${text}`, { add_special_tokens: false }) as number[]
  return [previous, ...ids.slice(-MAX_PROMPT), ...start]
}

function softmaxProb(row: Float32Array, index: number): number {
  const target = row[index]
  if (target === undefined || !Number.isFinite(target)) return 0
  let max = -Infinity
  for (let i = 0; i < row.length; i++) {
    const v = row[i] as number
    if (v > max) max = v
  }
  let sum = 0
  for (let i = 0; i < row.length; i++) sum += Math.exp((row[i] as number) - max)
  return sum > 0 ? Math.exp(target - max) / sum : 0
}

async function decodePiece(
  asr: AutomaticSpeechRecognitionPipeline,
  model: WhisperModel,
  input_features: Tensor,
  encoder_outputs: Tensor,
  language: string,
  prompt: string | undefined,
): Promise<string> {
  const init = startTokens(asr, model, language, prompt)
  const ids = await model.generate({
    inputs: input_features,
    encoder_outputs,
    decoder_input_ids: [init],
    max_new_tokens: Math.min(440, MAX_TOKENS - init.length),
    no_repeat_ngram_size: NO_REPEAT,
  })
  try {
    const generated = (ids.tolist() as bigint[][]).map((row) => row.slice(init.length).map(Number))
    const [text] = asr.tokenizer.batch_decode(generated, { skip_special_tokens: true })
    return text?.trim() ?? ''
  } finally {
    ids.dispose?.()
  }
}

/**
 * transformers.js does not detect the language (it quietly takes English, which turned Russian
 * speech into an English "translation"). So: encode the first 30 s once, read which language
 * token the decoder expects first, restricted to the person's languages, and transcribe in it.
 * Each piece reuses its encoding for the transcript; a long recording goes piece by piece, each
 * prompted with the text before it. A detected `skip` language stops there (another model
 * writes that language) and comes back with no text.
 */
export async function transcribe(
  asr: AutomaticSpeechRecognitionPipeline,
  audio: Float32Array,
  fixed: string | undefined,
  candidates: string[],
  prefer?: string,
  prompt?: string,
  skip?: string,
  multilingual = false,
): Promise<{ text: string; language: string }> {
  const model = asr.model as unknown as WhisperModel
  const config = model.generation_config
  const rawNoSpeech = asr.tokenizer.convert_tokens_to_ids('<|nospeech|>')
  const noSpeechId = typeof rawNoSpeech === 'number' && rawNoSpeech >= 0 ? rawNoSpeech : undefined
  let language = fixed
  let lastWindowLang: string | undefined
  const texts: string[] = []
  const override = multilingual ? MULTILINGUAL_OVERRIDE : OVERRIDE
  for (const piece of splitAtQuiet(audio, WINDOW_S)) {
    const { input_features } = (await asr.processor(piece)) as { input_features: Tensor }
    try {
      const { encoder_outputs } = await model._prepare_encoder_decoder_kwargs_for_generation({
        inputs_tensor: input_features,
        model_inputs: { input_features },
        model_input_name: 'input_features',
        generation_config: config,
      })
      try {
        let silent = false
        // In multilingual mode, re-detect per window so mid-chunk language switches stay accurate.
        let pieceLang = multilingual ? fixed : language
        if (!pieceLang || noSpeechId !== undefined) {
          const start = new Tensor(
            'int64',
            BigInt64Array.from([BigInt(config.decoder_start_token_id)]),
            [1, 1],
          )
          try {
            const outputs = await model({
              input_features,
              encoder_outputs,
              decoder_input_ids: start,
            })
            try {
              const { logits } = outputs
              const vocab = logits.dims.at(-1) ?? 0
              const data = logits.data as Float32Array
              const row = data.subarray(data.length - vocab)
              if (
                noSpeechId !== undefined &&
                noSpeechId < vocab &&
                softmaxProb(row, noSpeechId) >= NO_SPEECH_THRESHOLD
              ) {
                silent = true
              } else if (!pieceLang) {
                const useDefaults = candidates.length === 0
                const list = useDefaults ? DEFAULT_LANGUAGES : candidates
                const globalHit = useDefaults
                  ? detectGlobalLanguage(config.lang_to_id, row, DEFAULT_LANGUAGES)
                  : undefined
                if (globalHit) {
                  pieceLang = globalHit
                } else {
                  const scores: Record<string, number> = {}
                  for (const code of list) {
                    const id = config.lang_to_id[`<|${code}|>`]
                    if (id !== undefined && row[id] !== undefined) scores[code] = row[id]
                  }
                  pieceLang = pickLanguage(scores, prefer, override) ?? 'en'
                }
                language = pieceLang
                // Only skip to GigaAM when no earlier window already produced text.
                if (pieceLang === skip && texts.length === 0)
                  return { text: '', language: pieceLang }
              }
            } finally {
              disposeOutputs(outputs, encoder_outputs)
            }
          } finally {
            start.dispose?.()
          }
        }
        if (silent) continue
        const lang = pieceLang ?? language ?? prefer ?? 'en'
        // Never feed cross-language prompt context into <|startofprev|>: drop the incoming prompt
        // when detection switched away from `prefer` or when Cyrillic prompt meets a Latin language.
        const initialPrompt =
          prompt &&
          (!prefer || lang === prefer) &&
          (CYRILLIC_LANGS.has(lang) || !hasCyrillic(prompt))
            ? prompt
            : ''
        const before =
          lastWindowLang && lastWindowLang !== lang
            ? ''
            : sanitizePromptContext([initialPrompt, ...texts])
        let text = await decodePiece(
          asr,
          model,
          input_features,
          encoder_outputs,
          lang,
          before || undefined,
        )
        // If prompt context pushed Whisper into a repetition loop, retry once without context.
        if (text && before && isHallucinationLoop(text)) {
          text = await decodePiece(asr, model, input_features, encoder_outputs, lang, undefined)
        }
        if (text && !isHallucinationLoop(text) && !isRepeatedShortPiece(texts, text)) {
          texts.push(text)
          lastWindowLang = lang
        }
      } finally {
        encoder_outputs.dispose?.()
      }
    } finally {
      input_features.dispose?.()
    }
  }
  return { text: texts.join(' '), language: language ?? prefer ?? 'en' }
}
