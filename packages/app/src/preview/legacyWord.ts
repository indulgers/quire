import * as CFB from 'cfb'

const invalid = () => new Error('无法读取旧版 Word 正文')
function stream(file: CFB.CFB$Container, name: string) {
  const entry = CFB.find(file, '/' + name)
  if (!entry?.content) throw invalid()
  return Uint8Array.from(entry.content)
}
function clean(text: string) {
  return text
    .replace(/\r\n?|\x0b|\x0c/g, '\n')
    .replace(/\x07/g, '\t')
    .replace(/[\x00-\x08\x0e-\x1f]/g, '')
    .trim()
}
export function wordText(bytes: Uint8Array) {
  const file = CFB.read(bytes, { type: 'array' })
  const word = stream(file, 'WordDocument')
  const fib = new DataView(word.buffer)
  const flags = fib.getUint16(10, true)
  if (flags & 0x8100) throw new Error('此文档已加密')
  const utf16 = new TextDecoder('utf-16le')
  const ansi = new TextDecoder('windows-1252')
  const version = fib.getUint16(2, true)
  if (version < 0xc1) {
    // Word 6/95 simple documents have a contiguous main text stream.
    const start = fib.getUint32(24, true),
      end = fib.getUint32(28, true)
    if (flags & 4 || start < 32 || end > word.length || end < start) throw invalid()
    return clean((flags & 0x1000 ? utf16 : ansi).decode(word.subarray(start, end)))
  }
  const table = stream(file, flags & 0x200 ? '1Table' : '0Table')
  const offset = fib.getUint32(0x1a2, true),
    length = fib.getUint32(0x1a6, true)
  if (offset + length > table.length) throw invalid()
  const clx = new DataView(table.buffer, offset, length)
  let pos = 0
  while (pos < length && clx.getUint8(pos) === 1) pos += 3 + clx.getUint16(pos + 1, true)
  if (clx.getUint8(pos) !== 2) throw invalid()
  const size = clx.getUint32(pos + 1, true)
  const count = (size - 4) / 12
  pos += 5
  if (!Number.isInteger(count) || count < 0 || pos + size > length) throw invalid()
  const mainEnd = fib.getUint32(0x4c, true)
  const parts = []
  for (let i = 0; i < count; i++) {
    const cp = clx.getUint32(pos + 4 * i, true)
    if (cp >= mainEnd) break
    const next = Math.min(mainEnd, clx.getUint32(pos + 4 * (i + 1), true))
    const fc = clx.getUint32(pos + 4 * (count + 1) + i * 8 + 2, true)
    const compressed = Boolean(fc & 0x40000000)
    const start = (fc & 0x3fffffff) / (compressed ? 2 : 1)
    const end = start + (next - cp) * (compressed ? 1 : 2)
    if (next < cp || end > word.length) throw invalid()
    parts.push((compressed ? ansi : utf16).decode(word.subarray(start, end)))
  }
  return clean(parts.join(''))
}
