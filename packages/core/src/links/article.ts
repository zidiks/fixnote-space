import { appFenceMarker } from '../apps'
import { attachmentUrl } from '../attachments'
import type { ClipArticle, ClipBlock, ClipRun } from '../capture/article'
import { publicVideo } from './video'

/** Text from the page never supplies Markdown structure, active widgets or attachment ids. */
export function clipText(value: string) {
  // Markdown serialization removes the escape before "(" on edit. Separate a literal
  // "](" (including one split across two runs) so attachmentIds cannot match it later.
  return value
    .replace(/\](?=\(|$)/g, ']\u200b')
    .replace(/([\\`*_[\]<>~|])/g, '\\$1')
    .replace(/&(?=#?\w+;)/g, '&amp;')
    .replace(/\b(https?|ftp):\/\//gi, '$1:\\/\\/')
    .replace(/^([#+=-])/gm, '\\$1')
    .replace(/^(\d{1,9})([.)])/gm, '$1\\$2')
}

// The attachment and app indexes also scan raw Markdown inside code fences.
function literal(value: string) {
  return value
    .replace(/\]\(attachment:/gi, ']\u200b(attachment:')
    .replace(/^([`~]{3,})(?=[ \t]*fixnote-app\b)/gim, '$1\u200b')
}

function destination(url: string) {
  return url.replaceAll('(', '%28').replaceAll(')', '%29')
}

function inline(run: ClipRun) {
  const value = run.text.replace(/\r\n?/g, '\n')
  const core = value.trim()
  if (!core) return value
  let text = clipText(run.href === core ? new URL(run.href).hostname : core)
  if (run.code && !/[`\n]/.test(core)) text = `\`${literal(core)}\``
  if (run.bold) text = `**${text}**`
  if (run.italic) text = `_${text}_`
  if (run.strike) text = `~~${text}~~`
  if (run.href) text = `[${text}](${destination(run.href)})`
  const start = value.indexOf(core)
  return value.slice(0, start) + text + value.slice(start + core.length)
}

function media(block: Extract<ClipBlock, { url: string }>) {
  const alt = clipText(block.alt)
  const thumbnail = block.thumbnail?.localId
  const poster = thumbnail ? `![](${attachmentUrl(thumbnail)}) ` : ''
  if (block.file?.localId) {
    const target = attachmentUrl(block.file.localId)
    if (block.type === 'video') {
      // The editor treats a standalone file link as a playable attachment card.
      const name = block.file.mime === 'video/webm' ? 'video.webm' : 'video.mp4'
      return `${poster}[${name}](${target})${alt ? `\n\n${alt}` : ''}`
    }
    return `![${alt}](${target})`
  }
  if (block.type === 'video' && block.url.startsWith('https://')) {
    const url = publicVideo(block.url)?.href ?? block.url
    return `${poster}[Video](${destination(url)} "fixnote-video")${alt ? `\n\n${alt}` : ''}`
  }
  const preview = thumbnail ? `![](${attachmentUrl(thumbnail)})\n\n` : ''
  const label = alt && block.alt !== block.url ? alt : clipText(new URL(block.url).hostname)
  return `${preview}[${label}](${destination(block.url)})`
}

export function articleMarkdown(article: ClipArticle, title: string) {
  const parts: string[] = []
  const byline = [article.author, article.date].filter(Boolean).map(clipText).join(' · ')
  if (byline) parts.push(byline)
  let number = 0
  let previousList = false
  for (const [index, block] of article.blocks.entries()) {
    if (block.type !== 'list' || !block.ordered) number = 0
    if (block.type !== 'list') previousList = false
    if (!('runs' in block)) {
      parts.push(media(block))
      continue
    }
    if (block.type === 'code') {
      const body = literal(
        block.runs
          .map((r) => r.text)
          .join('')
          .replace(/\r\n?/g, '\n'),
      )
      const fence = appFenceMarker(body)
      parts.push(`${fence}\n${body}\n${fence}`)
      continue
    }
    // A literal "!" immediately before a link in the next run must not turn it into a
    // remote image when the editor opens the document.
    let text = block.runs
      .map(inline)
      .join('')
      .replace(/!(?=\[)/g, '!\u200b')
      .trim()
    if (!text) continue
    if (block.type === 'heading') {
      if (index === 0 && text === clipText(title)) continue
      text = `${'#'.repeat(Math.max(2, block.level))} ${text}`
    }
    if (block.type === 'quote') text = text.replace(/^/gm, '> ')
    if (block.type === 'list') {
      const marker = block.ordered ? `${++number}. ` : '- '
      text = marker + text.replace(/\n/g, `\n${' '.repeat(marker.length)}`)
      if (previousList) parts[parts.length - 1] += `\n${text}`
      else parts.push(text)
      previousList = true
    } else {
      parts.push(text)
    }
  }
  if (article.truncated) parts.push('…')
  return parts.join('\n\n')
}
