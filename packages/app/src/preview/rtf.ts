const destinations = new Set(
  'fonttbl colortbl stylesheet info pict object header footer filetbl listtable listoverridetable fldinst datastore themedata'.split(
    ' ',
  ),
)
const encodings: Record<number, string> = { 936: 'gbk', 950: 'big5', 932: 'shift_jis', 949: 'euc-kr', 65001: 'utf-8' }
export function rtfText(bytes: Uint8Array) {
  // latin1 decoding in the Web Encoding API remaps bytes 80–9F. Keep the raw bytes until ansicpg is known.
  let source = ''
  for (let i = 0; i < bytes.length; i += 8192) source += String.fromCharCode(...bytes.subarray(i, i + 8192))
  if (!source.startsWith('{\\rtf')) throw new Error('无法读取 RTF 文档')
  let state = { hidden: false, uc: 1, decoder: new TextDecoder('windows-1252') }
  const stack: (typeof state)[] = [],
    output: string[] = []
  let pending: number[] = [],
    skip = 0
  function flush() {
    if (pending.length) output.push(state.decoder.decode(Uint8Array.from(pending)))
    pending = []
  }
  function byte(b: number) {
    if (skip > 0) skip--
    else if (!state.hidden) pending.push(b)
    if (pending.length > 1024 * 1024) throw new Error('RTF 段落过长')
  }
  const tokens = /\\([a-z]+)(-?\d+)? ?|\\'([\da-f]{2})|\\([^a-z])|[{}]|[^\\{}]+|\\/giy
  let token
  while ((token = tokens.exec(source))) {
    const [raw, word, number, hex, symbol] = token
    if (hex) {
      byte(parseInt(hex, 16))
      continue
    }
    if (symbol === '\\' || symbol === '{' || symbol === '}') {
      byte(symbol.charCodeAt(0))
      continue
    }
    if (!word && !symbol && raw !== '{' && raw !== '}') {
      for (let i = 0; i < raw.length; i++) if (raw[i] !== '\n' && raw[i] !== '\r') byte(raw.charCodeAt(i))
      continue
    }
    flush()
    if (raw === '{') {
      stack.push(state)
      state = { ...state }
      skip = 0
    } else if (raw === '}') {
      state = stack.pop() || state
      skip = 0
    } else if (word === 'bin') tokens.lastIndex += Math.max(0, Number(number) || 0)
    else if (symbol === '*' || destinations.has(word)) state.hidden = true
    else if (word === 'uc') state.uc = Math.max(0, Number(number) || 0)
    else if (word === 'ansicpg') {
      try {
        state.decoder = new TextDecoder(encodings[+number] || 'windows-' + number)
      } catch {
        /* retain inherited code page */
      }
    } else if (!state.hidden) {
      if (word === 'u') {
        output.push(String.fromCharCode(Number(number) & 0xffff))
        skip = state.uc
      } else if (skip) skip--
      else if (word === 'par' || word === 'line') output.push('\n')
      else if (word === 'tab') output.push('\t')
      else if (symbol === '~') output.push('\u00a0')
      else if (word === 'emdash' || word === 'endash') output.push(word === 'emdash' ? '—' : '–')
    }
  }
  flush()
  return output.join('').trim()
}
