import { MCP_ACCESS_KEY, type McpAccess, parseMcpAccess, readMcpSavings } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, cn } from '@fixnote/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Copy, Plug, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useUi } from '../../app/store'
import { useDb } from '../../lib/db'
import { kvStore } from '../../lib/kv'
import { usePlatform } from '../../lib/platform'
import { remoteAccessChanged } from '../../lib/remote-mcp/bridge'
import { formatCompactTokens, MCP_SAVINGS_QUERY_KEY } from '../McpSavingsModal'
import { McpScopePicker } from './McpScopePicker'

const ACCESS: readonly McpAccess[] = ['off', 'read', 'write', 'full']
const KEY = ['mcp', 'access'] as const

/**
 * What MCP apps may do with the notes (also remote ones, see RemoteMcpCard) and, in the desktop
 * app, adding the local server to Claude Desktop, Cursor and Codex.
 */
export function McpSection() {
  const { t } = useTranslation()
  const platform = usePlatform()
  const { driver } = useDb()
  const qc = useQueryClient()
  const kv = kvStore(driver)
  const mcp = platform.mcp
  const [connecting, setConnecting] = useState<'claude' | 'cursor' | 'codex' | null>(null)
  const info = useQuery({
    queryKey: ['mcp', 'info'],
    queryFn: () => mcp?.info() ?? null,
    enabled: Boolean(mcp),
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
  const connect = async (client: 'claude' | 'cursor' | 'codex') => {
    setConnecting(client)
    try {
      const path = (await mcp?.connect(client)) ?? ''
      toast(t('mcp.connected', { path }))
    } catch (err) {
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
    <div className="space-y-3">
      <div className="space-y-1.5">
        <h3 className="font-medium">{t('mcp.title')}</h3>
        <p className="max-w-md text-sm text-muted-foreground">{t('mcp.body')}</p>
      </div>
      {/* Access and scope apply to remote access too (docs/remote-mcp.md), so also on the web. */}
      <div className="space-y-1.5">
        <span className="block text-sm">{t('mcp.access')}</span>
        <div
          role="radiogroup"
          aria-label={t('mcp.access')}
          className="inline-flex max-w-full rounded-lg border p-0.5"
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
        </div>
      </div>
      {access === 'write' || access === 'full' ? (
        <p className="max-w-md text-xs text-muted-foreground">
          {t(access === 'full' ? 'mcp.fullNote' : 'mcp.writeNote')}
        </p>
      ) : null}
      {access !== 'off' ? <McpScopePicker /> : null}
      {!mcp ? (
        <p className="text-sm text-muted-foreground">{t('mcp.webOnly')}</p>
      ) : info && !info.built ? (
        <p className="text-sm text-muted-foreground">{t('mcp.notBuilt')}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={access === 'off' || connecting !== null}
            loading={connecting === 'claude'}
            onClick={() => void connect('claude')}
          >
            <Plug />
            {t('mcp.claude')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={access === 'off' || connecting !== null}
            loading={connecting === 'cursor'}
            onClick={() => void connect('cursor')}
          >
            <Plug />
            {t('mcp.cursor')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={access === 'off' || connecting !== null}
            loading={connecting === 'codex'}
            onClick={() => void connect('codex')}
          >
            <Plug />
            {t('mcp.codex')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void copy()}>
            <Copy />
            {t('mcp.copy')}
          </Button>
        </div>
      )}
      {savings?.showInSettings ? (
        <button
          type="button"
          onClick={() => openSavingsModal(true)}
          className="flex w-full max-w-md items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/60"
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
