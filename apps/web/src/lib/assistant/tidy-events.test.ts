import type { AuditLog, Tidy, TidySuggestion } from '@fixnote/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { track } from '../analytics'
import { acceptWithUndo, runTidy } from './tidy'

vi.mock('../analytics', () => ({ track: vi.fn() }))
vi.mock('./assistant', () => ({ providerLabel: () => 'test' }))
vi.mock('./llm', () => ({ llm: async () => ({ ok: false, reason: 'signed-out' }) }))

describe('Tidy events', () => {
  const suggestion: TidySuggestion = {
    id: 'private-id',
    noteId: 'private-note',
    noteTitle: 'Before',
    kind: 'title',
    title: 'After',
  }
  const accept = vi.fn()
  const deps = {
    audit: {} as AuditLog,
    tidy: { accept, pendingCount: async () => 0 } as unknown as Tidy,
    refresh: async () => {},
  }
  beforeEach(() => {
    vi.clearAllMocks()
    accept.mockResolvedValue('private-action')
  })

  it('records an unavailable model only after a manual scan', async () => {
    await runTidy(deps.tidy, { set: async () => {} })
    expect(vi.mocked(track).mock.calls).toEqual([['tidy_started'], ['tidy_failed']])
  })

  it('skips background changes and no-ops, counts a user batch once without its contents', async () => {
    await acceptWithUndo([suggestion], deps, { silentToast: true })
    const opts = { userInitiated: true, silentToast: true }
    accept.mockResolvedValueOnce(null)
    await acceptWithUndo([suggestion], deps, opts)
    expect(track).not.toHaveBeenCalled()
    await acceptWithUndo([suggestion, suggestion], deps, opts)
    expect(vi.mocked(track).mock.calls).toEqual([['tidy_applied']])
  })
})
