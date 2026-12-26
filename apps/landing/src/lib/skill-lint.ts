import { isMap, isScalar, parseDocument } from 'yaml'

// Only the small metadata block is parsed. The instructions are opaque, including HTML and code.
export const maxBytes = 256 * 1024
export const maxHeader = 16 * 1024
export const issueKeys = [
  'empty',
  'large',
  'header',
  'close',
  'yaml',
  'name',
  'description',
  'body',
  'compatibility',
] as const
export type Problem = (typeof issueKeys)[number]
export type Check = { problems: Problem[]; fixed?: string; yamlLine?: number }

function candidate(value: string) {
  const normalized = value
    .toLowerCase()
    .replace(/[^\p{Ll}\p{Lo}\p{Nd}]+/gu, '-')
    .replace(/^-+/, '')
  return Array.from(normalized).slice(0, 64).join('').replace(/-+$/, '')
}

export function inspectSkill(raw: string): Check {
  if (new TextEncoder().encode(raw).length > maxBytes) return { problems: ['large'] }
  if (!raw.trim()) return { problems: ['empty'] }
  const source = raw.replace(/^\uFEFF/, '')
  const nl = source.includes('\r\n') ? '\r\n' : '\n'
  const start = /^---[ \t]*\r?\n/.exec(source)
  if (!start) {
    // Don't guess where a malformed header ends.
    if (/^\s*(?:---|name:|description:)/.test(source)) return { problems: ['header'] }
    const heading = source.match(/^#\s+([^\r\n]+)/m)?.[1] ?? ''
    const name = candidate(heading) || 'my-skill'
    return {
      problems: ['header'],
      fixed: ['---', `name: ${JSON.stringify(name)}`, 'description: ""', '---', '', source].join(
        nl,
      ),
    }
  }
  const tail = source.slice(start[0].length)
  const end = /^---[ \t]*(?:\r?\n|$)/m.exec(tail)
  if (!end) return { problems: ['close'] }
  if (end.index > maxHeader) return { problems: ['large'] }
  const header = tail.slice(0, end.index)
  const body = tail.slice(end.index + end[0].length)
  try {
    const doc = parseDocument(header, { schema: 'core', strict: true, uniqueKeys: true })
    if (doc.errors.length || doc.warnings.length || !isMap(doc.contents))
      return { problems: ['yaml'], yamlLine: (doc.errors[0]?.linePos?.[0]?.line ?? 1) + 1 }
    const name = doc.get('name')
    const description = doc.get('description')
    const compatibility = doc.get('compatibility')
    const problems: Problem[] = []
    let revised = header
    if (
      typeof name !== 'string' ||
      Array.from(name).length > 64 ||
      !/^([\p{Ll}\p{Lo}\p{Nd}]+-)*[\p{Ll}\p{Lo}\p{Nd}]+$/u.test(name)
    ) {
      problems.push('name')
      const normalized = typeof name === 'string' ? candidate(name) : ''
      const original = doc.get('name', true)
      // Edit a single scalar in place, keeping optional keys, comments and original body.
      if (
        typeof name === 'string' &&
        normalized &&
        isScalar(original) &&
        original.range &&
        original.type !== 'BLOCK_FOLDED' &&
        original.type !== 'BLOCK_LITERAL' &&
        !original.anchor &&
        !original.tag &&
        !/[\n\r]/.test(name)
      ) {
        const [from, to] = original.range
        revised = header.slice(0, from) + JSON.stringify(normalized) + header.slice(to)
      } else if (!doc.has('name') && !doc.contents.flow) {
        const heading = body.match(/^#\s+([^\r\n]+)/m)?.[1]
        if (heading && candidate(heading))
          revised = `name: ${JSON.stringify(candidate(heading))}${nl}${header}`
      }
    }
    if (
      typeof description !== 'string' ||
      !description.trim() ||
      Array.from(description).length > 1024
    )
      problems.push('description')
    if (!doc.has('description') && !doc.contents.flow) revised += `description: ""${nl}`
    if (!body.trim()) problems.push('body')
    if (
      doc.has('compatibility') &&
      (typeof compatibility !== 'string' ||
        !compatibility.trim() ||
        Array.from(compatibility).length > 500)
    )
      problems.push('compatibility')
    const fixed = revised !== header ? start[0] + revised + tail.slice(end.index) : undefined
    return { problems, fixed }
  } catch {
    return { problems: ['yaml'] }
  }
}
