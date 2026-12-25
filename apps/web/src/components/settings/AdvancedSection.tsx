import {
  type LocalModelStatus,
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
import { Download, Square, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { create } from 'zustand'
import { fileSize } from '../../lib/attachments'
import { usePlatform } from '../../lib/platform'
import { DeviceModels } from './DeviceModels'

type Kind = 'search' | 'ocr' | 'russian' | SpeechModelKey

/** Hard cap for inspecting CacheStorage so a busy/locked disk cache never hangs rows on spinners. */
const INSPECT_TIMEOUT_MS = 6_000

/** Persists auxiliary model statuses and active download/removal across modal & tab switches. */
const useAuxModels = create<{
  statuses: Record<string, LocalModelStatus>
  loaded: boolean
  busy: { kind: Kind; progress: number } | null
  removing: Kind | null
  version: number
}>()(() => ({
  statuses: {},
  loaded: false,
  busy: null,
  removing: null,
  version: 0,
}))

let auxDownloadToken = 0

const ROWS: { kind: Kind; model: ModelInfo }[] = [
  { kind: 'search', model: SEARCH_MODEL },
  { kind: 'ocr', model: OCR_MODEL },
  { kind: 'russian', model: RUSSIAN_SPEECH_MODEL },
  ...(Object.keys(SPEECH_MODELS) as SpeechModelKey[]).map((kind) => ({
    kind,
    model: SPEECH_MODELS[kind],
  })),
]

const ROW_BY_KIND = Object.fromEntries(ROWS.map((r) => [r.kind, r.model])) as Record<
  Kind,
  ModelInfo
>

/** Loads the exact requested model so its files land in CacheStorage where the app looks for them. */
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
  const targetId = SPEECH_MODELS[kind].id
  transcriber.setModel?.(targetId)
  if (transcriber.prepare) {
    await transcriber.prepare(targetId, onProgress)
    return
  }
  await transcriber.ready(onProgress)
}

async function unload(platform: Platform, kind: Kind) {
  if (kind === 'search') (await platform.embedder()).unload?.()
  else if (kind === 'ocr') (await platform.ocr?.())?.unload?.()
  else {
    const transcriber = await platform.transcriber()
    transcriber.unload?.()
  }
}

async function inspectAll(
  models: NonNullable<Platform['models']>,
): Promise<Record<string, LocalModelStatus>> {
  const ids = ROWS.map((r) => r.model.id)
  if (models.inspect) {
    return models.inspect(ids)
  }
  const out: Record<string, LocalModelStatus> = {}
  await Promise.allSettled(
    ids.map(async (id) => {
      if (models.has) {
        const installed = await models.has(id).catch(() => false)
        if (!installed) {
          out[id] = { installed: false, bytes: 0 }
          return
        }
        const bytes = await models.size(id).catch(() => 0)
        out[id] = { installed: true, bytes: bytes > 0 ? bytes : null }
      } else {
        const bytes = await models.size(id).catch(() => 0)
        out[id] = { installed: bytes > 0, bytes }
      }
    }),
  )
  return out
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
  const statuses = useAuxModels((s) => s.statuses)
  const loaded = useAuxModels((s) => s.loaded)
  const busy = useAuxModels((s) => s.busy)
  const removing = useAuxModels((s) => s.removing)
  const version = useAuxModels((s) => s.version)
  const [speech, setSpeech] = useState<string | null>(null)
  const gpu = useWebGpu()

  const refresh = useCallback(async () => {
    if (!models) {
      useAuxModels.setState({ loaded: true })
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const next = await Promise.race([
        inspectAll(models),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), INSPECT_TIMEOUT_MS)
        }),
      ])
      if (next) {
        useAuxModels.setState((s) => ({
          statuses: { ...s.statuses, ...next },
          loaded: true,
        }))
      } else {
        useAuxModels.setState({ loaded: true })
      }
    } catch {
      useAuxModels.setState({ loaded: true })
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [models])

  // biome-ignore lint/correctness/useExhaustiveDependencies: version bumps whenever any background download/removal finishes
  useEffect(() => {
    void refresh()
    void platform
      .transcriber()
      .then((tr) => setSpeech(tr.modelId))
      .catch(() => undefined)
  }, [platform, refresh, version])

  const choose = async (kind: SpeechModelKey) => {
    const transcriber = await platform.transcriber()
    transcriber.setModel?.(SPEECH_MODELS[kind].id)
    setSpeech(transcriber.modelId)
  }

  const cancelLoad = async () => {
    const active = useAuxModels.getState().busy
    if (!active) return
    auxDownloadToken++
    const { kind } = active
    const model = ROW_BY_KIND[kind]
    const wasInstalled = Boolean(useAuxModels.getState().statuses[model.id]?.installed)
    useAuxModels.setState({ busy: null })
    await unload(platform, kind).catch(() => undefined)
    if (!wasInstalled && models) {
      await models.remove(model.id).catch(() => undefined)
    }
    useAuxModels.setState((s) => ({ version: s.version + 1 }))
  }

  const load = async (kind: Kind) => {
    if (useAuxModels.getState().busy) return
    const token = ++auxDownloadToken
    const model = ROW_BY_KIND[kind]
    useAuxModels.setState({ busy: { kind, progress: 0 } })
    try {
      await download(platform, kind, (p) => {
        if (token !== auxDownloadToken) return
        const clamped = Math.max(0, Math.min(1, p))
        useAuxModels.setState((s) =>
          s.busy?.kind === kind
            ? { busy: { kind, progress: Math.max(s.busy.progress, clamped) } }
            : s,
        )
      })
      if (token !== auxDownloadToken) return
      if (kind !== 'search' && kind !== 'ocr' && kind !== 'russian') {
        setSpeech(SPEECH_MODELS[kind].id)
      }
    } catch (err) {
      if (token !== auxDownloadToken) return
      if (!useAuxModels.getState().statuses[model.id]?.installed && models) {
        await models.remove(model.id).catch(() => undefined)
      }
      toast.error(t('models.failed', { message: err instanceof Error ? err.message : String(err) }))
    } finally {
      if (token === auxDownloadToken) {
        useAuxModels.setState((s) => ({ busy: null, version: s.version + 1 }))
      }
    }
  }

  const remove = async (kind: Kind, model: ModelInfo) => {
    if (!models || useAuxModels.getState().removing === kind) return
    if (useAuxModels.getState().busy?.kind === kind) {
      auxDownloadToken++
      useAuxModels.setState({ busy: null })
    }
    useAuxModels.setState({ removing: kind })
    try {
      await unload(platform, kind).catch(() => undefined)
      await models.remove(model.id)
      useAuxModels.setState((s) => ({
        statuses: { ...s.statuses, [model.id]: { installed: false, bytes: 0 } },
      }))
    } catch (err) {
      toast.error(
        t('models.removeFailed', { message: err instanceof Error ? err.message : String(err) }),
      )
    } finally {
      useAuxModels.setState((s) => ({
        removing: s.removing === kind ? null : s.removing,
        version: s.version + 1,
      }))
    }
  }

  const row = (kind: Kind, model: ModelInfo) => {
    const status = statuses[model.id]
    const mine = busy?.kind === kind
    const isRemoving = removing === kind
    if (!loaded && !status && models) {
      return (
        <span className="flex h-8 items-center px-2 text-muted-foreground">
          <Spinner />
        </span>
      )
    }
    const installed = Boolean(status?.installed)
    const size = status?.bytes ?? 0
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground tabular-nums">
          {mine
            ? t('models.loading', { percent: Math.round(busy.progress * 100) })
            : installed
              ? size > 0
                ? t('models.downloaded', { size: fileSize(size) })
                : t('models.downloadedShort')
              : fileSize((gpu && model.gpuBytes) || model.approxBytes)}
        </span>
        {mine ? (
          <Button variant="outline" size="sm" onClick={() => void cancelLoad()}>
            <Square className="size-3 fill-current" />
            {t('models.stop')}
          </Button>
        ) : installed ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('models.remove')}
            title={t('models.remove')}
            loading={isRemoving}
            disabled={isRemoving}
            onClick={() => void remove(kind, model)}
          >
            <Trash2 />
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null || isRemoving}
            onClick={() => void load(kind)}
          >
            <Download />
            {t('models.load')}
          </Button>
        )}
      </div>
    )
  }

  const single = (kind: 'search' | 'ocr' | 'russian', model: ModelInfo) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2.5">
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
        <div role="radiogroup" aria-label={t('models.otherLanguages')} className="space-y-2">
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
        <div className="space-y-3 pt-2">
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
