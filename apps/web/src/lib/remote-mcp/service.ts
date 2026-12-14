import type { RemoteMcpClient } from './api'

// Presentation only. Authorization and revocation always use the OAuth client id.
export function relayService({ site, name }: Pick<RemoteMcpClient, 'site' | 'name'>) {
  const host = site.toLowerCase().replace(/^www\./, '')
  const label = name.trim().toLowerCase()
  if (host === 'chatgpt.com' || host === 'chat.openai.com') return 'chatgpt'
  if (host === 'claude.ai') return 'claude'
  if ((!host || host === 'openai.com') && /^(chatgpt|openai chatgpt)$/.test(label)) return 'chatgpt'
  if ((!host || host === 'anthropic.com') && /^(claude|claude[. -]ai)$/.test(label)) return 'claude'
  return null
}
