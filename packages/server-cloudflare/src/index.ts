import { ApiError, assertPublicAddress, authenticate, errorResponse, openSocket, presence, publicRoute,
  randomToken, route, socketMessage, workspaceQueue, type Database, type Device, type Peer, type Platform, type Row } from '@quire/shared/server'

interface Env {
  DB: D1Database; BLOBS: R2Bucket; HUB: DurableObjectNamespace; ASSETS: Fetcher
  QUIRE_ACCESS_KEY?: string; QUIRE_ALLOW_PUBLIC_WORKSPACES?: string; QUIRE_MAX_BLOB_BYTES?: string; QUIRE_PUBLIC_URL?: string
}
function database(env: Env): Database {
  return { async batch(statements) {
    const result = await env.DB.batch<Row>(statements.map(([sql, ...params]) => {
      const stmt = env.DB.prepare(sql)
      return params.length ? stmt.bind(...params) : stmt
    }))
    return result.map(r => r.results)
  } }
}
async function fetchPublic(url: URL, signal: AbortSignal) {
  // Workers' strictly-public global egress also checks the destination at connection time.
  if (!url.hostname.includes(':') && !/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) {
    const records = await Promise.all(['A', 'AAAA'].map(async type => {
      const lookup = new URL('https://cloudflare-dns.com/dns-query')
      lookup.search = new URLSearchParams({ name: url.hostname, type }).toString()
      const result = await fetch(lookup, { headers: { accept: 'application/dns-json' }, signal, redirect: 'manual' })
      if (!result.ok) throw new ApiError(502, 'DNS unavailable')
      const data = await result.json() as { Status: number; Answer?: { type: number; data: string }[] }
      if (data.Status !== 0) throw new ApiError(502, 'DNS unavailable')
      return (data.Answer ?? []).filter(a => a.type === 1 || a.type === 28)
    }))
    if (!records.flat().length) throw new ApiError(502, 'No public address')
    for (const answer of records.flat()) assertPublicAddress(answer.data)
  }
  return fetch(url, { redirect: 'manual', signal, headers: { accept: 'text/html' } })
}
function peer(ws: WebSocket): Peer {
  const { deviceId } = ws.deserializeAttachment() as Device
  return { deviceId, send: data => ws.send(data), close: (code, reason) => ws.close(code, reason) }
}
function platform(env: Env, state?: DurableObjectState): Platform {
  const db = database(env)
  const maxBlobBytes = Number(env.QUIRE_MAX_BLOB_BYTES || 25 * 1024 * 1024)
  if (!Number.isSafeInteger(maxBlobBytes) || maxBlobBytes < 1) throw new Error('Invalid QUIRE_MAX_BLOB_BYTES')
  return {
    db, maxBlobBytes, publicUrl: env.QUIRE_PUBLIC_URL, metadata: fetchPublic,
    health: { ok: true, version: '0.2.1', engine: 'cloudflare', storage: 'r2', allowPublicWorkspaces: env.QUIRE_ALLOW_PUBLIC_WORKSPACES === 'true' },
    async accessKey() {
      if (env.QUIRE_ACCESS_KEY) return env.QUIRE_ACCESS_KEY
      const candidate = randomToken()
      const [created, [row]] = await db.batch([
        ["INSERT INTO settings(name,value) VALUES('access_key',?) ON CONFLICT(name) DO NOTHING RETURNING value", candidate],
        ["SELECT value FROM settings WHERE name='access_key'"]])
      if (created.length) console.info('Quire generated access key: ' + candidate)
      return String(row.value)
    },
    blobs: {
      async put(key, bytes) { await env.BLOBS.put(key, bytes) },
      async get(key) {
        const result = await env.BLOBS.get(key)
        if (!result) throw new ApiError(404, 'Blob missing')
        return result.body
      },
      remove: key => env.BLOBS.delete(key),
    },
    peers: () => (state?.getWebSockets() ?? []).filter(ws => ws.readyState === WebSocket.OPEN).map(peer),
    exclusive: workspaceQueue(),
  }
}

export class WorkspaceHub {
  private readonly p: Platform
  constructor(private readonly state: DurableObjectState, env: Env) { this.p = platform(env, state) }

  async fetch(req: Request) {
    if (new URL(req.url).pathname !== '/ws') return route(req, this.p)
    try {
      if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') throw new ApiError(426, 'Upgrade required')
      const [client, server] = Object.values(new WebSocketPair())
      await openSocket(this.p, req, device => {
        this.state.acceptWebSocket(server)
        server.serializeAttachment(device)
        return peer(server)
      })
      return new Response(null, { status: 101, webSocket: client })
    } catch (err) { return errorResponse(err) }
  }
  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (typeof data !== 'string' || data.length > 8192) { ws.close(1008, 'Invalid message'); return }
    try { await socketMessage(this.p, ws.deserializeAttachment() as Device, peer(ws), data) }
    catch { ws.close(1011, 'Sync unavailable') }
  }
  webSocketClose(ws: WebSocket, code: number, reason: string) {
    ws.close(code === 1005 || code === 1006 ? 1000 : code, reason)
    presence(this.p, (ws.deserializeAttachment() as Device).workspaceId)
  }
  webSocketError(ws: WebSocket) { ws.close(1011, 'Socket error') }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    try {
      const path = new URL(req.url).pathname
      if (path !== '/ws' && path !== '/api' && !path.startsWith('/api/')) return env.ASSETS.fetch(req)
      const p = platform(env)
      if (req.method === 'OPTIONS' || publicRoute(req.method, path)) return route(req, p)
      if (path === '/ws' && req.headers.get('upgrade')?.toLowerCase() !== 'websocket') throw new ApiError(426, 'Upgrade required')
      // Only socket membership, workspace writes and revocation need the single workspace actor.
      if (path === '/ws' || path === '/api/sync/push' || path === '/api/intake' || (req.method === 'DELETE' && path.startsWith('/api/devices/'))) {
        const d = await authenticate(p.db, req, path === '/ws')
        return env.HUB.get(env.HUB.idFromName(d.workspaceId)).fetch(req)
      }
      return route(req, p)
    } catch (err) {
      const response = errorResponse(err)
      if (new URL(req.url).pathname.startsWith('/api/')) response.headers.set('access-control-allow-origin', '*')
      return response
    }
  },
} satisfies ExportedHandler<Env>
