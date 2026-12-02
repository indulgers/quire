import type { HealthInfo, WsServerMessage } from '../types.js'

export type Statement = [string, ...(string | number | null)[]]
export type Row = Record<string, string | number | null>
export interface Database { batch(statements: Statement[]): Promise<Row[][]> }
export interface BlobStorage {
  put(key: string, bytes: Uint8Array<ArrayBuffer>): Promise<void>
  get(key: string): Promise<ReadableStream<Uint8Array>>
  remove(key: string): Promise<void>
}
export interface Device { workspaceId: string; deviceId: string }
export interface Peer {
  deviceId: string
  send(data: string): void
  close(code: number, reason: string): void
}
export interface Platform {
  db: Database
  blobs: BlobStorage
  health: HealthInfo
  accessKey(): Promise<string>
  maxBlobBytes: number
  publicUrl?: string
  metadata(url: URL, signal: AbortSignal): Promise<Response>
  peers(workspace: string): Peer[]
  exclusive<T>(workspace: string, run: () => Promise<T>): Promise<T>
}
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
export function broadcast(peers: Peer[], message: WsServerMessage) {
  const data = JSON.stringify(message)
  for (const peer of peers) {
    try { peer.send(data) } catch { peer.close(1011, 'Socket unavailable') }
  }
}
export function workspaceQueue(): Platform['exclusive'] {
  const tails = new Map<string, Promise<unknown>>()
  return async (id, run) => {
    const task = (tails.get(id) ?? Promise.resolve()).then(run)
    const tail = task.catch(() => {})
    tails.set(id, tail)
    try { return await task } finally { if (tails.get(id) === tail) tails.delete(id) }
  }
}
export const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('')
export async function sha256(bytes: BufferSource) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('')
}
export async function authenticate(db: Database, request: Request, queryAllowed = false): Promise<Device> {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1] ??
    (queryAllowed && new URL(request.url).searchParams.get('token'))
  if (!token) throw new ApiError(401, 'Device token required')
  const [[device]] = await db.batch([['SELECT workspace, id FROM devices WHERE token_hash=?', await sha256(new TextEncoder().encode(token))]])
  if (!device) throw new ApiError(401, 'Invalid device token')
  return { workspaceId: String(device.workspace), deviceId: String(device.id) }
}
export async function readBytes(stream: ReadableStream<Uint8Array> | null, limit: number, truncate = false): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = []
  let length = 0
  const reader = stream?.getReader()
  if (reader) {
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (length + value.length > limit) {
          void reader.cancel().catch(() => {})
          if (!truncate) throw new ApiError(413, 'Body too large')
          chunks.push(value.subarray(0, limit - length))
          length = limit
          break
        }
        chunks.push(value)
        length += value.length
      }
    } finally { reader.releaseLock() }
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return bytes
}
