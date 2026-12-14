import { expect, it } from 'vitest'
import { relayService } from './service'

it('matches relay grants by site or exact client label without conflating local apps', () => {
  expect(relayService({ site: 'www.chatgpt.com', name: 'ChatGPT Connector' })).toBe('chatgpt')
  expect(relayService({ site: 'claude.ai', name: 'Claude (dev)' })).toBe('claude')
  expect(relayService({ site: '', name: 'claude-ai' })).toBe('claude')
  expect(relayService({ site: '', name: 'ChatGPT' })).toBe('chatgpt')
  expect(relayService({ site: '', name: 'Claude Desktop' })).toBeNull()
  expect(relayService({ site: 'openai.com', name: 'Codex' })).toBeNull()
  expect(relayService({ site: 'chatgpt.com.example.org', name: 'ChatGPT' })).toBeNull()
})
