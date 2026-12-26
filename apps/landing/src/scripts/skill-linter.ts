import type { copy as translations } from '../data/skill-linter'
import { inspectSkill, maxBytes, type Problem } from '../lib/skill-lint'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const c = JSON.parse($('skill-linter').dataset.copy ?? '{}') as typeof translations.en
const editor = $<HTMLTextAreaElement>('skill-text')
const file = $<HTMLInputElement>('skill-file')
const example = $('example').dataset.example ?? ''
const highlight = $('highlight')
const zone = $('dropzone')
let previous: string | undefined
let version = 0
let demo = true
let copyTimer: number | undefined
const copyLabel = $('copy').querySelector('span') as HTMLSpanElement
const initialLabel = copyLabel.textContent
const field = (key: string) => new RegExp(`^${key}\\s*:`, 'm')
const group: Problem[] = ['header', 'name', 'description', 'body', 'compatibility']
function syncScroll() {
  highlight.scrollLeft = editor.scrollLeft
  highlight.scrollTop = editor.scrollTop
}

function paint(lines: string[], marked: Set<number>) {
  const block = document.createDocumentFragment()
  let header = lines[0]?.trim() === '---'
  // Render text nodes only. Bound the number of elements for large pasted files.
  const count = Math.min(lines.length, 1000)
  for (let i = 0; i < count; i++) {
    const line = lines[i] ?? ''
    const tag = document.createElement('span')
    tag.dataset.line = String(i + 1)
    if (marked.has(i + 1)) tag.className = 'bad'
    if (header && line.trim() === '---') {
      tag.classList.add('delimiter')
      if (i) header = false
    } else if (!header && /^#+\s/.test(line)) tag.classList.add('heading')
    const key = header ? line.match(/^[\w-]+:/)?.[0] : undefined
    if (key) {
      const label = document.createElement('span')
      label.className = 'key'
      label.textContent = key
      tag.append(label, line.slice(key.length))
    } else tag.textContent = line
    block.append(tag)
  }
  if (lines.length > count) block.append(`${lines.slice(count).join('\n')}\n`)
  highlight.replaceChildren(block)
  zone.dataset.ready = ''
  syncScroll()
}

function jump(line: number) {
  const start = editor.value
    .split('\n')
    .slice(0, line - 1)
    .reduce((sum, s) => sum + s.length + 1, 0)
  const end = editor.value.indexOf('\n', start)
  editor.focus()
  editor.setSelectionRange(start, end < 0 ? editor.value.length : end)
  editor.scrollTop = Math.max(
    0,
    ((highlight.children[line - 1] as HTMLElement | undefined)?.offsetTop ?? editor.scrollHeight) -
      48,
  )
  editor.scrollLeft = 0
}

function show() {
  version++
  $('file-error').hidden = true
  clearTimeout(copyTimer)
  copyLabel.textContent = initialLabel
  const text = editor.value
  const lines = text.split('\n')
  const { problems, fixed, yamlLine } = inspectSkill(text)
  const valid = problems.length === 0
  $('sample').hidden = !demo
  $('result').toggleAttribute('data-ok', valid)
  $('fix').hidden = !fixed
  $('download').hidden = !valid
  $('undo').hidden = previous === undefined
  $<HTMLButtonElement>('copy').disabled = !text
  $<HTMLButtonElement>('example').disabled = demo
  const blocked = problems.find((k) => !group.slice(1).includes(k))
  const meta = text.split(/\n---[ \t]*(?:\n|$)/, 1)[0] ?? ''
  const rows = group.slice(0, field('compatibility').test(meta) ? 5 : 4)
  const passed = blocked ? 0 : rows.length - problems.length
  $('counter').textContent = `${passed} / ${rows.length}`
  $('status').textContent = valid ? c.valid : problems.map((k) => c.issues[k]).join(' ')
  const marked = new Set<number>()
  const items = rows.map((key, i) => {
    const row = document.createElement('li')
    const head = document.createElement('div')
    head.className = 'check-row'
    head.textContent = c.labels[i] ?? key
    row.append(head)
    const issue = blocked ? (i === 0 ? blocked : null) : problems.includes(key) ? key : null
    if (blocked && i > 0) row.dataset.pending = ''
    if (!issue) return row
    row.dataset.invalid = ''
    const index = lines.findIndex((s) => field(key).test(s))
    const ln =
      issue === 'body'
        ? lines.length
        : issue === 'close'
          ? Math.min(lines.length, 3)
          : (yamlLine ?? (index < 0 ? 1 : index + 1))
    if (issue !== 'empty' && issue !== 'large') {
      marked.add(ln)
      const go = document.createElement('button')
      go.textContent = `${c.line} ${ln}`
      go.onclick = () => jump(ln)
      head.append(go)
    }
    const message = document.createElement('p')
    message.textContent = c.issues[issue]
    row.append(message)
    if (issue === 'name' && fixed) {
      const proposed = fixed.split('\n').find((s) => field('name').test(s))
      if (proposed) {
        const replacement = document.createElement('code')
        replacement.textContent = `→ ${proposed.slice(0, 95)}`
        row.append(replacement)
      }
    }
    return row
  })
  $('issues').replaceChildren(...items)
  paint(lines, marked)
}

function replace(value: string, isDemo = false) {
  previous = editor.value || undefined
  demo = isDemo
  editor.value = value
  editor.scrollTop = editor.scrollLeft = 0
  show()
}
editor.onscroll = syncScroll
editor.oninput = () => {
  previous = undefined
  demo = false
  show()
}
editor.onpaste = (e) => {
  if (demo && editor.selectionStart === editor.selectionEnd) {
    const text = e.clipboardData?.getData('text/plain')
    if (text) {
      e.preventDefault()
      replace(text)
    }
  }
}
$('example').onclick = () => replace(example, true)
$('clear').onclick = () => {
  replace('')
  editor.focus()
}
$('open-file').onclick = () => file.click()
function alertFile(message: string) {
  $('file-error').textContent = message
  $('file-error').hidden = false
}
async function loadFile(input: File) {
  const request = ++version
  try {
    if (input.size > maxBytes) throw new Error('size')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await input.arrayBuffer())
    if (text.includes('\0')) throw new Error('binary')
    if (request === version) replace(text)
  } catch {
    if (request === version) alertFile(c.error)
  }
}
file.onchange = () => {
  const input = file.files?.[0]
  file.value = ''
  if (input) void loadFile(input)
}
zone.ondragover = (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return
  e.preventDefault()
  zone.dataset.drag = ''
}
zone.ondragleave = (e) => {
  if (!zone.contains(e.relatedTarget as Node | null)) zone.removeAttribute('data-drag')
}
zone.ondrop = (e) => {
  e.preventDefault()
  zone.removeAttribute('data-drag')
  const files = e.dataTransfer?.files
  if (files?.length === 1 && files[0]) void loadFile(files[0])
  else alertFile(c.error)
}
$('fix').onclick = () => {
  const next = inspectSkill(editor.value).fixed
  if (next) replace(next)
}
$('undo').onclick = () => {
  if (previous === undefined) return
  editor.value = previous
  demo = previous === example
  previous = undefined
  show()
}
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(editor.value)
    copyLabel.textContent = c.copied
    $('status').textContent = c.copied
    copyTimer = window.setTimeout(() => {
      copyLabel.textContent = initialLabel
    }, 1600)
  } catch {
    editor.select()
    alertFile(c.copyError)
  }
}
$('download').onclick = () => {
  if (inspectSkill(editor.value).problems.length) {
    show()
    return
  }
  const url = URL.createObjectURL(new Blob([editor.value], { type: 'text/markdown;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'SKILL.md'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
demo = editor.value === example
show()
