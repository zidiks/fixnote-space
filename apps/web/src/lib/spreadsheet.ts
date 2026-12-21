import { unzipSync } from 'fflate'

export interface SpreadsheetSheet {
  name: string
  rows: string[][]
}

export interface ParsedSpreadsheet {
  sheets: SpreadsheetSheet[]
}

const MAX_ZIP_BYTES = 32 * 1024 * 1024
const MAX_ZIP_ENTRIES = 500
const MAX_SHEETS = 50
const MAX_ROWS_PER_SHEET = 20_000
const MAX_COLS_PER_ROW = 200

const decoder = new TextDecoder('utf-8', { fatal: false })

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const cp = Number.parseInt(dec, 10)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&amp;/g, '&')
}

function getAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i')
  const m = re.exec(attrs)
  return m ? decodeXmlEntities(m[1] ?? m[2] ?? '') : null
}

function colRefToIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0]?.toUpperCase()
  if (!letters) return -1
  let idx = 0
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64)
  }
  return idx - 1
}

function safeUnzip(bytes: Uint8Array): Record<string, Uint8Array> {
  let totalBytes = 0
  let entries = 0
  return unzipSync(bytes, {
    filter: (info) => {
      if (info.name.endsWith('/')) return false
      if (entries >= MAX_ZIP_ENTRIES) return false
      if (totalBytes + info.originalSize > MAX_ZIP_BYTES) return false
      entries++
      totalBytes += info.originalSize
      return true
    },
  })
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = []
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi
  const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi
  for (const si of xml.matchAll(siRe)) {
    const body = si[1] ?? ''
    const parts: string[] = []
    for (const t of body.matchAll(tRe)) {
      parts.push(decodeXmlEntities(t[1] ?? ''))
    }
    out.push(parts.join(''))
  }
  return out
}

function parseXlsxSheet(xml: string, sharedStrings: readonly string[]): string[][] {
  const rows: string[][] = []
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/gi
  const cellRe = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/gi
  for (const rm of xml.matchAll(rowRe)) {
    if (rows.length >= MAX_ROWS_PER_SHEET) break
    const rowBody = rm[1] ?? ''
    const cells: string[] = []
    for (const cm of rowBody.matchAll(cellRe)) {
      const attrs = cm[1] ?? ''
      const inner = cm[2] ?? ''
      const ref = getAttr(attrs, 'r')
      const type = getAttr(attrs, 't') ?? ''
      let value = ''
      if (type === 'inlineStr') {
        const parts: string[] = []
        for (const t of inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)) {
          parts.push(decodeXmlEntities(t[1] ?? ''))
        }
        value = parts.join('')
      } else {
        const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(inner)
        const rawVal = vm ? decodeXmlEntities(vm[1] ?? '') : ''
        if (type === 's') {
          const idx = Number.parseInt(rawVal, 10)
          value = Number.isInteger(idx) && idx >= 0 ? (sharedStrings[idx] ?? '') : ''
        } else if (type === 'b') {
          value = rawVal === '1' ? 'TRUE' : 'FALSE'
        } else {
          value = rawVal
        }
      }
      const colIdx = ref ? colRefToIndex(ref) : cells.length
      if (colIdx < 0 || colIdx >= MAX_COLS_PER_ROW) continue
      while (cells.length <= colIdx) cells.push('')
      cells[colIdx] = value
    }
    if (cells.some((c) => c.trim().length > 0)) rows.push(cells)
  }
  return rows
}

function parseXlsx(files: Record<string, Uint8Array>): ParsedSpreadsheet {
  const byLower = new Map<string, Uint8Array>()
  for (const [k, v] of Object.entries(files)) {
    byLower.set(k.replace(/^\/+/, '').toLowerCase(), v)
  }
  const ssBytes = byLower.get('xl/sharedstrings.xml')
  const sharedStrings = ssBytes ? parseSharedStrings(decoder.decode(ssBytes)) : []

  const relsMap = new Map<string, string>()
  const relsBytes = byLower.get('xl/_rels/workbook.xml.rels')
  if (relsBytes) {
    const relsXml = decoder.decode(relsBytes)
    for (const m of relsXml.matchAll(/<Relationship\b([^>]*)\/?>/gi)) {
      const attrs = m[1] ?? ''
      const id = getAttr(attrs, 'Id')
      const target = getAttr(attrs, 'Target')
      if (id && target) {
        const clean = target.replace(/^\/+/, '')
        relsMap.set(id, clean.startsWith('xl/') ? clean.toLowerCase() : `xl/${clean}`.toLowerCase())
      }
    }
  }

  const sheetSpecs: { name: string; path: string }[] = []
  const wbBytes = byLower.get('xl/workbook.xml')
  if (wbBytes) {
    const wbXml = decoder.decode(wbBytes)
    let fallbackIdx = 1
    for (const m of wbXml.matchAll(/<sheet\b([^>]*)\/?>/gi)) {
      if (sheetSpecs.length >= MAX_SHEETS) break
      const attrs = m[1] ?? ''
      const name = getAttr(attrs, 'name') || `Sheet ${fallbackIdx}`
      const rid = getAttr(attrs, 'r:id') ?? getAttr(attrs, 'id')
      const path = (rid && relsMap.get(rid)) || `xl/worksheets/sheet${fallbackIdx}.xml`
      sheetSpecs.push({ name, path })
      fallbackIdx++
    }
  }

  if (!sheetSpecs.length) {
    const fallbackPaths = [...byLower.keys()]
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
      .sort()
      .slice(0, MAX_SHEETS)
    fallbackPaths.forEach((path, i) => {
      sheetSpecs.push({ name: `Sheet ${i + 1}`, path })
    })
  }

  const sheets: SpreadsheetSheet[] = []
  for (const spec of sheetSpecs) {
    const bytes = byLower.get(spec.path)
    if (!bytes) continue
    sheets.push({ name: spec.name, rows: parseXlsxSheet(decoder.decode(bytes), sharedStrings) })
  }
  return { sheets }
}

function parseOds(contentXml: string): ParsedSpreadsheet {
  const sheets: SpreadsheetSheet[] = []
  const tableRe = /<table:table\b([^>]*)>([\s\S]*?)<\/table:table>/gi
  const rowRe = /<table:table-row\b[^>]*>([\s\S]*?)<\/table:table-row>/gi
  const cellRe = /<table:table-cell\b([^>]*)(?:\/>|>([\s\S]*?)<\/table:table-cell>)/gi
  for (const tm of contentXml.matchAll(tableRe)) {
    if (sheets.length >= MAX_SHEETS) break
    const name = getAttr(tm[1] ?? '', 'table:name') || `Sheet ${sheets.length + 1}`
    const rows: string[][] = []
    for (const rm of (tm[2] ?? '').matchAll(rowRe)) {
      if (rows.length >= MAX_ROWS_PER_SHEET) break
      const cells: string[] = []
      for (const cm of (rm[1] ?? '').matchAll(cellRe)) {
        const attrs = cm[1] ?? ''
        const repeat = Math.min(
          MAX_COLS_PER_ROW,
          Math.max(
            1,
            Number.parseInt(getAttr(attrs, 'table:number-columns-repeated') ?? '1', 10) || 1,
          ),
        )
        const inner = cm[2] ?? ''
        const textParts: string[] = []
        for (const p of inner.matchAll(/<text:p\b[^>]*>([\s\S]*?)<\/text:p>/gi)) {
          textParts.push(decodeXmlEntities((p[1] ?? '').replace(/<[^>]+>/g, '')))
        }
        const val = textParts.join('\n')
        if (!val && repeat > 20) continue
        for (let r = 0; r < repeat && cells.length < MAX_COLS_PER_ROW; r++) cells.push(val)
      }
      if (cells.some((c) => c.trim().length > 0)) rows.push(cells)
    }
    sheets.push({ name, rows })
  }
  return { sheets }
}

function parseDelimited(raw: string, delimiter: ',' | '\t'): ParsedSpreadsheet {
  const text = raw.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      if (row.length < MAX_COLS_PER_ROW) row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      if (row.length < MAX_COLS_PER_ROW) row.push(field)
      field = ''
      if (row.some((c) => c.trim().length > 0)) rows.push(row)
      row = []
      if (rows.length >= MAX_ROWS_PER_SHEET) break
    } else {
      field += ch
    }
  }
  if ((field.length > 0 || row.length > 0) && rows.length < MAX_ROWS_PER_SHEET) {
    if (row.length < MAX_COLS_PER_ROW) row.push(field)
    if (row.some((c) => c.trim().length > 0)) rows.push(row)
  }
  return { sheets: [{ name: 'Sheet 1', rows }] }
}

/**
 * Safely parses `.xlsx`, `.ods`, `.csv`, and `.tsv` spreadsheets without vulnerable third-party
 * spreadsheet parsers. Bounded against zip bombs and runaway cell counts.
 */
export function parseSpreadsheet(buffer: ArrayBuffer, name = ''): ParsedSpreadsheet {
  const bytes = new Uint8Array(buffer)
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b
  if (isZip) {
    const files = safeUnzip(bytes)
    if (files['content.xml']) {
      return parseOds(decoder.decode(files['content.xml']))
    }
    return parseXlsx(files)
  }
  const text = decoder.decode(bytes)
  const isTsv =
    /\.tsv$/i.test(name) ||
    (!/\.csv$/i.test(name) &&
      (text.split('\n', 5).join('\n').match(/\t/g)?.length ?? 0) >
        (text.split('\n', 5).join('\n').match(/,/g)?.length ?? 0))
  return parseDelimited(text, isTsv ? '\t' : ',')
}
