import type { QuireItem } from './types.js'

export function hasItemConflict(current: QuireItem, incoming: QuireItem, baseVersion: number): boolean {
  return baseVersion < current.version && (incoming.content !== current.content || current.deletedAt !== null)
}
export function createConflictCopy(incoming: QuireItem, sourceDevice: string, now: number): QuireItem {
  return {
    ...incoming, id: crypto.randomUUID(), meta: { ...incoming.meta, conflictOf: incoming.id, sourceDevice },
    createdAt: now, updatedAt: now, sortAt: now, version: 1, deletedAt: null,
  }
}
