import { openDB, type DBSchema, type IDBPTransaction } from 'idb'
import { extractQuireBlobIds, replaceQuireBlobIds } from '@quire/shared'
import type { QuireItem, QuireStack, Snapshot, SyncMutation, SyncOp, WorkspaceCredentials } from '@quire/shared'
import { overlay, putItem, putStack, uid, type Records } from './model'
import { starter } from './starter'

interface State {
  lastSeq: number
  credentials?: WorkspaceCredentials
  demo: string[]
}
interface Batch {
  key?: number
  clientOpId: string
  mutations: SyncMutation[]
  sealed: boolean
}
interface Schema extends DBSchema {
  blobStatus: { key: string; value: { id: string; remote: string | null } }
  shareReceipts: { key: string; value: true }
  items: { key: string; value: QuireItem }
  stacks: { key: string; value: QuireStack }
  syncState: { key: string; value: State }
  outbox: { key: number; value: Batch }
  localBlobs: { key: string; value: Blob }
  localOnly: { key: string; value: QuireItem }
}
const stores = ['items', 'stacks', 'syncState', 'outbox', 'localBlobs', 'localOnly', 'shareReceipts', 'blobStatus'] as const
type Tx = IDBPTransaction<Schema, typeof stores, 'readwrite'>
export type LocalView = Records & State & { uploads: ReadonlyMap<string, string>; pending: number; held: Set<string>; confirmed: Map<string, QuireItem> }
const empty: State = { lastSeq: 0, demo: [] }

async function state(tx: Tx) {
  return (await tx.objectStore('syncState').get('workspace')) ?? empty
}
async function records(tx: Tx): Promise<Records> {
  return { items: await tx.objectStore('items').getAll(), stacks: await tx.objectStore('stacks').getAll() }
}
function putOp(tx: Tx, op: SyncOp) {
  if ('content' in op.entity) return tx.objectStore('items').put(op.entity)
  return tx.objectStore('stacks').put(op.entity)
}

function blobIds(item: QuireItem) {
  const ids = item.type === 'text' ? extractQuireBlobIds(item.content) : []
  if (item.meta.blobId) ids.unshift(item.meta.blobId)
  return ids
}

function rewriteItem(item: QuireItem, uploads: ReadonlyMap<string, string>) {
  const blobId = item.meta.blobId && uploads.get(item.meta.blobId)
  const content = item.type === 'text' ? replaceQuireBlobIds(item.content, uploads) : item.content
  return blobId || content !== item.content
    ? { ...item, content, meta: blobId ? { ...item.meta, blobId } : item.meta }
    : item
}

function pendingUpload(batch: Batch) {
  for (const m of batch.mutations) {
    if (m.op !== 'upsert_item') continue
    const id = blobIds(m.entity).find(id => id.startsWith('local-'))
    if (id) return { id, filename: m.entity.meta.blobId === id ? m.entity.meta.filename : undefined }
  }
}

async function removeUnusedBlobs(tx: Tx, candidates: Set<string>) {
  if (!candidates.size) return
  for (const store of ['items', 'localOnly'] as const) {
    for (const item of await tx.objectStore(store).getAll())
      if (item.deletedAt === null) for (const id of blobIds(item)) candidates.delete(id)
  }
  for (const batch of await tx.objectStore('outbox').getAll())
    for (const m of batch.mutations)
      if (m.op === 'upsert_item') for (const id of blobIds(m.entity)) candidates.delete(id)
  for (const id of candidates) await tx.objectStore('localBlobs').delete(id)
}

async function cancelItemEdits(tx: Tx, id: string, held: QuireItem | undefined, blobs: Set<string>) {
  const q = tx.objectStore('outbox')
  if (held) {
    await tx.objectStore('localOnly').delete(id)
    for (const id of blobIds(held)) blobs.add(id)
  }
  let inFlight = false
  for (const b of await q.getAll()) {
    // Older clients sealed before uploading. A batch with local blob IDs cannot have reached push.
    if (b.sealed && !pendingUpload(b)) {
      if (b.mutations.some(m => m.op === 'upsert_item' && m.entity.id === id)) inFlight = true
      continue
    }
    const remaining = b.mutations.filter(m => {
      if (m.entity.id !== id || (m.op !== 'upsert_item' && m.op !== 'delete_item')) return true
      if (m.op === 'upsert_item') for (const id of blobIds(m.entity)) blobs.add(id)
      return false
    })
    if (remaining.length === b.mutations.length) continue
    if (remaining.length) await q.put({ ...b, mutations: remaining, sealed: false })
    else await q.delete(b.key!)
  }
  return inFlight
}

async function enqueue(tx: Tx, changes: SyncMutation[]) {
  const q = tx.objectStore('outbox')
  const removed = new Set<string>()
  for (let m of changes) {
    const localOnly = tx.objectStore('localOnly')
    if (m.op === 'delete_stack') {
      for (const i of await localOnly.getAll())
        if (i.stackId === m.entity.id) await localOnly.put({ ...i, stackId: null })
    }
    const held = await localOnly.get(m.entity.id)
    let blocked = false
    if (m.op === 'upsert_item') {
      const uploads = new Map<string, string>()
      for (const id of blobIds(m.entity).filter(id => id.startsWith('local-'))) {
        const status = await tx.objectStore('blobStatus').get(id)
        if (status?.remote) uploads.set(id, status.remote)
        if (status?.remote === null) blocked = true
      }
      m = { ...m, entity: rewriteItem(m.entity, uploads) }
    }
    if (
      m.op === 'upsert_item' &&
      (blocked || new Blob([JSON.stringify(m)]).size > 510_000 ||
        (held?.meta.blobId && m.entity.meta.blobId === held.meta.blobId))
    ) {
      await localOnly.put(m.entity)
      continue
    }
    if (m.op === 'delete_item') {
      const confirmed = await tx.objectStore('items').get(m.entity.id)
      const inFlight = await cancelItemEdits(tx, m.entity.id, held, removed)
      if (!inFlight && (!confirmed || confirmed.deletedAt !== null)) continue
      if (m.baseVersion === 0 && confirmed?.version === 1) m = { ...m, baseVersion: 1 }
    } else if (held) await localOnly.delete(m.entity.id)
    // A sealed request keeps its exact payload and id across retries.
    const last = (await q.openCursor(null, 'prev'))?.value
    const previous = last?.mutations.at(-1)
    if (
      last &&
      !last.sealed &&
      previous &&
      m.op.startsWith('upsert') &&
      m.op === previous.op &&
      m.entity.id === previous.entity.id
    ) {
      last.mutations[last.mutations.length - 1] = { ...m, baseVersion: previous.baseVersion }
      await q.put(last)
    } else if (
      last &&
      !last.sealed &&
      last.mutations.length < 100 &&
      !last.mutations.some((change) => change.entity.id === m.entity.id) &&
      new Blob([JSON.stringify([...last.mutations, m])]).size < 500_000
    ) {
      last.mutations.push(m)
      await q.put(last)
    } else await q.add({ clientOpId: uid(), mutations: [m], sealed: false })
  }
  await removeUnusedBlobs(tx, removed)
}

export class Notebook {
  private db
  constructor(readonly name = 'quire-notebook') {
    this.db = openDB<Schema>(name, 4, {
      upgrade(db, oldVersion) {
        if (oldVersion < 4) db.createObjectStore('blobStatus', { keyPath: 'id' })
        if (oldVersion < 3) db.createObjectStore('shareReceipts')
        if (oldVersion < 2) db.createObjectStore('localOnly', { keyPath: 'id' })
        if (oldVersion >= 1) return
        db.createObjectStore('items', { keyPath: 'id' })
        db.createObjectStore('stacks', { keyPath: 'id' })
        db.createObjectStore('syncState')
        db.createObjectStore('outbox', { keyPath: 'key', autoIncrement: true })
        db.createObjectStore('localBlobs')
      },
    })
  }
  private async write<T>(work: (tx: Tx) => Promise<T>) {
    const tx = (await this.db).transaction(stores, 'readwrite')
    try {
      const result = await work(tx)
      await tx.done
      return result
    } catch (err) {
      try {
        tx.abort()
      } catch {}
      await tx.done.catch(() => {})
      throw err
    }
  }
  async init(seed: boolean) {
    await this.write(async (tx) => {
      if (await tx.objectStore('syncState').get('workspace')) return
      const demo: string[] = []
      if (seed && !(await tx.objectStore('items').count()) && !(await tx.objectStore('stacks').count())) {
        const sample = starter()
        for (const i of sample.items) {
          await tx.objectStore('items').put(i)
          demo.push(i.id)
        }
        for (const s of sample.stacks) {
          await tx.objectStore('stacks').put(s)
          demo.push(s.id)
        }
      }
      await tx.objectStore('syncState').put({ ...empty, demo }, 'workspace')
    })
  }
  async read(): Promise<LocalView> {
    const tx = (await this.db).transaction(stores)
    const [items, stacks, saved, queue, held, statuses] = await Promise.all([
      tx.objectStore('items').getAll(),
      tx.objectStore('stacks').getAll(),
      tx.objectStore('syncState').get('workspace'),
      tx.objectStore('outbox').getAll(),
      tx.objectStore('localOnly').getAll(),
      tx.objectStore('blobStatus').getAll(),
    ])
    const pending = queue.flatMap(b => b.mutations)
    for (const m of pending)
      if (m.op === 'upsert_item' || m.op === 'upsert_stack') m.entity.version = m.baseVersion
    return {
      ...overlay({ items, stacks }, [...pending, ...held.map(putItem)]),
      ...(saved ?? empty),
      uploads: new Map(statuses.flatMap(s => s.remote ? [[s.id, s.remote] as const] : [])),
      pending: queue.length,
      held: new Set(held.map((i) => i.id)),
      confirmed: new Map(items.map((i) => [i.id, i])),
    }
  }
  async change(mutations: SyncMutation[], blobs: [string, Blob][] = [], receipt?: string) {
    if (!mutations.length) return
    await this.write(async (tx) => {
      if (receipt) {
        const imported = tx.objectStore('shareReceipts')
        if (await imported.get(receipt)) return
        await imported.put(true, receipt)
      }
      const local = await state(tx)
      for (const [id, blob] of blobs) await tx.objectStore('localBlobs').put(blob, id)
      if (local.credentials) {
        await enqueue(tx, mutations)
        return
      }
      const before = await records(tx)
      const after = overlay(before, mutations)
      const touched = new Set(mutations.map((m) => m.entity.id))
      // Editing any part of a sample stack keeps the whole stack during migration.
      for (const i of [...before.items, ...after.items]) if (touched.has(i.id) && i.stackId) touched.add(i.stackId)
      for (const i of [...before.items, ...after.items]) if (i.stackId && touched.has(i.stackId)) touched.add(i.id)
      await tx
        .objectStore('syncState')
        .put({ ...local, demo: local.demo.filter((id) => !touched.has(id)) }, 'workspace')
      for (const i of after.items) if (touched.has(i.id)) await tx.objectStore('items').put(i)
      for (const s of after.stacks) if (touched.has(s.id)) await tx.objectStore('stacks').put(s)
      const removed = new Set<string>()
      for (const m of mutations) {
        if (m.op === 'delete_item') {
          await tx.objectStore('items').delete(m.entity.id)
          const previous = before.items.find(i => i.id === m.entity.id)
          if (previous) for (const id of blobIds(previous)) removed.add(id)
        } else if (m.op === 'delete_stack') await tx.objectStore('stacks').delete(m.entity.id)
      }
      await removeUnusedBlobs(tx, removed)
    })
  }
  async clearDemo() {
    await this.write(async (tx) => {
      const s = await state(tx)
      for (const id of s.demo) {
        await tx.objectStore('items').delete(id)
        await tx.objectStore('stacks').delete(id)
      }
      await tx.objectStore('syncState').put({ ...s, demo: [] }, 'workspace')
    })
  }
  async connect(credentials: WorkspaceCredentials) {
    await this.write(async (tx) => {
      const s = await state(tx)
      if (s.credentials) {
        if (
          s.credentials.workspaceId !== credentials.workspaceId ||
          s.credentials.serverUrl !== credentials.serverUrl
        )
          throw new Error('工作区不匹配')
        await tx.objectStore('syncState').put({ ...s, credentials }, 'workspace')
        return
      }
      const { items, stacks } = await records(tx)
      const mine = (e: QuireItem | QuireStack) => !s.demo.includes(e.id) && e.deletedAt === null
      await enqueue(tx, [
        ...stacks.filter(mine).map(putStack),
        ...items
          .filter(mine)
          .sort((a, b) => a.sortAt - b.sortAt)
          .map(putItem),
      ])
      await tx.objectStore('items').clear()
      await tx.objectStore('stacks').clear()
      await tx.objectStore('syncState').put({ lastSeq: 0, demo: [], credentials }, 'workspace')
    })
  }
  async receive(snapshot: Snapshot) {
    return this.write(async (tx) => {
      const s = await state(tx)
      if (snapshot.seq < s.lastSeq) return true
      if (snapshot.mode === 'full') {
        await tx.objectStore('items').clear()
        await tx.objectStore('stacks').clear()
        for (const i of snapshot.items) await tx.objectStore('items').put(i)
        for (const stack of snapshot.stacks) await tx.objectStore('stacks').put(stack)
      } else {
        const ops = snapshot.ops.filter((op) => op.seq > s.lastSeq)
        if (ops.length !== snapshot.seq - s.lastSeq || ops.some((op, i) => op.seq !== s.lastSeq + i + 1))
          return false
        for (const op of ops) await putOp(tx, op)
      }
      await tx.objectStore('syncState').put({ ...s, lastSeq: snapshot.seq }, 'workspace')
      return true
    })
  }
  async first() {
    return (await (await this.db).transaction('outbox').store.openCursor())?.value
  }
  async preparePush() {
    return this.write(async tx => {
      const q = tx.objectStore('outbox')
      const batch = (await q.openCursor())?.value
      if (!batch) return
      const upload = pendingUpload(batch)
      if (upload) {
        const { id, filename } = upload
        const blob = await tx.objectStore('localBlobs').get(id)
        if (!blob) throw new Error('本机找不到此附件')
        return { kind: 'upload' as const, id, blob, filename: filename ?? (blob as File).name ?? 'file' }
      }
      // From the first push attempt onward, retries must use this exact request.
      if (!batch.sealed) {
        batch.sealed = true
        await q.put(batch)
      }
      return { kind: 'push' as const, batch }
    })
  }
  async uploaded(local: string, remote: string) {
    await this.write(async tx => {
      const q = tx.objectStore('outbox')
      const store = tx.objectStore('localBlobs')
      const blob = await store.get(local)
      if (!blob) return // Deleted while the upload was in flight.
      const uploads = new Map([[local, remote]])
      for (const batch of await q.getAll()) {
        let changed = false
        for (const m of batch.mutations) {
          if (m.op !== 'upsert_item') continue
          const next = rewriteItem(m.entity, uploads)
          if (next !== m.entity) {
            m.entity = next
            changed = true
          }
        }
        if (changed) await q.put(batch)
      }
      for (const name of ['items', 'localOnly'] as const) {
        const items = tx.objectStore(name)
        for (const item of await items.getAll()) {
          const next = rewriteItem(item, uploads)
          if (next !== item) await items.put(next)
        }
      }
      // A focused editor or a second tab may still save the original local URI.
      await tx.objectStore('blobStatus').put({ id: local, remote })
      await store.put(blob, remote)
      await store.delete(local)
    })
  }
  async holdBlob(id: string) {
    await this.write(async (tx) => {
      const q = tx.objectStore('outbox')
      await tx.objectStore('blobStatus').put({ id, remote: null })
      const held = new Map<string, QuireItem>()
      for (const b of await q.getAll()) {
        const remaining: SyncMutation[] = []
        for (const m of b.mutations) {
          if (m.op === 'upsert_item' && blobIds(m.entity).includes(id)) held.set(m.entity.id, m.entity)
          else {
            held.delete(m.entity.id)
            remaining.push(m)
          }
        }
        if (remaining.length === b.mutations.length) continue
        if (remaining.length) await q.put({ ...b, mutations: remaining, clientOpId: uid(), sealed: false })
        else await q.delete(b.key!)
      }
      const localOnly = tx.objectStore('localOnly')
      for (const item of held.values())
        if (!(await localOnly.get(item.id))) await localOnly.put(item)
    })
  }
  async acknowledge(key: number, ops: SyncOp[], conflicts: QuireItem[]) {
    await this.write(async (tx) => {
      const q = tx.objectStore('outbox')
      const done = await q.get(key)
      if (!done) return
      await q.delete(key)
      const versions = new Map(ops.map((op) => [op.entity.id, op.entity.version]))
      for (const m of done.mutations) {
        const held = await tx.objectStore('localOnly').get(m.entity.id)
        const version = versions.get(m.entity.id)
        if (held && version !== undefined) await tx.objectStore('localOnly').put({ ...held, version })
      }
      for (const b of await q.getAll()) {
        for (const m of b.mutations) {
          const copy = conflicts.find((i) => i.meta.conflictOf === m.entity.id)
          if (copy && m.op === 'upsert_item') {
            m.entity = { ...m.entity, id: copy.id, meta: { ...m.entity.meta, conflictOf: copy.meta.conflictOf } }
          } else if (copy && m.op === 'delete_item') m.entity = { id: copy.id }
          m.baseVersion = versions.get(m.entity.id) ?? m.baseVersion
        }
        await q.put(b)
      }
      const removed = new Set<string>()
      for (const op of ops)
        if (op.op === 'delete_item') for (const id of blobIds(op.entity)) removed.add(id)
      await removeUnusedBlobs(tx, removed)
    })
  }
  async correctRejected(key: number, snapshot: Extract<Snapshot, { mode: 'full' }>) {
    // The server rejected the whole batch. Retain edits and avoid deleting a newer remote version.
    await this.write(async (tx) => {
      const q = tx.objectStore('outbox')
      const batch = await q.get(key)
      if (!batch) return
      const liveStacks = new Set(snapshot.stacks.filter((s) => s.deletedAt === null).map((s) => s.id))
      const all = new Map([...snapshot.items, ...snapshot.stacks].map((e) => [e.id, e]))
      batch.mutations = batch.mutations.filter((m) => {
        const remote = all.get(m.entity.id)
        if (m.op.startsWith('delete'))
          return remote && remote.deletedAt === null && remote.version === m.baseVersion
        if (m.op === 'upsert_stack') {
          if (remote?.deletedAt != null) return false
          liveStacks.add(m.entity.id)
        }
        if (m.op === 'upsert_item' && m.entity.stackId && !liveStacks.has(m.entity.stackId))
          m.entity.stackId = null
        m.baseVersion = Math.min(m.baseVersion, remote?.version ?? 0)
        return true
      })
      if (!batch.mutations.length) await q.delete(key)
      else await q.put({ ...batch, sealed: false, clientOpId: uid() })
    })
  }
  async blob(id: string) {
    const tx = (await this.db).transaction(['localBlobs', 'blobStatus'])
    const blobs = tx.objectStore('localBlobs')
    const blob = await blobs.get(id)
    if (blob || !id.startsWith('local-')) return blob
    const status = await tx.objectStore('blobStatus').get(id)
    if (status?.remote) return blobs.get(status.remote)
  }
  async cacheBlob(id: string, blob: Blob) {
    await (await this.db).put('localBlobs', blob, id)
  }
}
