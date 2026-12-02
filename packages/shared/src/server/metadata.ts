import ipaddr from 'ipaddr.js'
import { Parser } from 'htmlparser2'
import { httpUrl } from '../content.js'
import { ApiError, readBytes, type Platform } from './platform.js'

export function assertPublicAddress(address: string) {
  if (!ipaddr.isValid(address)) throw new ApiError(400, 'Invalid address')
  const ip = ipaddr.process(address)
  if (ip.range() !== 'unicast' ||
    (ip.kind() === 'ipv6' && (ip.toByteArray()[0] & 0xe0) !== 0x20)) throw new ApiError(400, 'Private or reserved address')
}
export function publicUrl(input: string): URL {
  const url = httpUrl(input)
  if (!url || url.username || url.password) throw new ApiError(400, 'Public HTTP(S) URL required')
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (ipaddr.isValid(host)) assertPublicAddress(host)
  else if (!host.includes('.') || /(?:^|\.)(?:localhost|local|internal|home\.arpa)$/.test(host)) throw new ApiError(400, 'Local domain')
  return url
}
export function extractMetadata(html: string, url: URL) {
  let title = '', og = '', site = '', icon = '', inTitle = false
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (tag === 'title') inTitle = true
      if (tag === 'meta') {
        const name = (attrs.property || attrs.name || '').toLowerCase()
        if (name === 'og:title') og ||= attrs.content ?? ''
        if (name === 'og:site_name' || name === 'application-name') site ||= attrs.content ?? ''
      }
      if (tag === 'link' && attrs.rel?.toLowerCase().split(/\s+/).includes('icon') && attrs.href) {
        try {
          const href = new URL(attrs.href, url)
          if (httpUrl(href.href)) icon ||= href.href
        } catch { /* Ignore malformed optional metadata. */ }
      }
    },
    ontext(text) { if (inTitle) title += text },
    onclosetag(tag) { if (tag === 'title') inTitle = false },
  })
  parser.end(html)
  return { url: url.href, title: og.trim() || title.trim() || url.hostname,
    siteName: site.trim() || url.hostname, favicon: icon || new URL('/favicon.ico', url).href }
}
export async function metadata(input: string, load: Platform['metadata']) {
  const start = publicUrl(input)
  const signal = AbortSignal.timeout(4000)
  let stop!: () => void
  const deadline = new Promise<never>((_, reject) => {
    stop = () => reject(new ApiError(504, 'Metadata timed out'))
    signal.addEventListener('abort', stop, { once: true })
  })
  async function follow() {
    let url = start
    for (let hops = 0; hops <= 3; hops++) {
      const response = await load(url, signal)
      const target = response.headers.get('location')
      if (response.status >= 300 && response.status < 400 && target) {
        await response.body?.cancel()
        url = publicUrl(new URL(target, url).href)
        continue
      }
      if (!response.ok) { await response.body?.cancel(); throw new ApiError(502, 'Metadata unavailable') }
      const bytes = await readBytes(response.body, 256 * 1024, true)
      return extractMetadata(new TextDecoder().decode(bytes), url)
    }
    throw new ApiError(502, 'Too many redirects')
  }
  try {
    return await Promise.race([follow(), deadline])
  } catch (err) {
    if (err instanceof ApiError) throw err
    throw new ApiError(signal.aborted ? 504 : 502, 'Metadata unavailable')
  } finally { signal.removeEventListener('abort', stop) }
}
