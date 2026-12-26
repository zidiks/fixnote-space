import { webUrl } from './extract'

/** Only text and supported formatting cross the page boundary. No HTML or arbitrary Markdown. */
export interface ClipRun {
  text: string
  href?: string
  bold?: boolean
  italic?: boolean
  code?: boolean
  strike?: boolean
}

export interface MediaBlock {
  type: 'image' | 'video' | 'audio'
  url: string
  alt?: string
  poster?: string
}

export type ClipBlock =
  | {
      type: 'paragraph' | 'heading' | 'quote' | 'list' | 'code'
      runs: ClipRun[]
      level?: number
      ordered?: boolean
    }
  | MediaBlock

export interface Article {
  blocks: ClipBlock[]
  author?: string
  date?: string
  truncated?: boolean
}

const optionalText = (value: unknown, limit: number) =>
  value === undefined || (typeof value === 'string' && value.length <= limit)
const url = (value: unknown) => typeof value === 'string' && value.length <= 4096 && webUrl(value)
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

export function isArticle(value: unknown): value is Article {
  if (
    !record(value) ||
    !optionalText(value.author, 512) ||
    !optionalText(value.date, 128) ||
    (value.truncated !== undefined && typeof value.truncated !== 'boolean') ||
    !Array.isArray(value.blocks) ||
    !value.blocks.length ||
    value.blocks.length > 3000
  )
    return false
  let media = 0
  let length = 0
  let runs = 0
  for (const block of value.blocks) {
    if (!record(block)) return false
    if (block.type === 'image' || block.type === 'video' || block.type === 'audio') {
      // Only the worker may supply uploaded file references.
      if (
        ++media > 64 ||
        !url(block.url) ||
        (block.poster !== undefined && !url(block.poster)) ||
        !optionalText(block.alt, 2048) ||
        'runs' in block ||
        'file' in block ||
        'thumbnail' in block
      )
        return false
      continue
    }
    if (
      typeof block.type !== 'string' ||
      !['paragraph', 'heading', 'quote', 'list', 'code'].includes(block.type) ||
      !Array.isArray(block.runs) ||
      (block.level !== undefined && !Number.isInteger(block.level)) ||
      (block.ordered !== undefined && typeof block.ordered !== 'boolean')
    )
      return false
    for (const run of block.runs) {
      if (
        ++runs > 30000 ||
        !record(run) ||
        typeof run.text !== 'string' ||
        (run.href !== undefined && !url(run.href)) ||
        ['bold', 'italic', 'code', 'strike'].some(
          (k) => run[k] !== undefined && typeof run[k] !== 'boolean',
        )
      )
        return false
      length += run.text.length
      if (length > 200000) return false
    }
  }
  return true
}
