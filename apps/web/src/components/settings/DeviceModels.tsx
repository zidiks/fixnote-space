import {
  type DeviceFit,
  type DeviceHardware,
  fitVerdict,
  LOCAL_LLM_MODELS,
  type LocalLlmKey,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, cn, Logo } from '@fixnote/ui'
import { useQuery } from '@tanstack/react-query'
import { AlertCircle, Check, Cpu, RefreshCw, Sparkles, Trash2, WifiOff, Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  cancelDeviceModelInstall,
  type DeviceInstallState,
  installDeviceModel,
  markDeviceHwChecked,
  removeDeviceModel,
  saveProvider,
  useLlm,
} from '../../lib/assistant/llm'
import { usePlatform } from '../../lib/platform'

const KEYS = Object.keys(LOCAL_LLM_MODELS) as LocalLlmKey[]

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`

const formatBytes = (bytes: number) =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`

const FIT_DOT: Record<DeviceFit, string> = {
  good: 'bg-success',
  ok: 'bg-brand',
  slow: 'bg-destructive',
}

const MODEL_ICON: Record<LocalLlmKey, typeof Zap> = {
  small: Zap,
  standard: Sparkles,
  large: Cpu,
}

/** Quiet inline fit indicator: a small status dot plus muted text (used here and in ModelPicker). */
export function FitBadge({
  fit,
  measured,
  speed,
}: {
  fit: DeviceFit
  measured: boolean
  speed?: number | undefined
}) {
  const { t } = useTranslation()
  return (
    <span
      className="inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
      title={measured ? t('deviceModels.measured') : t('deviceModels.guessed')}
    >
      <span
        aria-hidden
        className={cn('size-1.5 shrink-0 rounded-full', FIT_DOT[fit], !measured && 'opacity-70')}
      />
      <span>
        {measured ? t(`deviceModels.fit.${fit}`) : t(`deviceModels.estimated.${fit}`)}
        {measured && speed ? ` · ${Math.round(speed)} ${t('deviceModels.perSecond')}` : ''}
      </span>
    </span>
  )
}

function ModelMark({
  modelKey,
  active,
  className,
}: {
  modelKey: LocalLlmKey
  active?: boolean
  className?: string
}) {
  const Icon = MODEL_ICON[modelKey]
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-11 shrink-0 items-center justify-center rounded-xl border bg-card shadow-xs transition-colors',
        active ? 'border-brand/45 text-brand' : 'text-foreground/75',
        className,
      )}
    >
      <Icon className="size-5 stroke-[1.75]" />
    </span>
  )
}

function LocalModelsIllustration() {
  return (
    <div
      aria-hidden
      className="relative mr-3 hidden w-60 shrink-0 self-stretch items-center justify-center @min-[520px]:flex"
    >
      <div className="absolute inset-0 [background-image:radial-gradient(var(--border)_1px,transparent_1px)] [background-size:9px_9px] [mask-image:radial-gradient(ellipse,black_35%,transparent_77%)]" />
      <div className="relative h-32 w-56">
        <svg
          aria-hidden
          className="absolute inset-0"
          viewBox="0 0 224 128"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity=".48"
        >
          <path d="M47 36Q72 36 83 63m-8-4 8 4 2-9M177 36Q152 36 141 63m8-4-8 4-2-9M112 40v12m-5-5 5 5 5-5" />
        </svg>
        <ModelMark modelKey="small" className="absolute top-4 left-0 size-10 -rotate-6" />
        <ModelMark modelKey="standard" className="absolute top-0 left-[94px] size-9 rounded-lg" />
        <ModelMark modelKey="large" className="absolute top-4 right-0 size-10 rotate-6" />
        <span className="absolute bottom-5 left-[87px] flex size-[50px] items-center justify-center rounded-2xl bg-brand text-brand-foreground shadow-sm">
          <Logo variant="mark" height={28} />
        </span>
      </div>
    </div>
  )
}

/** This device's hardware, read on demand once the person asks to check compatibility. */
export function useHardware(enabled = true) {
  const platform = usePlatform()
  return useQuery({
    queryKey: ['device-hardware'],
    queryFn: () => platform.localLlm?.().hardware() ?? null,
    staleTime: Number.POSITIVE_INFINITY,
    enabled: enabled && Boolean(platform.localLlm),
  })
}

function installStatusLine(
  busy: DeviceInstallState,
  elapsedSec: number,
  labels: {
    connecting: string
    downloading: (percent: number) => string
    compiling: (backend: string) => string
    compilingHint: string
    probing: (backend: string) => string
    fallback: string
    measuring: string
  },
): { primary: string; hint?: string } {
  const backend = busy.device === 'webgpu' ? 'GPU' : busy.device === 'wasm' ? 'CPU' : ''
  const secSuffix = elapsedSec >= 3 ? ` · ${elapsedSec}s` : ''

  switch (busy.stage) {
    case 'connecting':
      return { primary: `${labels.connecting}${secSuffix}` }
    case 'downloading': {
      const pct = Math.round(busy.progress * 100)
      const bytes =
        busy.loadedBytes && busy.totalBytes
          ? ` · ${formatBytes(busy.loadedBytes)} / ${formatBytes(busy.totalBytes)}`
          : ''
      return {
        primary: `${labels.downloading(pct)}${bytes}`,
      }
    }
    case 'compiling':
      return {
        primary: `${labels.compiling(backend || 'GPU')}${secSuffix}`,
        ...(elapsedSec >= 8 ? { hint: labels.compilingHint } : {}),
      }
    case 'probing':
      return {
        primary: `${labels.probing(backend || 'GPU')}${secSuffix}`,
      }
    case 'fallback':
      return { primary: `${labels.fallback}${secSuffix}` }
    case 'measuring':
      return { primary: `${labels.measuring}${secSuffix}` }
  }
}

/**
 * Settings → AI / Models → On this device: the models that run in the app itself,
 * styled to match the editorial Fixnote MCP layout.
 */
export function DeviceModels() {
  const { t } = useTranslation()
  const settings = useLlm((s) => s.settings)
  const installed = useLlm((s) => s.deviceModels)
  const speed = useLlm((s) => s.deviceSpeed)
  const hwChecked = useLlm((s) => s.deviceHwChecked)
  const busy = useLlm((s) => s.deviceInstall)
  const error = useLlm((s) => s.deviceInstallError)
  const hwQuery = useHardware(hwChecked)
  const hw = hwQuery.data as DeviceHardware | undefined
  const current = settings.kind === 'device' ? (settings.deviceModel ?? installed.at(-1)) : null

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!busy) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [busy])

  const checkCompatibility = async () => {
    await markDeviceHwChecked()
    await hwQuery.refetch()
  }

  const install = (key: LocalLlmKey) => {
    void installDeviceModel(key, undefined, { select: true }).catch(() => undefined)
  }

  const hwSummary = hw
    ? hw.gpu
      ? hw.appleSilicon
        ? t('deviceModels.hwAppleSilicon', { cores: hw.cores })
        : hw.discreteGpu
          ? t('deviceModels.hwDiscreteGpu', { cores: hw.cores })
          : t('deviceModels.hwGpu', { cores: hw.cores })
      : t('deviceModels.hwCpuOnly', { cores: hw.cores })
    : null

  return (
    <div className="@container space-y-6">
      {/* Hero card matching McpSection: summary + opt-in device check on the left, calm mark illustration on the right. */}
      <div className="rounded-xl border bg-muted/15">
        <div className="flex items-center justify-between">
          <div className="space-y-2 p-5">
            <h3 className="font-medium">{t('deviceModels.cardTitle')}</h3>
            <p className="max-w-sm text-sm text-muted-foreground">{t('deviceModels.intro')}</p>
            <Button
              className="mt-2 max-w-full"
              variant="outline"
              size="sm"
              loading={hwQuery.isFetching}
              title={hwChecked ? t('deviceModels.recheckCompatibility') : undefined}
              onClick={() => void checkCompatibility()}
            >
              {hwChecked && hwSummary ? (
                <>
                  <span className="truncate">{hwSummary}</span>
                  <RefreshCw className="size-3.5 shrink-0 text-muted-foreground" />
                </>
              ) : (
                <>
                  <Cpu className="size-3.5 shrink-0 text-muted-foreground" />
                  <span>{t('deviceModels.checkCompatibility')}</span>
                </>
              )}
            </Button>
          </div>
          <LocalModelsIllustration />
        </div>
      </div>

      {/* Model list: flat, spacious rows matching McpApps (icon card + copy + quiet status / outline button). */}
      <div className="space-y-5">
        {KEYS.map((key) => {
          const model = LOCAL_LLM_MODELS[key]
          const has = installed.includes(key)
          const active = current === key
          const measuredSpeed = speed[key]
          const verdict =
            measuredSpeed && measuredSpeed > 0
              ? fitVerdict(
                  key,
                  hw ?? {
                    gpu: false,
                    appleSilicon: false,
                    discreteGpu: false,
                    memoryGb: null,
                    cores: 4,
                  },
                  measuredSpeed,
                )
              : hwChecked && hw
                ? fitVerdict(key, hw)
                : null
          const mine = busy?.key === key
          const elapsedSec = mine ? Math.max(0, Math.floor((now - busy.stageStartedAt) / 1000)) : 0
          const status = mine
            ? installStatusLine(busy, elapsedSec, {
                connecting: t('deviceModels.stage.connecting'),
                downloading: (percent) => t('deviceModels.downloading', { percent }),
                compiling: (backend) => t('deviceModels.stage.compiling', { backend }),
                compilingHint: t('deviceModels.stage.compilingHint'),
                probing: (backend) => t('deviceModels.stage.probing', { backend }),
                fallback: t('deviceModels.stage.fallback'),
                measuring: t('deviceModels.measuring'),
              })
            : null
          const indeterminate = mine && busy.stage !== 'downloading'

          return (
            <div key={key} className="flex flex-wrap items-center gap-3">
              <ModelMark modelKey={key} active={active} />
              <div className="min-w-0 flex-1 basis-[200px] space-y-0.5">
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium">
                  <span>{t(`deviceModels.models.${key}.name`)}</span>
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">
                    {gb(model.approxBytes)}
                  </span>
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t(`deviceModels.models.${key}.body`)}
                </p>
                {verdict && (!mine || verdict.measured) && (
                  <div className="pt-0.5">
                    <FitBadge
                      fit={verdict.fit}
                      measured={verdict.measured}
                      speed={verdict.tokensPerSecond}
                    />
                  </div>
                )}
                {mine && status && (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-xs text-muted-foreground tabular-nums">{status.primary}</p>
                    <div className="h-1 w-full max-w-xs overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn(
                          'h-full rounded-full bg-brand transition-[width] duration-200',
                          indeterminate && 'animate-pulse',
                        )}
                        style={{
                          width: `${Math.max(4, Math.round(busy.progress * 100))}%`,
                        }}
                      />
                    </div>
                    {status.hint && (
                      <p className="text-[11px] text-muted-foreground/80">{status.hint}</p>
                    )}
                  </div>
                )}
              </div>

              {mine ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => cancelDeviceModelInstall()}
                >
                  {t('common.cancel')}
                </Button>
              ) : has ? (
                <div className="flex shrink-0 items-center gap-1.5">
                  {active ? (
                    <span
                      role="status"
                      className="flex items-center gap-1 pr-1 text-xs text-muted-foreground"
                    >
                      <Check className="size-4 text-brand" />
                      {t('deviceModels.active')}
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void saveProvider({ kind: 'device', deviceModel: key })}
                    >
                      {t('deviceModels.use')}
                    </Button>
                  )}
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t('deviceModels.remove')}
                    title={t('deviceModels.remove')}
                    disabled={Boolean(busy)}
                    onClick={() => void removeDeviceModel(key)}
                  >
                    <Trash2 className="size-4 text-muted-foreground" />
                  </Button>
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  disabled={Boolean(busy)}
                  onClick={() => install(key)}
                >
                  {t('deviceModels.install')}
                </Button>
              )}
            </div>
          )
        })}
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-destructive/25 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Calm offline footer card matching the bottom row in McpSection. */}
      <div className="flex items-start gap-3 rounded-xl border px-4 py-3">
        <WifiOff className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="space-y-0.5">
          <p className="text-sm font-medium">{t('deviceModels.offlineTitle')}</p>
          <p className="text-xs text-muted-foreground">{t('deviceModels.fallback')}</p>
        </div>
      </div>
    </div>
  )
}
