import { MCP_REMOTE_KEY, remoteLog } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, Input, Spinner } from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Copy } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useUi } from '../../app/store'
import { sharedContext, useAccount } from '../../lib/account/account'
import { track } from '../../lib/analytics'
import { useLlm } from '../../lib/assistant/llm'
import { useDb } from '../../lib/db'
import { kvStore } from '../../lib/kv'
import { withPro } from '../../lib/plan'
import {
  REMOTE_KEY,
  REMOTE_LOG,
  REMOTE_OVERVIEW,
  remoteMcpApi,
  remoteScopeChanged,
  useRemoteEnabled,
  useRemoteMcp,
} from '../../lib/remote-mcp/bridge'
import { relayService } from '../../lib/remote-mcp/service'
import { formatRelative } from '../../lib/time'
import { actionKey } from '../RemoteActivityPill'
import { McpApp, McpApps } from './McpApps'

const SERVICES = [
  ['chatgpt', 'ChatGPT'],
  ['claude', 'claude.ai'],
] as const

/**
 * Remote access for ChatGPT, claude.ai and other remote MCP apps (docs/remote-mcp.md): on/off for
 * this device, the address to paste, the apps let in (with Revoke) and what passes the server.
 */
export function RemoteMcpCard({ accessOff }: { accessOff: boolean }) {
  const [guide, setGuide] = useState<'claude' | 'chatgpt' | null>(null)
  const { t, i18n } = useTranslation()
  const { driver } = useDb()
  const qc = useQueryClient()
  const phase = useAccount((s) => s.phase)
  const localOnly = useLlm((s) => s.localOnly)
  const status = useRemoteMcp((s) => s.status)
  const enabled = useRemoteEnabled()
  const api = phase === 'ready' && !localOnly ? remoteMcpApi() : null
  const [revoking, setRevoking] = useState<string | null>(null)
  const overview = useQuery({
    queryKey: [...REMOTE_OVERVIEW, api ? sharedContext()?.userId : null],
    staleTime: 0,
    refetchOnWindowFocus: true,
    queryFn: () => api?.overview() ?? { clients: [], devices: [] },
    enabled: Boolean(api),
    refetchInterval: 30_000,
  })
  const log =
    useQuery({ queryKey: REMOTE_LOG, queryFn: () => remoteLog(driver), enabled: enabled }).data ??
    []

  const setEnabled = async (on: boolean) => {
    qc.setQueryData(REMOTE_KEY, on)
    await kvStore(driver).set(MCP_REMOTE_KEY, on ? '1' : '0')
    await qc.invalidateQueries({ queryKey: REMOTE_KEY })
    if (on) {
      await remoteScopeChanged(driver)
      track('mcp_remote_enabled')
    }
  }
  const copy = async () => {
    if (!api) return
    await navigator.clipboard.writeText(api.serverUrl)
    track('mcp_link_copied')
    toast(t('remoteMcp.copied'))
  }
  const revoke = async (id: string, name: string) => {
    if (!api) return
    setRevoking(id)
    try {
      await api.revoke(id)
      toast(t('remoteMcp.revoked', { name }))
      await qc.invalidateQueries({ queryKey: REMOTE_OVERVIEW })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setRevoking(null)
    }
  }

  const action =
    phase === 'disabled' ? null : localOnly ? (
      <span className="text-sm text-muted-foreground">{t('capture.localOnly')}</span>
    ) : !api ? (
      <Button variant="outline" size="sm" onClick={() => useUi.getState().openSettings('account')}>
        {t('capture.signIn')}
      </Button>
    ) : enabled ? (
      <Button variant="ghost" size="sm" onClick={() => void setEnabled(false)}>
        {t('remoteMcp.turnOff')}
      </Button>
    ) : (
      <Button
        variant="outline"
        size="sm"
        disabled={accessOff}
        onClick={() => withPro('integrations', () => void setEnabled(true))}
      >
        {t('remoteMcp.turnOn')}
      </Button>
    )

  const list = api ? (overview.data?.clients ?? []) : []
  const authorized = new Set(list.map(relayService))
  const devices = (overview.data?.devices ?? []).filter((d) => d.serving)
  const settings =
    api && !localOnly ? (
      <div className="space-y-4">
        {enabled ? (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-sm">
              {status === 'connecting' ? <Spinner /> : null}
              <span className={status === 'online' ? '' : 'text-muted-foreground'}>
                {t(`remoteMcp.status_${status}`)}
              </span>
            </p>

            <div className="space-y-1.5">
              <span className="block text-sm">{t('remoteMcp.url')}</span>
              <div className="flex gap-2">
                <Input readOnly value={api.serverUrl} onFocus={(e) => e.currentTarget.select()} />
                <Button variant="outline" size="sm" onClick={() => void copy()}>
                  <Copy />
                  {t('remoteMcp.copy')}
                </Button>
              </div>
              <p className="max-w-md text-xs text-muted-foreground">{t('remoteMcp.urlHint')}</p>
            </div>
          </div>
        ) : null}
        {enabled || list.length ? (
          <div className="space-y-1.5">
            <span className="block text-sm">{t('remoteMcp.clients')}</span>
            {overview.isLoading ? (
              <Spinner />
            ) : list.length ? (
              <ul className="divide-y rounded-lg border">
                {list.map((c) => (
                  <li key={c.id} className="flex items-center gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">
                        {c.name}
                        {c.site ? <span className="text-muted-foreground"> · {c.site}</span> : null}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {c.lastUsed
                          ? t('remoteMcp.lastUsed', {
                              time: formatRelative(c.lastUsed, i18n.resolvedLanguage),
                            })
                          : t('remoteMcp.neverUsed')}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={revoking !== null && revoking !== c.id}
                      loading={revoking === c.id}
                      onClick={() => void revoke(c.id, c.name)}
                    >
                      {t('remoteMcp.revoke')}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t('remoteMcp.noClients')}</p>
            )}
          </div>
        ) : null}
        <details className="space-y-1.5">
          <summary className="cursor-pointer text-sm">{t('remoteMcp.devices')}</summary>
          {devices.length ? (
            <ul className="space-y-0.5 text-sm">
              {devices.map((d) => (
                <li key={`${d.device}-${d.connectedAt}`} className="flex items-center gap-2">
                  <span className="size-1.5 shrink-0 rounded-full bg-brand" aria-hidden />
                  <span className="truncate">{d.device || '—'}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t('remoteMcp.noDevices')}</p>
          )}
          {enabled ? null : (
            <p className="text-sm text-muted-foreground">{t('remoteMcp.thisDeviceOff')}</p>
          )}
          <p className="max-w-md text-xs text-muted-foreground">{t('remoteMcp.multiDevice')}</p>
          <p className="max-w-md text-xs text-muted-foreground">{t('remoteMcp.scopeNote')}</p>
        </details>
        {enabled && log.length ? (
          <div className="space-y-1.5">
            <span className="block text-sm">{t('remoteMcp.recent')}</span>
            <ul className="space-y-0.5 text-xs text-muted-foreground">
              {log.slice(0, 5).map((e) => (
                <li key={`${e.at}-${e.tool}`}>
                  {formatRelative(e.at, i18n.resolvedLanguage)} · {e.client} ·{' '}
                  {t(actionKey(e.tool))}
                  {e.ok ? '' : ` · ${t('remoteMcp.refused')}`}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="max-w-md text-xs text-muted-foreground">{t('remoteMcp.privacy')}</p>
      </div>
    ) : undefined

  return (
    <section className="space-y-4 border-t pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-56 space-y-1">
          <h3 className="font-medium">{t('remoteMcp.title')}</h3>
          <p className="text-sm text-muted-foreground">
            {phase === 'disabled' ? t('remoteMcp.unavailable') : t('remoteMcp.body')}
          </p>
        </div>
        {action}
      </div>
      {phase !== 'disabled' && !localOnly ? (
        <>
          <McpApps>
            {SERVICES.map(([app, name]) => {
              const granted = authorized.has(app)
              const label = t(granted ? 'remoteMcp.authorized' : 'remoteMcp.guide')
              return (
                <McpApp key={app} app={app} name={name}>
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1 px-1.5 text-xs"
                    aria-expanded={guide === app}
                    aria-label={`${label} · ${name}`}
                    onClick={() => setGuide(guide === app ? null : app)}
                  >
                    {granted ? <Check className="text-brand" /> : null}
                    {label}
                    <ChevronDown className={guide === app ? 'rotate-180' : ''} />
                  </Button>
                </McpApp>
              )
            })}
          </McpApps>
          {guide ? (
            <p className="rounded-lg bg-muted/50 p-3 text-sm">{t(`remoteMcp.${guide}Setup`)}</p>
          ) : null}
          {settings}
        </>
      ) : null}
    </section>
  )
}
