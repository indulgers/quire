export type ParsedPreview =
  | { kind: 'document'; html: string }
  | { kind: 'text'; text: string; limited?: boolean }
  | { kind: 'table'; names: string[]; rows: string[][]; limited: boolean }
  | { kind: 'slides'; slides: string[]; limited: boolean }
  | { kind: 'archive'; entries: { name: string; size: number }[]; count: number; limited: boolean }

export const structured = new Set(['docx', 'doc', 'rtf', 'xlsx', 'xls', 'ods', 'tsv', 'csv', 'pptx', 'zip'])
const MiB = 1024 * 1024
const tooLarge = () => new Error('文件较大，当前无法在应用内预览')
const rowsMax = 500,
  columnsMax = 50

async function delimited(blob: Blob, delimiter: string): Promise<ParsedPreview> {
  const text = await blob.slice(0, 4 * MiB).text()
  const rows: string[][] = []
  let row: string[] = [],
    field = '',
    quoted = false,
    limited = blob.size > 4 * MiB
  function endField() {
    if (row.length < columnsMax) row.push(field)
    else limited = true
    field = ''
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (rows.length === rowsMax) {
      limited = true
      break
    }
    if (c === '"' && (!field || quoted)) {
      if (quoted && text[i + 1] === '"') {
        field += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && c === delimiter) endField()
    else if (!quoted && (c === '\n' || c === '\r')) {
      if (c === '\r' && text[i + 1] === '\n') i++
      endField()
      rows.push(row)
      row = []
    } else field += c
  }
  if (rows.length < rowsMax && (field || row.length || text.endsWith('"'))) {
    endField()
    rows.push(row)
  }
  return { kind: 'table', names: ['工作表'], rows, limited }
}

export async function parsePreview(blob: Blob, ext: string, sheet = 0): Promise<ParsedPreview> {
  if (ext === 'csv' || ext === 'tsv') return delimited(blob, ext === 'csv' ? ',' : '\t')
  if (blob.size > 32 * MiB) throw tooLarge()
  const buffer = await blob.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  if (ext === 'rtf') return { kind: 'text', text: (await import('./rtf')).rtfText(bytes) }
  if (ext === 'doc') return { kind: 'text', text: (await import('./legacyWord')).wordText(bytes) }

  if (ext !== 'xls') {
    const { unzipSync } = await import('fflate')
    let total = 0,
      count = 0,
      members = 0
    const entries: { name: string; size: number }[] = []
    const parts = unzipSync(bytes, {
      filter({ name, originalSize }) {
        if (++members > 50000) throw tooLarge()
        if (ext === 'zip') {
          if (!name.endsWith('/')) count++
          if (entries.length < 1000) entries.push({ name, size: originalSize })
          return false
        }
        total += originalSize
        if (total > 48 * MiB || members > 10000) throw tooLarge()
        return (
          ext === 'pptx' && /^ppt\/(?:presentation\.xml|_rels\/presentation\.xml\.rels|slides\/[^/]+\.xml)$/.test(name)
        )
      },
    })
    if (ext === 'zip') return { kind: 'archive', count, entries, limited: members > entries.length }
    if (ext === 'pptx') return (await import('./slides')).slidesPreview(parts)
    if (ext === 'docx') {
      const { default: mammoth } = await import('mammoth/mammoth.browser')
      const { value } = await mammoth.convertToHtml(
        { arrayBuffer: buffer },
        { includeEmbeddedStyleMap: false, externalFileAccess: false },
      )
      return { kind: 'document', html: value }
    }
  }
  const { read, utils } = await import('xlsx')
  const names = read(buffer, { bookSheets: true }).SheetNames
  const name = names[sheet]
  if (!name) throw new Error('找不到工作表')
  const ws = read(buffer, { sheets: [name], sheetRows: rowsMax + 1, cellHTML: false, bookVBA: false }).Sheets[name]
  const range = utils.decode_range(ws['!fullref'] || ws['!ref'] || 'A1')
  const limited = range.e.r >= rowsMax || range.e.c >= columnsMax
  range.s = { r: 0, c: 0 }
  range.e = { r: Math.min(rowsMax - 1, range.e.r), c: Math.min(columnsMax - 1, range.e.c) }
  const rows = ws['!ref'] ? utils.sheet_to_json<string[]>(ws, { header: 1, range, raw: false, defval: '' }) : []
  return { kind: 'table', names, rows, limited }
}
