import { describe, expect, it } from 'vitest'
import { buildChatEmptyActions } from './empty-actions'

describe('buildChatEmptyActions', () => {
  it('tailors actions for regular, daily, link, and skill notes when scoped to a note', () => {
    const regular = buildChatEmptyActions({
      scope: { kind: 'note', id: 'n1', title: 'Spec' },
      scopeMode: 'auto',
      route: { kind: 'note', id: 'n1' },
      openNote: { id: 'n1', type: 'text' },
    })
    expect(regular.map((a) => a.id)).toEqual([
      'note-summary',
      'note-tasks',
      'note-translate',
      'note-insights',
    ])
    expect(regular.find((a) => a.id === 'note-translate')?.mode).toBe('prefill')

    const daily = buildChatEmptyActions({
      scope: { kind: 'note', id: 'd1', title: 'Today' },
      scopeMode: 'auto',
      route: { kind: 'note', id: 'd1' },
      openNote: { id: 'd1', type: 'daily' },
    })
    expect(daily.map((a) => a.id)).toContain('daily-tasks')
    expect(daily.map((a) => a.id)).toContain('daily-prioritize')

    const link = buildChatEmptyActions({
      scope: { kind: 'note', id: 'l1', title: 'Article' },
      scopeMode: 'auto',
      route: { kind: 'note', id: 'l1' },
      openNote: { id: 'l1', type: 'text', url: 'https://example.com' },
    })
    expect(link.map((a) => a.id)).toContain('link-summary')
    expect(link.map((a) => a.id)).toContain('link-related')

    const skill = buildChatEmptyActions({
      scope: { kind: 'note', id: 's1', title: 'Release' },
      scopeMode: 'auto',
      route: { kind: 'note', id: 's1' },
      openNote: {
        id: 's1',
        type: 'text',
        skill: {
          name: 'Release',
          slug: 'release',
          description: '',
          version: 1,
          scope: 'global',
          status: 'active',
        },
      },
    })
    expect(skill.map((a) => a.id)).toContain('skill-improve')
    expect(skill.map((a) => a.id)).toContain('skill-tests')
  })

  it('tailors actions for folders and switches cleanly when scopeMode is explicitly all', () => {
    const folder = buildChatEmptyActions({
      scope: { kind: 'folder', id: 'f1', name: 'Work' },
      scopeMode: 'auto',
      route: { kind: 'folder', id: 'f1' },
    })
    expect(folder.map((a) => a.id)).toEqual([
      'folder-summary',
      'folder-tasks',
      'folder-insights',
      'folder-brief',
    ])

    const forcedAll = buildChatEmptyActions({
      scope: { kind: 'all' },
      scopeMode: 'all',
      route: { kind: 'links' },
    })
    // Explicit "All notes" scope uses workspace-wide actions rather than links-only actions.
    expect(forcedAll.map((a) => a.id)).toEqual([
      'all-tasks',
      'all-recap',
      'all-insights',
      'all-organize',
    ])

    const linksRoute = buildChatEmptyActions({
      scope: { kind: 'all' },
      scopeMode: 'auto',
      route: { kind: 'links' },
    })
    expect(linksRoute.map((a) => a.id)).toContain('links-summary')
    expect(linksRoute.map((a) => a.id)).toContain('links-group')
  })
})
