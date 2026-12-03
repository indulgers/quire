import type { QuireItem, QuireStack, Snapshot, SyncMutation, SyncOp } from '../types.js'
import { hasItemConflict, createConflictCopy } from '../conflict.js'
import { ApiError, type Database, type Device, type Statement } from './platform.js'

type Entity = QuireItem | QuireStack
const seqQuery = (w: string): Statement => ['SELECT seq FROM workspaces WHERE id=?', w]
const parseOps = (rows: { data?: unknown }[]): SyncOp[] => rows.map(row => JSON.parse(String(row.data)))

export async function snapshot(db: Database, w: string, since: number, catchup = false): Promise<Snapshot> {
  if (since || catchup) {
    const [[head], rows] = await db.batch([seqQuery(w), ['SELECT data FROM ops WHERE workspace=? AND seq>? ORDER BY seq', w, since]])
    const seq = Number(head.seq)
    if (seq - since === rows.length) return { mode: 'delta', seq, ops: parseOps(rows) }
  }
  const [[head], rows] = await db.batch([seqQuery(w), ['SELECT kind,data FROM entities WHERE workspace=?', w]])
  const full: Snapshot = { mode: 'full', seq: Number(head.seq), items: [], stacks: [] }
  for (const row of rows) (row.kind === 'item' ? full.items : full.stacks).push(JSON.parse(String(row.data)))
  return full
}

export async function push(db: Database, device: Device, clientId: string, mutations: SyncMutation[], blobRow?: Statement) {
  const w = device.workspaceId
  const [[receipt]] = await db.batch([['SELECT first_seq,last_seq,conflicts FROM pushes WHERE workspace=? AND device=? AND client_id=?', w, device.deviceId, clientId]])
  if (receipt) {
    const [rows] = await db.batch([['SELECT data FROM ops WHERE workspace=? AND seq BETWEEN ? AND ? ORDER BY seq', w, receipt.first_seq, receipt.last_seq]])
    const conflicts: QuireItem[] = JSON.parse(String(receipt.conflicts))
    return { replay: true, result: { seq: Number(receipt.last_seq), appliedOps: parseOps(rows), conflicts } }
  }

  const ids = new Set(mutations.map(m => m.entity.id))
  const deletedStacks = mutations.filter(m => m.op === 'delete_stack').map(m => m.entity.id)
  for (const m of mutations) if (m.op === 'upsert_item' && m.entity.stackId) ids.add(m.entity.stackId)
  const stmt: Statement[] = [seqQuery(w),
    ['SELECT kind,data FROM entities WHERE workspace=? AND id IN (SELECT value FROM json_each(?))', w, JSON.stringify([...ids])]]
  if (deletedStacks.length) stmt.push(["SELECT kind,data FROM entities WHERE workspace=? AND kind='item' AND json_extract(data,'$.stackId') IN (SELECT value FROM json_each(?))", w, JSON.stringify(deletedStacks)])
  const [[head], ...groups] = await db.batch(stmt)
  let seq = Number(head.seq)
  const first = seq + 1
  const items = new Map<string, QuireItem>()
  const stacks = new Map<string, QuireStack>()
  for (const row of groups.flat()) {
    const entity = JSON.parse(String(row.data))
    ;(row.kind === 'item' ? items : stacks).set(entity.id, entity)
  }
  const ops: SyncOp[] = []
  const conflicts: QuireItem[] = []
  const now = Date.now()
  function saveItem(entity: QuireItem) {
    items.set(entity.id, entity)
    ops.push({ seq: ++seq, op: entity.deletedAt === null ? 'upsert_item' : 'delete_item', entity })
  }
  function saveStack(entity: QuireStack) {
    stacks.set(entity.id, entity)
    ops.push({ seq: ++seq, op: entity.deletedAt === null ? 'upsert_stack' : 'delete_stack', entity })
  }
  function timestamps(previous?: Entity) {
    return { createdAt: previous?.createdAt ?? now, updatedAt: now, sortAt: previous?.sortAt ?? now,
      version: (previous?.version ?? 0) + 1, deletedAt: null }
  }
  for (const m of mutations) {
    const isItem = m.op.endsWith('_item')
    const old = (isItem ? items : stacks).get(m.entity.id)
    if (m.baseVersion > (old?.version ?? 0)) throw new ApiError(409, 'Unknown base version')
    if (m.op === 'delete_item' || m.op === 'delete_stack') {
      if (!old || old.deletedAt !== null) continue
      if (m.baseVersion !== old.version) throw new ApiError(409, 'Delete requires current version')
      if ('content' in old) saveItem({ ...old, ...timestamps(old), deletedAt: now })
      else {
        for (const i of items.values()) if (i.stackId === old.id && i.deletedAt === null) saveItem({ ...i, ...timestamps(i), stackId: null })
        saveStack({ ...old, ...timestamps(old), deletedAt: now })
      }
    } else if (m.op === 'upsert_stack') {
      if (old?.deletedAt != null) throw new ApiError(409, 'Stack has been deleted')
      saveStack({ ...m.entity, ...timestamps(old) })
    } else {
      const previous = items.get(m.entity.id)
      const conflict = previous && hasItemConflict(previous, m.entity, m.baseVersion)
      let next: QuireItem = { ...m.entity, ...timestamps(previous) }
      if (conflict) {
        saveItem(previous)
        next = createConflictCopy(m.entity, device.deviceId, now)
      }
      const parent = next.stackId === null ? undefined : stacks.get(next.stackId)
      if (next.stackId !== null && (!parent || parent.deletedAt !== null)) {
        if (conflict) next.stackId = null
        else throw new ApiError(409, 'Stack is unavailable')
      }
      if (conflict) conflicts.push(next)
      saveItem(next)
      if (parent && next.stackId !== null && (conflict || next.stackId !== previous?.stackId)) {
        saveStack({ ...parent, ...timestamps(parent), sortAt: now })
      }
    }
  }
  const writes: Statement[] = blobRow ? [blobRow] : []
  for (const op of ops) {
    writes.push(['INSERT INTO entities(workspace,kind,id,data) VALUES(?,?,?,?) ON CONFLICT(workspace,kind,id) DO UPDATE SET data=excluded.data',
      w, op.op.endsWith('_item') ? 'item' : 'stack', op.entity.id, JSON.stringify(op.entity)],
    ['INSERT INTO ops(workspace,seq,data) VALUES(?,?,?)', w, op.seq, JSON.stringify(op)])
  }
  writes.push(['UPDATE workspaces SET seq=MAX(seq,?) WHERE id=?', seq, w],
    ['INSERT INTO pushes(workspace,device,client_id,first_seq,last_seq,conflicts) VALUES(?,?,?,?,?,?)', w, device.deviceId, clientId, first, seq, JSON.stringify(conflicts)])
  await db.batch(writes)
  return { replay: false, result: { seq, appliedOps: ops, conflicts } }
}
