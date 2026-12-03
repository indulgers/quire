import { z } from 'zod'

export const itemType = z.enum(['text', 'link', 'h5', 'image', 'file'])
export type ItemType = z.infer<typeof itemType>
export const id = z.string().min(1).max(128)
export const counter = z.number().int().nonnegative()
export const itemMeta = z.object({
  url: z.string().optional(), siteName: z.string().optional(), favicon: z.string().optional(),
  filename: z.string().optional(), mimeType: z.string().optional(), sizeBytes: counter.optional(),
  blobId: id.optional(), width: counter.optional(), height: counter.optional(),
  conflictOf: id.optional(), sourceDevice: z.string().optional(),
})
export type ItemMeta = z.infer<typeof itemMeta>
const fields = {
  id, title: z.string(), sortAt: counter, createdAt: counter, updatedAt: counter,
  version: counter, deletedAt: counter.nullable(),
}
export const item = z.object({
  ...fields, type: itemType, content: z.string(), meta: itemMeta,
  stackId: id.nullable(), orderIndex: z.number().finite(),
})
export const stack = z.object({ ...fields, pinnedAt: counter.nullable() })
export type QuireItem = z.infer<typeof item>
export type QuireStack = z.infer<typeof stack>

export const mutation = z.discriminatedUnion('op', [
  z.object({ op: z.literal('upsert_item'), entity: item, baseVersion: counter }),
  z.object({ op: z.literal('upsert_stack'), entity: stack, baseVersion: counter }),
  z.object({ op: z.literal('delete_item'), entity: z.object({ id }), baseVersion: counter }),
  z.object({ op: z.literal('delete_stack'), entity: z.object({ id }), baseVersion: counter }),
])
export type SyncMutation = z.infer<typeof mutation>
export type SyncOp = { seq: number } & (
  | { op: 'upsert_item' | 'delete_item'; entity: QuireItem }
  | { op: 'upsert_stack' | 'delete_stack'; entity: QuireStack }
)
export type Snapshot =
  | { mode: 'full'; seq: number; items: QuireItem[]; stacks: QuireStack[] }
  | { mode: 'delta'; seq: number; ops: SyncOp[] }
export interface PushResult { seq: number; appliedOps: SyncOp[]; conflicts: QuireItem[] }
export interface PairingPayload { code: string; expiresAt: number; deepLink: string; webLink: string }
export type DevicePlatform = 'windows' | 'linux' | 'macos' | 'ios' | 'android' | 'web'
export interface WorkspaceCredentials { workspaceId: string; deviceId: string; token: string; serverUrl: string }
export interface HealthInfo {
  ok: true; engine: 'node' | 'cloudflare'; storage: 'local' | 's3' | 'r2'
  allowPublicWorkspaces: boolean; version: string
}
export type WsServerMessage =
  | { type: 'hello'; seq: number; workspaceId: string; connectedDevices: string[] }
  | { type: 'presence'; connectedDevices: string[] }
  | { type: 'ops'; seq: number; ops: SyncOp[]; originDeviceId?: string }
  | { type: 'pong'; ts: number }
  | { type: 'resync_required' }
export const clientMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping'), ts: z.number().finite() }),
  z.object({ type: z.literal('catchup'), since: counter }),
])
export type WsClientMessage = z.infer<typeof clientMessage>
