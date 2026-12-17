import {
  type DeviceFit,
  type DeviceHardware,
  fitVerdict,
  LOCAL_LLM_MODELS,
  type LocalLlmKey,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, cn } from '@fixnote/ui'
import { useQuery } from '@tanstack/react-query'
import { Cpu } from 'lucide-react'
import {
  cancelDeviceModelInstall,
  installDeviceModel,
  markDeviceHwChecked,
  removeDeviceModel,
  saveProvider,
  useLlm,
} from '../../lib/assistant/llm'
import { usePlatform } from '../../lib/platform'

const KEYS = Object.keys(LOCAL_LLM_MODELS) as LocalLlmKey[]

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`

const FIT_STYLE_MEASURED: Record<DeviceFit, string> = {
  good: 'bg-success/15 text-success',
  ok: 'bg-brand/15 text-brand',
  slow: 'bg-destructive/15 text-destructive',
}

const FIT_STYLE_ESTIMATED: Record<DeviceFit, string> = {
  good: 'border border-success/35 text-success',
  ok: 'border border-brand/35 text-brand',
  slow: 'border border-destructive/35 text-destructive',
}

/** The badge: measured speed (solid) or hardware estimate after explicit check (outlined). */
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
      className={cn(
        'rounded-full px-2 py-0.5 text-xs font-medium',
        measured ? FIT_STYLE_MEASURED[fit] : FIT_STYLE_ESTIMATED[fit],
      )}
      title={measured ? t('deviceModels.measured') : t('deviceModels.guessed')}
    >
      {measured ? t(`deviceModels.fit.${fit}`) : t(`deviceModels.estimated.${fit}`)}
      {measured && speed ? ` · ${Math.round(speed)} ${t('deviceModels.perSecond')}` : ''}
    </span>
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

/**
 * Settings → AI → On this device: the models that run in the app itself, each with its size,
 * opt-in hardware compatibility check, real measured speed after install, and Cancel / Use / Remove.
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
    <div className="space-y-2 pt-1">
      <p className="text-xs text-muted-foreground">{t('deviceModels.intro')}</p>

      {/* Opt-in compatibility check bar: never shows unverified guesses before the user asks. */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed bg-muted/35 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <Cpu className="size-3.5 shrink-0" />
          <span className="truncate">
            {hwChecked && hwSummary ? hwSummary : t('deviceModels.compatibilityPrompt')}
          </span>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-7 shrink-0 px-2.5 text-xs"
          loading={hwQuery.isFetching}
          onClick={() => void checkCompatibility()}
        >
          {hwChecked
            ? t('deviceModels.recheckCompatibility')
            : t('deviceModels.checkCompatibility')}
        </Button>
      </div>

      {KEYS.map((key) => {
        const model = LOCAL_LLM_MODELS[key]
        const has = installed.includes(key)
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
        const statusText = mine
          ? busy.phase === 'measuring'
            ? t('deviceModels.measuring')
            : busy.phase === 'preparing'
              ? t('deviceModels.preparing')
              : t('deviceModels.downloading', { percent: Math.round(busy.progress * 100) })
          : null

        return (
          <div
            key={key}
            className={cn(
              'flex items-center gap-3 rounded-lg border px-3.5 py-2.5',
              current === key && 'border-brand/60 bg-brand/5',
            )}
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{t(`deviceModels.models.${key}.name`)}</span>
                {verdict && (!mine || verdict.measured) && (
                  <FitBadge
                    fit={verdict.fit}
                    measured={verdict.measured}
                    speed={verdict.tokensPerSecond}
                  />
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {t(`deviceModels.models.${key}.body`)} · {gb(model.approxBytes)}
              </p>
              {mine && statusText && (
                <div className="space-y-1 pt-0.5">
                  <p className="text-xs text-muted-foreground tabular-nums">{statusText}</p>
                  <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        'h-full rounded-full bg-brand transition-[width] duration-200',
                        busy.phase !== 'downloading' && 'animate-pulse',
                      )}
                      style={{ width: `${Math.max(4, Math.round(busy.progress * 100))}%` }}
                    />
                  </div>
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
              <div className="flex shrink-0 gap-2">
                {current !== key && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void saveProvider({ kind: 'device', deviceModel: key })}
                  >
                    {t('deviceModels.use')}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(busy)}
                  onClick={() => void removeDeviceModel(key)}
                >
                  {t('deviceModels.remove')}
                </Button>
              </div>
            ) : (
              <Button
                size="sm"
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
      {error && <p className="text-xs text-destructive">{error}</p>}
      <p className="text-xs text-muted-foreground">{t('deviceModels.fallback')}</p>
    </div>
  )
}
