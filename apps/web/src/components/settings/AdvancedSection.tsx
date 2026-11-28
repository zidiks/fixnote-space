import {
  type ModelInfo,
  OCR_MODEL,
  type Platform,
  RUSSIAN_SPEECH_MODEL,
  SEARCH_MODEL,
  SPEECH_MODELS,
  type SpeechModelKey,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, cn, Spinner } from '@fixnote/ui'
import { Download, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { create } from 'zustand'
import { fileSize } from '../../lib/attachments'
import { usePlatform } from '../../lib/platform'
import { DeviceModels } from './DeviceModels'

type Kind = 'search' | 'ocr' | 'russian' | SpeechModelKey

/** Persists active download/removal state for auxiliary models across modal & tab switches. */
const useAuxModels = create<{
  busy: { kind: Kind; progress: number | null } | null
  version: number
}>()(() => ({ busy: null, version: 0 }))

const ROWS: { kind: Kind; model: ModelInfo }[] = [
  { kind: 'search', model: SEARCH_MODEL },
  { kind: 'ocr', model: OCR_MODEL },
  { kind: 'russian', model: RUSSIAN_SPEECH_MODEL },
  ...(Object.keys(SPEECH_MODELS) as SpeechModelKey[]).map((kind) => ({
    kind,
    model: SPEECH_MODELS[kind],
  })),
]

/** Loads the model the way using it would, so the files land where the app looks for them. */
async function download(platform: Platform, kind: Kind, onProgress: (p: number) => void) {
  if (kind === 'search') {
    const embedder = await platform.embedder()
    await embedder.ready(onProgress)
    return
  }
  if (kind === 'ocr') {
    await (await platform.ocr?.())?.ready(onProgress)
    return
  }
  const transcriber = await platform.transcriber()
  if (kind === 'russian') {
    await transcriber.prepare?.(RUSSIAN_SPEECH_MODEL.id, onProgress)
    return
  }
  transcriber.setModel?.(SPEECH_MODELS[kind].id)
  await transcriber.ready(onProgress)
}

async function unload(platform: Platform, kind: Kind) {
  if (kind === 'search') (await platform.embedder()).unload?.()
  else if (kind === 'ocr') (await platform.ocr?.())?.unload?.()
  else {
    const transcriber = await platform.transcriber()
    if (kind === 'russian' || transcriber.modelId === SPEECH_MODELS[kind].id) transcriber.unload?.()
  }
}

/** WebGPU takes the larger build of the speech models; the row shows what this device gets. */
function useWebGpu(): boolean {
  const [gpu, setGpu] = useState(false)
  useEffect(() => {
    const nav = navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }
    void nav.gpu
      ?.requestAdapter()
      .then((adapter) => setGpu(Boolean(adapter)))
      .catch(() => undefined)
  }, [])
  return gpu
}

/** Settings → Advanced: the models that run on this device, with their size on disk. */
function ModelsSection() {
  const { t } = useTranslation()
  const platform = usePlatform()
  const models = platform.models
  /** Bytes on disk per model; a model not in it yet is still being measured. */
  const [sizes, setSizes] = useState<Record<string, number>>({})
  const [speech, setSpeech] = useState<string | null>(null)
  const busy = useAuxModels((s) => s.busy)
  const version = useAuxModels((s) => s.version)
  const gpu = useWebGpu()

  const refresh = useCallback(async () => {
    if (!models) return
    // Each row shows its size as soon as it is known: big files take a moment to measure.
    await Promise.all(
      ROWS.map(async ({ model }) => {
        const size = await models.size(model.id)
        setSizes((s) => ({ ...s, [model.id]: size }))
      }),
    )
  }, [models])

  // biome-ignore lint/correctness/useExhaustiveDependencies: version bumps whenever any background download/removal finishes
  useEffect(() => {
    void refresh()
    void platform.transcriber().then((tr) => setSpeech(tr.modelId))
  }, [platform, refresh, version])

  const choose = async (kind: SpeechModelKey) => {
    const transcriber = await platform.transcriber()
    transcriber.setModel?.(SPEECH_MODELS[kind].id)
    setSpeech(transcriber.modelId)
  }

  const load = async (kind: Kind) => {
    if (useAuxModels.getState().busy) return
    useAuxModels.setState({ busy: { kind, progress: 0 } })
    try {
      await download(platform, kind, (p) => {
        const clamped = Math.max(0, Math.min(1, p))
        useAuxModels.setState((s) =>
          s.busy?.kind === kind
            ? { busy: { kind, progress: Math.max(s.busy.progress ?? 0, clamped) } }
            : s,
        )
      })
      if (kind !== 'search' && kind !== 'ocr' && kind !== 'russian')
        setSpeech(SPEECH_MODELS[kind].id)
    } catch (err) {
      toast(t('models.failed', { message: err instanceof Error ? err.message : String(err) }))
    } finally {
      useAuxModels.setState((s) => ({ busy: null, version: s.version + 1 }))
    }
  }

  const remove = async (kind: Kind, model: ModelInfo) => {
    if (!models || useAuxModels.getState().busy) return
    useAuxModels.setState({ busy: { kind, progress: null } })
    try {
      await models.remove(model.id)
      await unload(platform, kind)
    } finally {
      useAuxModels.setState((s) => ({ busy: null, version: s.version + 1 }))
    }
  }

  const row = (kind: Kind, model: ModelInfo) => {
    const size = sizes[model.id] ?? 0
    const mine = busy?.kind === kind
    if (!(model.id in sizes) && models) {
      return (
        <span className="flex h-8 items-center px-2 text-muted-foreground">
          <Spinner />
        </span>
      )
    }
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground tabular-nums">
          {size > 0
            ? t('models.downloaded', { size: fileSize(size) })
            : fileSize((gpu && model.gpuBytes) || model.approxBytes)}
        </span>
        {size > 0 ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('models.remove')}
            title={t('models.remove')}
            loading={mine}
            disabled={busy !== null && !mine}
            onClick={() => void remove(kind, model)}
          >
            <Trash2 />
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            loading={mine}
            disabled={busy !== null && !mine}
            onClick={() => void load(kind)}
          >
            {mine ? null : <Download />}
            {mine && busy.progress !== null
              ? t('models.loading', { percent: Math.round(busy.progress * 100) })
              : t('models.load')}
          </Button>
        )}
      </div>
    )
  }

  const single = (kind: 'search' | 'ocr' | 'russian', model: ModelInfo) => (
    <div className="flex max-w-xl flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2.5">
      <span className="min-w-0 flex-1 basis-48 space-y-0.5">
        <span className="block text-sm font-medium">{t(`models.${kind}`)}</span>
        <span className="block text-sm text-muted-foreground">{t(`models.${kind}Body`)}</span>
      </span>
      {row(kind, model)}
    </div>
  )

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h3 className="font-medium">{t('models.title')}</h3>
        <p className="max-w-md text-sm text-muted-foreground">{t('models.body')}</p>
      </div>

      <div className="space-y-2">
        {single('search', SEARCH_MODEL)}
        {platform.ocr ? single('ocr', OCR_MODEL) : null}
      </div>

      <div className="space-y-2">
        <h4 className="text-sm font-medium">{t('models.speech')}</h4>
        {single('russian', RUSSIAN_SPEECH_MODEL)}
        <h5 className="pt-2 text-sm text-muted-foreground">{t('models.otherLanguages')}</h5>
        <div
          role="radiogroup"
          aria-label={t('models.otherLanguages')}
          className="max-w-xl space-y-2"
        >
          {(Object.keys(SPEECH_MODELS) as SpeechModelKey[]).map((kind) => {
            const model = SPEECH_MODELS[kind]
            const active = speech === model.id
            return (
              <div
                key={kind}
                className={cn(
                  'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2.5',
                  active && 'border-brand/50 bg-brand/5',
                )}
              >
                <label className="flex min-w-0 flex-1 basis-48 cursor-pointer items-start gap-3">
                  <input
                    type="radio"
                    name="speech-model"
                    className="mt-1 size-4 accent-brand"
                    checked={active}
                    onChange={() => void choose(kind)}
                  />
                  <span className="space-y-0.5">
                    <span className="block text-sm font-medium">{t(`models.${kind}`)}</span>
                    <span className="block text-sm text-muted-foreground">
                      {t(`models.${kind}Body`)}
                    </span>
                  </span>
                </label>
                {row(kind, model)}
              </div>
            )
          })}
        </div>
      </div>

      {platform.localLlm ? (
        <div className="space-y-2">
          <h4 className="text-sm font-medium">{t('models.language')}</h4>
          <DeviceModels />
        </div>
      ) : null}
    </div>
  )
}

export function AdvancedSection() {
  return (
    <div className="space-y-8">
      <ModelsSection />
    </div>
  )
}
