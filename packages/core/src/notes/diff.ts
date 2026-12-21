import { diffComm } from 'node-diff3'

export type DiffPart = { kind: 'same' | 'add' | 'del'; text: string }

/** Maximum `midA.length * midB.length` passed to O(N*M) LCS; larger inputs fall back cleanly. */
const MAX_LCS_CELLS = 2_000_000

/** Words, runs of whitespace and single punctuation marks, so a diff reads like a proofread. */
function tokens(text: string): string[] {
  return text.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? []
}

function trimCommon(a: string[], b: string[]) {
  let prefix = 0
  const minLen = Math.min(a.length, b.length)
  while (prefix < minLen && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (suffix < minLen - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) {
    suffix++
  }
  return {
    head: a.slice(0, prefix),
    midA: a.slice(prefix, a.length - suffix),
    midB: b.slice(prefix, b.length - suffix),
    tail: suffix ? a.slice(a.length - suffix) : [],
  }
}

/** Word-level diff of `before` → `after` for showing an AI edit; adjacent parts are merged. */
export function diffWords(before: string, after: string): DiffPart[] {
  const parts: DiffPart[] = []
  const push = (kind: DiffPart['kind'], list: readonly string[]) => {
    const text = list.join('')
    if (!text) return
    const last = parts.at(-1)
    if (last?.kind === kind) last.text += text
    else parts.push({ kind, text })
  }
  const { head, midA, midB, tail } = trimCommon(tokens(before), tokens(after))
  push('same', head)
  if (midA.length && midB.length && midA.length * midB.length <= MAX_LCS_CELLS) {
    const chunks = diffComm(midA, midB) as (
      | { common: string[] }
      | { buffer1: string[]; buffer2: string[] }
    )[]
    for (const c of chunks) {
      if ('common' in c) push('same', c.common)
      else {
        push('del', c.buffer1)
        push('add', c.buffer2)
      }
    }
  } else {
    push('del', midA)
    push('add', midB)
  }
  push('same', tail)
  return parts
}

/**
 * A line diff: whole lines kept, removed or added (each with its line break). Clearer than a word
 * diff when two versions of a note changed the same lines differently.
 */
export function diffLines(before: string, after: string): DiffPart[] {
  const out: DiffPart[] = []
  const push = (kind: DiffPart['kind'], lines: string[]) => {
    if (!lines.length) return
    const text = `${lines.join('\n')}\n`
    const last = out.at(-1)
    if (last?.kind === kind) last.text += text
    else out.push({ kind, text })
  }
  const { head, midA, midB, tail } = trimCommon(before.split('\n'), after.split('\n'))
  push('same', head)
  if (midA.length && midB.length && midA.length * midB.length <= MAX_LCS_CELLS) {
    for (const part of diffComm(midA, midB)) {
      if (part.common) push('same', part.common)
      else {
        push('del', part.buffer1 ?? [])
        push('add', part.buffer2 ?? [])
      }
    }
  } else {
    push('del', midA)
    push('add', midB)
  }
  push('same', tail)
  return out
}
