import { createServer } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync, existsSync, linkSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getRequestListener } from '@hono/node-server'
import sirv from 'sirv'
import { WebSocket, WebSocketServer } from 'ws'
import { ApiError, openSocket, presence, randomToken, route, socketMessage, workspaceQueue,
  type Peer, type Platform } from '@quire/shared/server'
import { openDatabase } from './database.js'
import { LocalBlobStorage, S3BlobStorage } from './storage.js'
import { fetchPublic } from './metadata.js'

function privateKey(dir: string) {
  const file = join(dir, 'access-key.txt')
  if (!existsSync(file)) {
    const temp = file + '.' + crypto.randomUUID()
    writeFileSync(temp, randomToken() + '\n', { mode: 0o600, flag: 'wx' })
    try { linkSync(temp, file) } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err }
    finally { unlinkSync(temp) }
  }
  const key = readFileSync(file, 'utf8').trim()
  if (!key) throw new Error('Empty saved access key')
  console.info('Quire access key (' + file + '): ' + key)
  return key
}
export function createQuireServer(env: NodeJS.ProcessEnv = process.env) {
  const dir = resolve(env.QUIRE_DATA_DIR || 'data')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const allowPublicWorkspaces = env.QUIRE_ALLOW_PUBLIC_WORKSPACES === 'true'
  const key = env.QUIRE_ACCESS_KEY || (allowPublicWorkspaces ? '' : privateKey(dir))
  const storage = env.QUIRE_STORAGE_DRIVER || 'local'
  if (storage !== 's3' && storage !== 'local') throw new Error('Invalid QUIRE_STORAGE_DRIVER')
  const blobs = storage === 's3' ? new S3BlobStorage(env) : new LocalBlobStorage(join(dir, 'blobs'))
  const maxBlobBytes = Number(env.QUIRE_MAX_BLOB_BYTES || 25 * 1024 * 1024)
  if (!Number.isSafeInteger(maxBlobBytes) || maxBlobBytes < 1) throw new Error('Invalid QUIRE_MAX_BLOB_BYTES')
  const database = openDatabase(join(dir, 'quire.sqlite'))
  const rooms = new Map<string, Set<Peer>>()
  const platform: Platform = {
    db: database.db, blobs, maxBlobBytes, publicUrl: env.QUIRE_PUBLIC_URL, metadata: fetchPublic,
    health: { ok: true, engine: 'node', storage, allowPublicWorkspaces, version: '0.2.0' },
    accessKey: async () => key, peers: w => [...rooms.get(w) ?? []], exclusive: workspaceQueue(),
  }
  const api = getRequestListener(req => route(req, platform))
  const staticDir = env.QUIRE_STATIC_DIR || fileURLToPath(new URL('../../app/dist/', import.meta.url))
  const assets = existsSync(staticDir) ? sirv(staticDir, { single: true }) : undefined
  const http = createServer((req, res) => {
    const path = req.url?.split('?')[0] ?? ''
    if (path === '/api' || path.startsWith('/api/')) { void api(req, res); return }
    if (path === '/ws') { res.writeHead(426); res.end(); return }
    const missing = () => { res.writeHead(404); res.end() }
    if (assets && (req.method === 'GET' || req.method === 'HEAD')) assets(req, res, missing)
    else missing()
  })
  const ws = new WebSocketServer({ noServer: true, maxPayload: 8192 })
  http.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (url.pathname !== '/ws') throw new ApiError(404, 'Unknown endpoint')
      await openSocket(platform, new Request(url), device => {
        let accepted: WebSocket | undefined
        ws.handleUpgrade(req, socket, head, s => { accepted = s })
        if (!accepted) throw new ApiError(400, 'Invalid upgrade')
        const s = accepted
        const peer: Peer = { deviceId: device.deviceId, send: data => {
          if (s.readyState !== WebSocket.OPEN) return
          if (s.bufferedAmount > 4 * 1024 * 1024) { s.close(1013, 'Reconnect for catchup'); return }
          s.send(data)
        }, close: (code, reason) => s.close(code, reason) }
        const room = rooms.get(device.workspaceId) ?? new Set()
        room.add(peer)
        rooms.set(device.workspaceId, room)
        s.on('message', (data, binary) => {
          if (binary) { s.close(1003, 'Text frames required'); return }
          void socketMessage(platform, device, peer, data.toString()).catch(() => s.close(1011, 'Sync unavailable'))
        })
        s.on('close', () => {
          room.delete(peer)
          if (!room.size) rooms.delete(device.workspaceId)
          presence(platform, device.workspaceId)
        })
        s.on('error', () => s.terminate())
        return peer
      })
    } catch (err) { socket.end('HTTP/1.1 ' + (err instanceof ApiError ? err.status : 500) + ' Rejected\r\nConnection: close\r\n\r\n') }
  })
  return { http, async close() {
    for (const socket of ws.clients) socket.terminate()
    ws.close()
    if (http.listening) await new Promise<void>((done, fail) => http.close(err => err ? fail(err) : done()))
    database.close()
  } }
}
