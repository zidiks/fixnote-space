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
export function pickLanguage(scores: Record<string, number>, prefer?: string): string | undefined {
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
  if (prefer && prefer in scores && best !== prefer && p < OVERRIDE) return prefer
  return best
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
  for (const value of Object.values(outputs)) {
    if (!value || value === skip || typeof value !== 'object') continue
    if ('dispose' in value && typeof (value as { dispose?: unknown }).dispose === 'function') {
      ;(value as { dispose: () => void }).dispose()
    }
  }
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
): Promise<{ text: string; language: string }> {
  const model = asr.model as unknown as WhisperModel
  const config = model.generation_config
  const rawNoSpeech = asr.tokenizer.convert_tokens_to_ids('<|nospeech|>')
  const noSpeechId = typeof rawNoSpeech === 'number' && rawNoSpeech >= 0 ? rawNoSpeech : undefined
  let language = fixed
  const texts: string[] = []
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
        if (!language || noSpeechId !== undefined) {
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
              } else if (!language) {
                const scores: Record<string, number> = {}
                for (const code of candidates.length ? candidates : DEFAULT_LANGUAGES) {
                  const id = config.lang_to_id[`<|${code}|>`]
                  if (id !== undefined && row[id] !== undefined) scores[code] = row[id]
                }
                language = pickLanguage(scores, prefer) ?? 'en'
                if (language === skip) return { text: '', language }
              }
            } finally {
              disposeOutputs(outputs, encoder_outputs)
            }
          } finally {
            start.dispose?.()
          }
        }
        if (silent) continue
        const lang = language ?? prefer ?? 'en'
        const before = sanitizePromptContext([prompt ?? '', ...texts])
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
