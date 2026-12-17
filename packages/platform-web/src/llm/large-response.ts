/**
 * Chromium / WebView2 throws `RangeError: Failed to construct 'Response': The
 * ArrayBuffer/ArrayBufferView size exceeds the supported range` when a `BufferSource` larger than
 * 2 GiB (`INT32_MAX`) is passed directly to `new Response(buf, init)`.
 *
 * `@huggingface/transformers` downloads large ONNX weight shards (e.g. `Qwen3-4B-ONNX`'s ~2.15 GB
 * `model_q4f16.onnx_data`) into a `Uint8Array` and passes it synchronously to
 * `new Response(result, { headers })` before `cache.put(...)` — crashing before `.catch()` runs.
 *
 * Wrapping `Response` via `Proxy` in the LLM worker converts oversized `BufferSource` bodies into
 * a zero-copy chunked `ReadableStream<Uint8Array>` while preserving `instanceof Response` for both
 * `fetch()` responses and constructed instances.
 */

const CHUNK_BYTES = 32 * 1024 * 1024
/** Stream BufferSource bodies >= 1.5 GB so we never hit Blink's 2 GiB INT32_MAX cap, while keeping normal shards fast. */
export const LARGE_RESPONSE_THRESHOLD = 1_500_000_000

const PATCHED = Symbol('fixnote.largeResponsePatched')

function asBytes(body: unknown): Uint8Array | null {
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
  }
  return null
}

/** Creates a zero-copy chunked ReadableStream over `bytes` (copies nothing; slices via subarray). */
export function chunkedByteStream(
  bytes: Uint8Array,
  chunkSize = CHUNK_BYTES,
): ReadableStream<Uint8Array> {
  let offset = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close()
        return
      }
      const end = Math.min(offset + chunkSize, bytes.byteLength)
      controller.enqueue(bytes.subarray(offset, end))
      offset = end
    },
  })
}

export function createLargeSafeResponse(
  NativeResponse: typeof Response,
  threshold = LARGE_RESPONSE_THRESHOLD,
): typeof Response {
  const existing = NativeResponse as typeof Response & { [PATCHED]?: boolean }
  if (existing[PATCHED]) return NativeResponse

  const proxied: typeof Response = new Proxy(NativeResponse, {
    get(target, prop, receiver) {
      if (prop === PATCHED) return true
      return Reflect.get(target, prop, receiver)
    },
    construct(
      Target,
      args: [BodyInit | null | undefined, ResponseInit | undefined],
      newTarget,
    ): Response {
      const [body, init] = args
      const bytes = asBytes(body)
      if (bytes && bytes.byteLength > threshold) {
        const stream = chunkedByteStream(bytes)
        return Reflect.construct(
          Target,
          [stream, init],
          newTarget === proxied ? Target : newTarget,
        ) as Response
      }
      return Reflect.construct(Target, args, newTarget === proxied ? Target : newTarget) as Response
    },
  })
  return proxied
}

export function installLargeResponsePatch() {
  if (typeof globalThis.Response !== 'function') return
  globalThis.Response = createLargeSafeResponse(globalThis.Response)
}
