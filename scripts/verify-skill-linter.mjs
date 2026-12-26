// Run with node --experimental-strip-types --test scripts/verify-skill-linter.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectSkill, maxBytes, maxHeader } from '../apps/landing/src/lib/skill-lint.ts'

const body = '\n# Hello\n\n<code>example</code>\n'
const skill = (fields) => `---\n${fields}\n---\n${body}`
test('only change the name scalar, keeping comments, extensions, body and CRLF', () => {
  const source = skill(
    'name: Release Review # title\ndescription: >\n  Review claims.\nmetadata:\n  owner: user',
  ).replaceAll('\n', '\r\n')
  const { problems, fixed } = inspectSkill(source)
  assert.deepEqual(problems, ['name'])
  assert.equal(fixed, source.replace('Release Review', '"release-review"'))
  assert.deepEqual(inspectSkill(fixed).problems, [])
})

test('never rewrite malformed YAML, aliases, block names or duplicate fields', () => {
  for (const fields of [
    'name: [\ndescription: text',
    'name: &original Wrong\ndescription: *original',
    'name: |-\n  Wrong Name\ndescription: text',
    'name: a\nname: b\ndescription: text',
  ]) {
    const { problems, fixed } = inspectSkill(skill(fields))
    assert.ok(problems.length)
    assert.equal(fixed, undefined)
  }
  assert.deepEqual(inspectSkill('---\nname: test').problems, ['close'])
})

test('suggest a new header and require the user to finish it', () => {
  const result = inspectSkill(body)
  assert.deepEqual(result.problems, ['header'])
  assert.ok(result.fixed.includes('name: "hello"'))
  assert.ok(result.fixed.endsWith(body))
  assert.deepEqual(inspectSkill(result.fixed).problems, ['description'])
  assert.deepEqual(inspectSkill('---\nname: sample\ndescription: Works\n---\n').problems, ['body'])
})

test('check field and file limits before download', () => {
  const fields = `name: ${'x'.repeat(64)}\ndescription: ${'y'.repeat(1024)}`
  assert.deepEqual(inspectSkill(skill(fields)).problems, [])
  assert.deepEqual(inspectSkill(skill(`${fields}y\ncompatibility: ${'z'.repeat(501)}`)).problems, [
    'description',
    'compatibility',
  ])
  assert.deepEqual(inspectSkill(skill('a'.repeat(maxHeader + 1))).problems, ['large'])
  assert.deepEqual(inspectSkill('x'.repeat(maxBytes + 1)).problems, ['large'])
})
