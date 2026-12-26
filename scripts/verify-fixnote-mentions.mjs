import assert from 'node:assert/strict'
import test from 'node:test'
import { classify, prompts, summarize } from './fixnote-mentions.mjs'

test('separate citations, brand mentions and misleading domains', () => {
  const status = (answer, ...sources) => classify({ answer, sources }).status
  assert.equal(status('Fixnote.'), 'ambiguous')
  assert.equal(status('Fixnote.app.'), 'check_domain')
  assert.equal(status('See fixnote.space.'), 'confirmed')
  assert.equal(status('See this', 'https://fixnote.space/features/mcp/'), 'citation_only')
  assert.equal(status('Fixnote', 'https://app.fixnote.space/'), 'confirmed')
  assert.equal(status('Other', 'https://fixnote.space.example.com/'), 'absent')
  assert.equal(status('See fixnote.space.evil'), 'ambiguous')
  assert.equal(status('Fixnote', 'https://fixnote.com/'), 'check_domain')
  assert.equal(status('my-fixnote-helper'), 'absent')
})

test('deduplicate within platform and window, ignore invalid data and keep gaps separate', () => {
  const answer = {
    id: prompts[0].id,
    provider: 'chatgpt',
    date: '2026-01-30',
    answer: 'Other',
    sources: ['https://example.org/a?tracking=x#ref'],
  }
  const report = summarize(
    [
      answer,
      { ...answer, date: '2026-01-31', answer: 'Fixnote.space' },
      { ...answer, date: '2026-01-04', id: prompts[1].id },
      { ...answer, date: '2026-01-03' },
      { ...answer, provider: 'claude' },
      { ...answer, prompt: 'Wrong prompt' },
      { ...answer, date: '2026-02-01' },
      { ...answer, sources: ['invalid'] },
      null,
    ],
    '2026-01-31',
  )
  const [now, previous] = report.windows
  assert.equal(report.invalidRows, 4)
  assert.equal(now.platforms.chatgpt.checked, 2)
  assert.equal(now.platforms.chatgpt.share, 0.5)
  assert.equal(now.platforms.claude.confirmed, 0)
  assert.equal(now.platforms.perplexity.confirmed, null)
  assert.equal(now.platforms.perplexity.missing, 25)
  assert.deepEqual(now.topThirdParty, [['https://example.org/a', 3]])
  assert.equal(previous.platforms.chatgpt.checked, 1)
  assert.equal(previous.platforms.chatgpt.confirmed, 0)
})
