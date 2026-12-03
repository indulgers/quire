import { uid, type QuireItem, type QuireStack, type SyncMutation } from '@quire/shared'
export { newItem, titleFrom, uid } from '@quire/shared'

export function newStack(title: string): QuireStack {
  const now = Date.now()
  return {
    id: uid(),
    title,
    sortAt: now,
    createdAt: now,
    updatedAt: now,
    version: 0,
    deletedAt: null,
    pinnedAt: null,
  }
}
export const putItem = (entity: QuireItem): SyncMutation => ({
  op: 'upsert_item',
  entity,
  baseVersion: entity.version,
})
export const putStack = (entity: QuireStack): SyncMutation => ({
  op: 'upsert_stack',
  entity,
  baseVersion: entity.version,
})
export type Records = { items: QuireItem[]; stacks: QuireStack[] }

export function overlay(base: Records, mutations: SyncMutation[]): Records {
  const items = new Map(base.items.map((i) => [i.id, i]))
  const stacks = new Map(base.stacks.map((s) => [s.id, s]))
  for (const m of mutations) {
    const id = m.entity.id
    if (m.op === 'upsert_item') {
      const i = m.entity
      if (i.stackId && items.get(id)?.stackId !== i.stackId) {
        const s = stacks.get(i.stackId)
        if (s) stacks.set(s.id, { ...s, sortAt: Math.max(s.sortAt, i.updatedAt) })
      }
      items.set(id, i)
    } else if (m.op === 'upsert_stack') stacks.set(id, m.entity)
    else if (m.op === 'delete_item') items.delete(id)
    else {
      stacks.delete(id)
      for (const i of items.values()) if (i.stackId === id) items.set(i.id, { ...i, stackId: null })
    }
  }
  return {
    items: [...items.values()].filter((i) => i.deletedAt === null),
    stacks: [...stacks.values()].filter((s) => s.deletedAt === null),
  }
}
