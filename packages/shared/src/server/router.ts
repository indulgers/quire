import { z } from 'zod'
import { id, mutation } from '../types.js'
import { buildPairingUrl } from '../pairing.js'
import { ApiError, authenticate, broadcast, randomToken, readBytes, sha256, type Platform, type Statement } from './platform.js'
import { metadata } from './metadata.js'
import { push, snapshot } from './sync.js'

const deviceBody = z.object({ deviceName: z.string().trim().min(1).max(128), platform: z.string().trim().min(1).max(64) })
const pushBody = z.object({ clientOpId: id, mutations: z.array(mutation).min(1).max(100) })
const json = (value: unknown) => Response.json(value, { headers: { 'cache-control': 'no-store' } })
export function errorResponse(err: unknown) {
  if (err instanceof z.ZodError) return Response.json({ error: 'Invalid request body' }, { status: 400 })
  if (err instanceof ApiError) return Response.json({ error: err.message }, { status: err.status })
  console.error('Quire request failed', err instanceof Error ? err.name : 'Unknown error')
  return Response.json({ error: 'Server error' }, { status: 500 })
}
async function body(req: Request): Promise<unknown> {
  const bytes = await readBytes(req.body, 512 * 1024)
  try { return JSON.parse(new TextDecoder().decode(bytes)) } catch { throw new ApiError(400, 'Invalid JSON') }
}
export function publicRoute(method: string, path: string) {
  return method === 'GET' && path === '/api/health' || method === 'POST' &&
    (path === '/api/workspaces/bootstrap' || path === '/api/pair/claim')
}
export async function route(req: Request, p: Platform): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
    'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type, x-quire-filename, x-quire-mime',
    'access-control-max-age': '600',
  } })
  let response: Response
  try { response = await handle(req, p) } catch (err) { response = errorResponse(err) }
  response.headers.set('access-control-allow-origin', '*')
  return response
}
async function handle(req: Request, p: Platform): Promise<Response> {
  const url = new URL(req.url)
  const path = url.pathname
  const endpoint = req.method + ' ' + path
  const serverUrl = p.publicUrl || url.origin
  if (endpoint === 'GET /api/health') return json(p.health)
  if (endpoint === 'POST /api/workspaces/bootstrap' || endpoint === 'POST /api/pair/claim') {
    const input = await body(req)
    const { deviceName, platform } = deviceBody.parse(input)
    const deviceId = crypto.randomUUID()
    const token = randomToken()
    const hash = await sha256(new TextEncoder().encode(token))
    const now = Date.now()
    let workspaceId: string
    if (path.endsWith('/claim')) {
      const { code } = z.object({ code: z.string().regex(/^[A-Z0-9]{6}$/) }).parse(input)
      const [[row]] = await p.db.batch([[
        'INSERT INTO devices(id,name,platform,token_hash,created_at,workspace) SELECT ?,?,?,?,?,d.workspace FROM pairing p JOIN devices d ON d.id=p.device WHERE p.code=? AND p.expires>? RETURNING workspace',
        deviceId, deviceName, platform, hash, now, code, now],
        ['DELETE FROM pairing WHERE code=?', code]])
      if (!row) throw new ApiError(404, 'Invalid or expired pairing code')
      workspaceId = String(row.workspace)
    } else {
      const { accessKey, workspaceName } = z.object({ accessKey: z.string().optional(), workspaceName: z.string().trim().min(1).max(128).optional() }).parse(input)
      if (!p.health.allowPublicWorkspaces && (await p.accessKey() !== accessKey)) throw new ApiError(403, 'Invalid access key')
      workspaceId = p.health.allowPublicWorkspaces || workspaceName ? crypto.randomUUID() : 'default'
      await p.db.batch([['INSERT INTO workspaces(id,name) VALUES(?,?) ON CONFLICT(id) DO NOTHING', workspaceId, workspaceName || 'Quire'],
        ['INSERT INTO devices(id,workspace,name,platform,token_hash,created_at) VALUES(?,?,?,?,?,?)', deviceId, workspaceId, deviceName, platform, hash, now]])
    }
    return json({ workspaceId, deviceId, token, serverUrl })
  }

  const downloading = req.method === 'GET' && /^\/api\/blobs\/[^/]+$/.test(path)
  const device = await authenticate(p.db, req, downloading)
  const w = device.workspaceId
  if (endpoint === 'POST /api/pair/create') {
    const expiresAt = Date.now() + 300_000
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    for (let i = 0; i < 6; i++) {
      const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), n => alphabet[n % 32]).join('')
      const statements: Statement[] = [['DELETE FROM pairing WHERE expires<=?', Date.now()],
        ['INSERT INTO pairing(code,device,expires) VALUES(?,?,?) ON CONFLICT(code) DO NOTHING RETURNING code', code, device.deviceId, expiresAt]]
      const [, rows] = await p.db.batch(statements)
      if (rows.length) return json({ code, expiresAt, webLink: buildPairingUrl(serverUrl, code),
        deepLink: 'quire://connect?' + new URLSearchParams({ server: serverUrl, code }) })
    }
    throw new ApiError(503, 'Pairing service busy')
  }
  if (endpoint === 'GET /api/devices') {
    const [devices] = await p.db.batch([['SELECT id AS deviceId,name AS deviceName,platform,created_at AS createdAt FROM devices WHERE workspace=? ORDER BY created_at,id', w]])
    return json({ devices })
  }
  if (req.method === 'DELETE' && /^\/api\/devices\/[^/]+$/.test(path)) {
    const target = path.split('/').pop()!
    return p.exclusive(w, async () => {
      await authenticate(p.db, req)
      const [deleted] = await p.db.batch([['DELETE FROM devices WHERE id=? AND workspace=? RETURNING id', target, w]])
      if (!deleted.length) throw new ApiError(404, 'Device not found')
      for (const peer of p.peers(w)) if (peer.deviceId === target) peer.close(1008, 'Device revoked')
      return new Response(null, { status: 204 })
    })
  }
  if (endpoint === 'GET /api/sync/snapshot') {
    const value = url.searchParams.get('since') ?? '0'
    const since = Number(value)
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(since)) throw new ApiError(400, 'Invalid sequence')
    return json(await snapshot(p.db, w, since))
  }
  if (endpoint === 'POST /api/sync/push') {
    const { clientOpId, mutations } = pushBody.parse(await body(req))
    return p.exclusive(w, async () => {
      await authenticate(p.db, req)
      const { replay, result } = await push(p.db, device, clientOpId, mutations)
      if (!replay && result.appliedOps.length) broadcast(p.peers(w), { type: 'ops', seq: result.seq, ops: result.appliedOps, originDeviceId: device.deviceId })
      return json(result)
    })
  }
  if (endpoint === 'GET /api/meta/url') return json(await metadata(url.searchParams.get('url') ?? '', p.metadata))
  if (endpoint === 'POST /api/blobs') {
    const multipart = /^multipart\/form-data\b/i.test(req.headers.get('content-type') ?? '')
    const limit = p.maxBlobBytes + (multipart ? 64 * 1024 : 0)
    if (Number(req.headers.get('content-length')) > limit) throw new ApiError(413, 'Blob too large')
    let bytes = await readBytes(req.body, limit)
    let mime = req.headers.get('x-quire-mime') || req.headers.get('content-type') || 'application/octet-stream'
    let filename = req.headers.get('x-quire-filename')
    if (multipart) {
      let form: FormData
      try { form = await new Response(bytes, { headers: req.headers }).formData() } catch { throw new ApiError(400, 'Invalid multipart body') }
      const [file] = [...form.values()].filter((v): v is File => typeof v !== 'string')
      if (!file) throw new ApiError(400, 'File required')
      if (file.size > p.maxBlobBytes) throw new ApiError(413, 'Blob too large')
      bytes = new Uint8Array(await file.arrayBuffer())
      mime = req.headers.get('x-quire-mime') || file.type || 'application/octet-stream'
      filename ||= file.name
    }
    const blobId = crypto.randomUUID()
    const hash = await sha256(bytes)
    await p.blobs.put(blobId, bytes)
    try {
      await p.db.batch([['INSERT INTO blobs(id,workspace,size,mime,filename,sha256) VALUES(?,?,?,?,?,?)', blobId, w, bytes.length, mime, filename, hash]])
    } catch (err) { await p.blobs.remove(blobId); throw err }
    return json({ blobId, sizeBytes: bytes.length, mimeType: mime, sha256: hash })
  }
  if (downloading) {
    const key = path.split('/').pop()!
    const [[blob]] = await p.db.batch([['SELECT size,mime,filename FROM blobs WHERE workspace=? AND id=?', w, key]])
    if (!blob) throw new ApiError(404, 'Blob not found')
    const name = blob.filename && String(blob.filename).split(/[\\/]/).pop()
    const disposition = name ? "inline; filename*=UTF-8''" + encodeURIComponent(name).replace(/['()*]/g,
      c => '%' + c.charCodeAt(0).toString(16).toUpperCase()) : 'inline'
    return new Response(await p.blobs.get(key), { headers: {
      'content-disposition': disposition, 'content-type': String(blob.mime), 'content-length': String(blob.size), 'cache-control': 'private, max-age=31536000, immutable',
      'content-security-policy': "sandbox; default-src 'none'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    } })
  }
  throw new ApiError(404, 'Route not found')
}
