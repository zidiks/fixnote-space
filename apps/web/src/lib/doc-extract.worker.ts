import mammoth from 'mammoth'
import { parseSpreadsheet } from './spreadsheet'

const MAX_INDEXED_CHARS = 250_000

function clampText(text: string): string {
  const cleaned = text.replace(/\0/g, '').trim()
  return cleaned.length > MAX_INDEXED_CHARS ? cleaned.slice(0, MAX_INDEXED_CHARS) : cleaned
}

type RequestMsg =
  | { id: number; kind: 'docx'; buffer: ArrayBuffer }
  | { id: number; kind: 'spreadsheet'; buffer: ArrayBuffer; name?: string }

self.onmessage = async (event: MessageEvent<RequestMsg>) => {
  const msg = event.data
  try {
    if (msg.kind === 'docx') {
      const { value } = await mammoth.extractRawText({ arrayBuffer: msg.buffer })
      self.postMessage({ id: msg.id, ok: true, text: clampText(value) })
      return
    }
    const wb = parseSpreadsheet(msg.buffer, msg.name)
    const sections: string[] = []
    let totalChars = 0
    for (const sheet of wb.sheets) {
      const lines: string[] = []
      for (const row of sheet.rows) {
        const cells = row.map((c) => c.trim()).filter(Boolean)
        if (!cells.length) continue
        const line = cells.join(' | ')
        lines.push(line)
        totalChars += line.length
        if (totalChars >= MAX_INDEXED_CHARS) break
      }
      if (lines.length) {
        sections.push(
          wb.sheets.length > 1 ? `[${sheet.name}]\n${lines.join('\n')}` : lines.join('\n'),
        )
      }
      if (totalChars >= MAX_INDEXED_CHARS) break
    }
    self.postMessage({ id: msg.id, ok: true, text: clampText(sections.join('\n\n')) })
  } catch (err) {
    self.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
