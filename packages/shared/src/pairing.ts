import { httpUrl } from './content.js'

const validCode = /^[A-Z0-9]{6}$/
function server(input: string) {
  const url = httpUrl(input)
  if (!url || url.username || url.password || url.hash || url.search) return null
  return url.origin + url.pathname.replace(/\/+$/, '')
}
export function buildPairingUrl(serverUrl: string, code: string): string {
  const base = server(serverUrl)
  if (!base || !validCode.test(code)) throw new TypeError('Invalid pairing server or code')
  return base + '/?pair=' + code
}
export function parsePairingInput(input: string): { code: string; serverUrl?: string } | null {
  const text = input.trim()
  if (validCode.test(text.toUpperCase())) return { code: text.toUpperCase() }
  let url: URL
  try { url = new URL(text) } catch { return null }
  const deep = url.protocol === 'quire:' && url.host === 'connect' && !url.pathname
  const code = url.searchParams.get(deep ? 'code' : 'pair')?.toUpperCase()
  const base = deep ? url.searchParams.get('server') : url.href.split(/[?#]/)[0]
  const serverUrl = base && server(base)
  return code && validCode.test(code) && serverUrl ? { code, serverUrl } : null
}
