import { lookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { assertPublicAddress } from '@quire/shared/server'

export async function fetchPublic(url: URL, signal: AbortSignal): Promise<Response> {
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true })
  for (const { address } of addresses) assertPublicAddress(address)
  signal.throwIfAborted()
  const secure = url.protocol === 'https:'
  return new Promise((resolve, reject) => {
    const request = (secure ? https : http).get(url, {
      hostname: addresses[0].address, servername: isIP(host) ? undefined : host, agent: false,
      headers: { host: url.host, accept: 'text/html' }, signal,
    }, incoming => {
      const headers = new Headers()
      for (const [name, value] of Object.entries(incoming.headers)) if (value) headers.set(name, String(value))
      const status = incoming.statusCode ?? 502
      if ([204, 205, 304].includes(status)) { incoming.resume(); resolve(new Response(null, { status, headers })); return }
      resolve(new Response(Readable.toWeb(incoming) as ReadableStream<Uint8Array>, { status, headers }))
    })
    request.on('error', reject)
  })
}
