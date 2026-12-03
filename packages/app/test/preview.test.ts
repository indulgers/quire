import { expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import * as CFB from 'cfb'
import * as XLSX from 'xlsx'
import { parsePreview } from '../src/preview/parse'

function zip(parts: Record<string, string>) {
  return new Blob([
    new Uint8Array(zipSync(Object.fromEntries(Object.entries(parts).map(([name, value]) => [name, strToU8(value)])))),
  ])
}
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
function relationships(entries: [string, string, string][]) {
  return (
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    entries
      .map(
        ([id, type, target]) =>
          '<Relationship Id="' + id + '" Type="' + rel + '/' + type + '" Target="' + target + '"/>',
      )
      .join('') +
    '</Relationships>'
  )
}
function types(overrides: Record<string, string>) {
  return (
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    Object.entries(overrides)
      .map(
        ([part, type]) =>
          '<Override PartName="/' +
          part +
          '" ContentType="application/vnd.openxmlformats-officedocument.' +
          type +
          '+xml"/>',
      )
      .join('') +
    '</Types>'
  )
}
it('converts a packaged Word paragraph with inline emphasis', async () => {
  const doc = zip({
    '[Content_Types].xml': types({ 'word/document.xml': 'wordprocessingml.document.main' }),
    '_rels/.rels': relationships([['rId1', 'officeDocument', 'word/document.xml']]),
    'word/document.xml':
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>共读</w:t></w:r></w:p></w:body></w:document>',
  })
  expect(await parsePreview(doc, 'docx')).toEqual({ kind: 'document', html: '<p><strong>共读</strong></p>' })
})
it('reads legacy Word pieces in logical order and excludes unrelated stream data', async () => {
  const doc = Buffer.alloc(1100)
  doc.writeUInt16LE(0xa5ec, 0)
  doc.writeUInt16LE(0xc1, 2)
  doc.writeUInt16LE(0x0200, 10)
  doc.writeUInt32LE(6, 0x4c)
  doc.writeUInt32LE(0, 0x1a2)
  doc.writeUInt32LE(33, 0x1a6)
  doc.write('文档', 1060, 'utf16le')
  doc.write('Word', 1024, 'ascii')
  const clx = Buffer.alloc(33)
  clx[0] = 2
  clx.writeUInt32LE(28, 1)
  clx.writeUInt32LE(2, 9)
  clx.writeUInt32LE(6, 13)
  clx.writeUInt32LE(1060, 19)
  clx.writeUInt32LE(0x40000000 + 2048, 27)
  const cfb = CFB.utils.cfb_new()
  CFB.utils.cfb_add(cfb, 'WordDocument', doc)
  CFB.utils.cfb_add(cfb, '1Table', clx)
  CFB.utils.cfb_add(cfb, 'Unrelated', Buffer.from('private text'))
  expect(await parsePreview(new Blob([CFB.write(cfb, { type: 'buffer' })]), 'doc')).toMatchObject({ text: '文档Word' })
  await expect(parsePreview(new Blob(['invalid']), 'doc')).rejects.toThrow()
})
it('reads RTF Unicode and multibyte hex escapes, suppressing font and picture data', async () => {
  const rtf = String.raw`{\rtf1\ansi\ansicpg936{\fonttbl{\f0 Arial;}}Hello \u20013?\'ce\'c4\par {\*\unknown hidden}{\pict 1234}Line 2}`
  expect(await parsePreview(new Blob([rtf]), 'rtf')).toMatchObject({ text: 'Hello 中文\nLine 2' })
})
it.each(['xlsx', 'xls', 'ods'] as const)('selects sheets and caps visible rows and columns in %s', async (ext) => {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['首页']]), '目录')
  const rows = Array.from({ length: 505 }, (_, r) => Array.from({ length: 52 }, (_, c) => r + ',' + c))
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), '正文')
  const input = new Blob([XLSX.write(book, { type: 'array', bookType: ext })])
  const result = await parsePreview(input, ext, 1)
  expect(result.kind).toBe('table')
  if (result.kind !== 'table') throw Error('expected a table')
  expect(result.names).toEqual(['目录', '正文'])
  expect(result.rows).toHaveLength(500)
  expect(result.rows[499]).toHaveLength(50)
  expect(result.rows[499][49]).toBe('499,49')
  expect(result.limited).toBe(true)
})
it('preserves quoted CSV fields, newlines, leading zeroes and Chinese TSV', async () => {
  expect(await parsePreview(new Blob(['\ufeffid,note\r\n001,"甲,乙\n丙"']), 'csv')).toMatchObject({
    rows: [
      ['id', 'note'],
      ['001', '甲,乙\n丙'],
    ],
  })
  expect(await parsePreview(new Blob(['甲\t乙\n2\t3']), 'tsv')).toMatchObject({
    rows: [
      ['甲', '乙'],
      ['2', '3'],
    ],
  })
})
it('follows presentation relationships and keeps text runs within their paragraph', async () => {
  const p = 'http://schemas.openxmlformats.org/presentationml/2006/main'
  const slide = (s: string) =>
    '<p:sld xmlns:p="' +
    p +
    '" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>' +
    s +
    '</a:t></a:r><a:r><a:t>稿</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'
  const file = zip({
    '[Content_Types].xml': types({
      'ppt/presentation.xml': 'presentationml.presentation.main',
      'ppt/slides/slide9.xml': 'presentationml.slide',
      'ppt/slides/slide2.xml': 'presentationml.slide',
    }),
    '_rels/.rels': relationships([['rId1', 'officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml':
      '<p:presentation xmlns:p="' +
      p +
      '" xmlns:r="' +
      rel +
      '"><p:sldIdLst><p:sldId id="256" r:id="r9"/><p:sldId id="257" r:id="r2"/></p:sldIdLst></p:presentation>',
    'ppt/_rels/presentation.xml.rels': relationships([
      ['r2', 'slide', 'slides/slide2.xml'],
      ['r9', 'slide', 'slides/slide9.xml'],
    ]),
    'ppt/slides/slide2.xml': slide('二'),
    'ppt/slides/slide9.xml': slide('一'),
  })
  expect(await parsePreview(file, 'pptx')).toMatchObject({ slides: ['一稿', '二稿'] })
})
it('lists ZIP paths and original byte lengths without unpacking their contents', async () => {
  expect(await parsePreview(zip({ 'folder/': '', 'folder/笔记.txt': '甲乙' }), 'zip')).toMatchObject({
    count: 1,
    entries: [
      { name: 'folder/', size: 0 },
      { name: 'folder/笔记.txt', size: 6 },
    ],
  })
})
