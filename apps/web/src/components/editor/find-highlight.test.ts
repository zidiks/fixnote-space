import { Schema } from '@tiptap/pm/model'
import { describe, expect, it } from 'vitest'
import { findMatchesInDoc } from './find-highlight'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    text: { group: 'inline' },
  },
  marks: {
    strong: {
      parseDOM: [{ tag: 'strong' }],
      toDOM: () => ['strong', 0],
    },
  },
})

function makeDoc(...lines: (string | { text: string; bold?: boolean }[])[]) {
  return schema.node(
    'doc',
    null,
    lines.map((line) => {
      if (typeof line === 'string') {
        return schema.node('paragraph', null, line ? [schema.text(line)] : [])
      }
      return schema.node(
        'paragraph',
        null,
        line.map((seg) => schema.text(seg.text, seg.bold ? [schema.mark('strong')] : [])),
      )
    }),
  )
}

describe('findMatchesInDoc', () => {
  it('finds case-insensitive Cyrillic and Latin matches across paragraphs', () => {
    const doc = makeDoc('Привет мир', 'ПРИВЕТ ещё раз', 'hello HELLO')
    const ru = findMatchesInDoc(doc, 'привет', false)
    expect(ru).toHaveLength(2)
    expect(ru.map((m) => doc.textBetween(m.from, m.to))).toEqual(['Привет', 'ПРИВЕТ'])

    const en = findMatchesInDoc(doc, 'HELLO', true)
    expect(en).toHaveLength(1)
    expect(en.map((m) => doc.textBetween(m.from, m.to))).toEqual(['HELLO'])
  })

  it('matches phrases spanning inline formatting marks', () => {
    const doc = makeDoc([{ text: 'Fix' }, { text: 'note', bold: true }, { text: ' search' }])
    const hits = findMatchesInDoc(doc, 'fixnote search', false)
    expect(hits).toHaveLength(1)
    expect(hits.map((m) => doc.textBetween(m.from, m.to))).toEqual(['Fixnote search'])
  })

  it('does not match across paragraph boundaries', () => {
    const doc = makeDoc('foo', 'bar')
    expect(findMatchesInDoc(doc, 'foobar', false)).toEqual([])
  })

  it('returns empty for an empty query', () => {
    const doc = makeDoc('anything')
    expect(findMatchesInDoc(doc, '', false)).toEqual([])
  })
})
