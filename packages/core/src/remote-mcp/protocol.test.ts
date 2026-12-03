import { describe, expect, it } from 'vitest'
import {
  isReadCall,
  negotiateProtocol,
  parseFromDevice,
  parseToDevice,
  REMOTE_TOOLS,
  remoteToolList,
} from './protocol'

describe('remote MCP protocol', () => {
  it('lists reading, changing notes and new folders, never deleting, daily_note without append', () => {
    const tools = remoteToolList()
    const names = tools.map((t) => t.name)
    expect(names).toEqual([...REMOTE_TOOLS])
    expect(names).not.toContain('delete_note')
    expect(names).not.toContain('delete_folder')
    expect(names).not.toContain('rename_folder')
    const reads = tools.filter((t) => t.annotations.readOnlyHint).map((t) => t.name)
    expect(reads).toEqual([
      'search_notes',
      'get_note',
      'list_recent',
      'list_folders',
      'daily_note',
      'list_skills',
      'get_skill',
    ])
    const replaces = tools.filter((t) => t.annotations.destructiveHint).map((t) => t.name)
    expect(replaces).toEqual(['edit_note', 'update_note'])
    const daily = tools.find((t) => t.name === 'daily_note')
    expect(Object.keys(daily?.inputSchema.properties ?? {})).toEqual(['date'])

    // Filtering by access level hides disallowed tools from tools/list.
    expect(remoteToolList('off')).toEqual([])
    expect(remoteToolList('read').map((t) => t.name)).toEqual(reads)
    expect(remoteToolList('write').map((t) => t.name)).toEqual([...REMOTE_TOOLS])
    expect(remoteToolList('full').map((t) => t.name)).toEqual([...REMOTE_TOOLS])
  })

  it('parses only well-formed messages', () => {
    expect(parseToDevice('nope')).toBeNull()
    expect(parseToDevice('{"type":"call","id":"1"}')).toBeNull()
    expect(parseToDevice('{"type":"call","id":"1","tool":"get_note","args":[1]}')).toEqual({
      type: 'call',
      id: '1',
      tool: 'get_note',
      args: {},
      client: { id: '', name: '' },
      scope: null,
    })
    expect(
      parseFromDevice(
        '{"type":"result","id":"1","content":[{"type":"text","text":"ok"},{"type":"image"}]}',
      ),
    ).toEqual({ type: 'result', id: '1', content: [{ type: 'text', text: 'ok' }], isError: false })
    expect(
      parseFromDevice(
        '{"type":"hello","device":"PC","kind":"desktop","syncedAt":9,"serving":true}',
      ),
    ).toEqual({ type: 'hello', device: 'PC', kind: 'desktop', syncedAt: 9, serving: true })
    expect(parseFromDevice('{"type":"scope","scope":{"folders":["a",1]}}')).toEqual({
      type: 'scope',
      scope: { folders: ['a'], notes: [] },
    })
    expect(isReadCall('get_note', {})).toBe(true)
    expect(isReadCall('daily_note', { append: 'x' })).toBe(false)
    expect(isReadCall('create_note', {})).toBe(false)
    expect(isReadCall('edit_note', {})).toBe(false)
    expect(isReadCall('delete_note', {})).toBe(false)
    expect(isReadCall('create_folder', {})).toBe(false)
  })

  it('answers initialize with a version both sides know', () => {
    expect(negotiateProtocol('2025-06-18')).toBe('2025-06-18')
    expect(negotiateProtocol('1999-01-01')).toBe('2025-11-25')
  })
})
