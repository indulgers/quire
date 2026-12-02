import { clientMessage } from '../types.js'
import { ApiError, authenticate, broadcast, type Device, type Peer, type Platform } from './platform.js'
import { snapshot } from './sync.js'

const connected = (peers: Peer[]) => [...new Set(peers.map(p => p.deviceId))]
export async function socketDevice(platform: Pick<Platform, 'db'>, req: Request) {
  const device = await authenticate(platform.db, req, true)
  if (device.deviceId !== new URL(req.url).searchParams.get('deviceId')) throw new ApiError(403, 'Device mismatch')
  return device
}
export function presence(p: Platform, w: string) {
  const peers = p.peers(w)
  broadcast(peers, { type: 'presence', connectedDevices: connected(peers) })
}
export async function openSocket(p: Platform, req: Request, accept: (device: Device) => Peer) {
  const device = await socketDevice(p, req)
  return p.exclusive(device.workspaceId, async () => {
    await socketDevice(p, req)
    const [[row]] = await p.db.batch([['SELECT seq FROM workspaces WHERE id=?', device.workspaceId]])
    const peer = accept(device)
    const peers = p.peers(device.workspaceId)
    broadcast([peer], { type: 'hello', seq: Number(row.seq), workspaceId: device.workspaceId, connectedDevices: connected(peers) })
    presence(p, device.workspaceId)
  })
}
export async function socketMessage(p: Platform, device: Device, peer: Peer, input: string) {
  let message
  try { message = clientMessage.parse(JSON.parse(input)) } catch { peer.close(1008, 'Invalid message'); return }
  if (message.type === 'ping') { broadcast([peer], { type: 'pong', ts: message.ts }); return }
  const since = message.since
  await p.exclusive(device.workspaceId, async () => {
    const data = await snapshot(p.db, device.workspaceId, since, true)
    broadcast([peer], data.mode === 'full' ? { type: 'resync_required' } : { type: 'ops', seq: data.seq, ops: data.ops })
  })
}
