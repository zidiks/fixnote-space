import { MCP_ACCESS_KEY, type McpAccess, parseMcpAccess, readMcpSavings } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, cn } from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Check, ChevronDown, ChevronRight, Copy, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useUi } from '../../app/store'
import { track } from '../../lib/analytics'
import { useDb } from '../../lib/db'
import { kvStore } from '../../lib/kv'
import { usePlatform } from '../../lib/platform'
import { remoteAccessChanged } from '../../lib/remote-mcp/bridge'
import { formatCompactTokens, MCP_SAVINGS_QUERY_KEY } from '../McpSavingsModal'
import { AutostartSetting } from './GeneralSection'
import { McpApp, McpApps, McpIllustration } from './McpApps'
import { McpScopePicker } from './McpScopePicker'
import { RemoteMcpCard } from './RemoteMcpCard'

const CLIENTS = [
  ['claude', 'Claude Desktop'],
  ['cursor', 'Cursor'],
  ['codex', 'Codex'],
] as const
type Client = (typeof CLIENTS)[number][0]
const ACCESS: readonly McpAccess[] = ['off', 'read', 'write', 'full']
const KEY = ['mcp', 'access'] as const

/**
 * What MCP apps may do with the notes (also remote ones, see RemoteMcpCard) and, in the desktop
 * app, adding the local server to Claude Desktop, Cursor and Codex.
 */
export function McpSection() {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage
  const prefix = lang === 'ru' || lang === 'es' ? `/${lang}` : ''
  const [permissions, setPermissions] = useState(false)
  const platform = usePlatform()
  const { driver } = useDb()
  const qc = useQueryClient()
  const kv = kvStore(driver)
  const mcp = platform.mcp
  const [connecting, setConnecting] = useState<Client | null>(null)
  const info = useQuery({
    queryKey: ['mcp', 'info'],
    queryFn: () => mcp?.info() ?? null,
    enabled: Boolean(mcp),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 15_000,
  }).data
  const access =
    useQuery({
      queryKey: KEY,
      queryFn: async () => parseMcpAccess(await kv.get(MCP_ACCESS_KEY)),
    }).data ?? 'read'
  const savings = useQuery({
    queryKey: MCP_SAVINGS_QUERY_KEY,
    queryFn: () => readMcpSavings(driver),
    staleTime: 30_000,
  }).data
  const openSavingsModal = useUi((s) => s.setSavingsModalOpen)

  const setAccess = async (value: McpAccess) => {
    await kv.set(MCP_ACCESS_KEY, value)
    remoteAccessChanged(value)
    await qc.invalidateQueries({ queryKey: KEY })
  }
  const connect = async (client: Client) => {
    if (!mcp) return
    setConnecting(client)
    track('mcp_setup_started')
    try {
      const path = await mcp.connect(client)
      await qc.invalidateQueries({ queryKey: ['mcp', 'info'] })
      track('mcp_connected')
      toast(t('mcp.connected', { path }))
    } catch (err) {
      track('mcp_failed')
      const message = err instanceof Error ? err.message : String(err)
      if (message === 'not-built' || message === 'not-installed') toast.error(t(`mcp.${message}`))
      else toast.error(message)
    } finally {
      setConnecting(null)
    }
  }
  const copy = async () => {
    const snippet = JSON.stringify(
      { mcpServers: { fixnote: { command: info?.command ?? 'fixnote-mcp', args: [] } } },
      null,
      2,
    )
    await navigator.clipboard.writeText(snippet)
    toast(t('mcp.copied'))
  }

  return (
    <div className="@container space-y-7">
      <div className="rounded-xl border bg-muted/15">
        <div className="flex items-center justify-between">
          <div className="space-y-2 p-5">
            <h3 className="font-medium">{t('mcp.title')}</h3>
            <p className="max-w-sm text-sm text-muted-foreground">{t('mcp.body')}</p>
            <Button
              className="mt-2"
              variant="outline"
              size="sm"
              aria-expanded={permissions}
              onClick={() => setPermissions(!permissions)}
            >
              {t('mcp.access')} · {t(`mcp.${access}`)}
              <ChevronDown className={cn(permissions && 'rotate-180')} />
            </Button>
          </div>
          <McpIllustration />
        </div>
        {permissions ? (
          <div className="space-y-3 border-t p-5">
            {/* Access and scope apply to remote access too (docs/remote-mcp.md), so also on the web. */}
            <div className="space-y-1.5">
              <span className="block text-sm">{t('mcp.access')}</span>
              <fieldset
                aria-label={t('mcp.access')}
                className="inline-flex flex-wrap max-w-full rounded-lg border p-0.5"
              >
                {ACCESS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    aria-pressed={access === a}
                    onClick={() => void setAccess(a)}
                    className={cn(
                      'whitespace-nowrap rounded-md px-3 py-1 text-[13px] text-muted-foreground',
                      access === a && 'bg-accent font-medium text-foreground',
                    )}
                  >
                    {t(`mcp.${a}`)}
                  </button>
                ))}
              </fieldset>
            </div>
            {access === 'write' || access === 'full' ? (
              <p className="max-w-md text-xs text-muted-foreground">
                {t(access === 'full' ? 'mcp.fullNote' : 'mcp.writeNote')}
              </p>
            ) : null}
            {access !== 'off' ? <McpScopePicker /> : null}
          </div>
        ) : null}
      </div>
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-56 space-y-1">
            <h3 className="font-medium">{t('mcp.local')}</h3>
            <p className="text-sm text-muted-foreground">
              {t(mcp ? 'mcp.localHint' : 'mcp.webOnly')}
            </p>
          </div>
          {!mcp ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void platform.openExternal(`https://fixnote.space${prefix}/download/`)}
            >
              {t('mcp.download')}
              <ArrowUpRight />
            </Button>
          ) : null}
        </div>
        {mcp && info && !info.built ? (
          <p className="text-sm text-muted-foreground">{t('mcp.notBuilt')}</p>
        ) : (
          <McpApps>
            {CLIENTS.map(([client, name]) => (
              <McpApp key={client} app={client} name={name}>
                {info?.configured?.includes(client) ? (
                  <span
                    role="status"
                    className="flex items-center gap-1 text-xs text-muted-foreground"
                  >
                    <Check className="size-4 text-brand" />
                    {t('mcp.configured')}
                  </span>
                ) : mcp ? (
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={t(`mcp.${client}`)}
                    disabled={!info || access === 'off' || connecting !== null}
                    loading={connecting === client}
                    onClick={() => void connect(client)}
                  >
                    {t('mcp.add')}
                  </Button>
                ) : null}
              </McpApp>
            ))}
            <McpApp app="manual" name={t('mcp.other')}>
              {mcp ? (
                <Button
                  aria-label={t('mcp.copy')}
                  variant="outline"
                  size="sm"
                  disabled={!info || access === 'off'}
                  onClick={() => void copy()}
                >
                  <Copy /> JSON
                </Button>
              ) : null}
            </McpApp>
          </McpApps>
        )}
        {platform.autostart ? <AutostartSetting /> : null}
      </section>
      <RemoteMcpCard accessOff={access === 'off'} />
      {savings?.showInSettings ? (
        <button
          type="button"
          onClick={() => openSavingsModal(true)}
          className="flex w-full items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/60"
        >
          <div className="flex items-center gap-2.5">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-brand/12 text-brand">
              <Sparkles className="size-3.5" />
            </span>
            <div>
              <div className="text-[13px] font-medium text-foreground">
                {t('mcp.savingsRowTitle', {
                  tokens: formatCompactTokens(
                    savings.week.totalTokens > 0
                      ? savings.week.totalTokens
                      : savings.allTime.totalTokens,
                  ),
                })}
              </div>
              <div className="text-[11.5px] text-muted-foreground">
                {savings.week.totalTokens > 0
                  ? t('mcp.savingsRowWeek')
                  : t('mcp.savingsRowAllTime')}
              </div>
            </div>
          </div>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        </button>
      ) : null}
    </div>
  )
}
