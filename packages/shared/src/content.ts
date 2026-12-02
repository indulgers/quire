import type { ItemType, QuireItem, QuireStack } from './types.js'

export function httpUrl(input: string): URL | null {
  if (!/^https?:\/\//i.test(input) || /\s/.test(input)) return null
  try { return new URL(input) } catch { return null }
}

type FileInfo = { name?: string; type?: string }
type Capture = string | FileInfo | { text?: string; file?: FileInfo | null }
export function detectContentType(input: Capture): ItemType {
  const content = typeof input === 'string' ? input : ('text' in input ? input.text ?? '' : '')
  const file = typeof input === 'string' ? null : 'file' in input ? input.file :
    ('name' in input || 'type' in input ? input : null)
  if (file) {
    if (file.type?.toLowerCase().startsWith('image/')) return 'image'
    if (/\.html?$/i.test(file.name ?? '') || file.type?.toLowerCase() === 'text/html') return 'h5'
    return 'file'
  }
  const text = content.trim()
  if (/^(?:<!doctype\s+html\b|<html(?:\s|>))/i.test(text) ||
      (/<(?:script|style)\b[^>]*>/i.test(text) &&
       /<(?!\/?(?:script|style)\b)[a-z][\w:-]*(?:\s[^>]*)?\s*\/?>/i.test(text))) return 'h5'
  return httpUrl(text) ? 'link' : 'text'
}

export type StreamEntry =
  | { kind: 'item'; item: QuireItem }
  | { kind: 'stack'; stack: QuireStack; items: QuireItem[] }
export function buildStreamEntries(items: readonly QuireItem[], stacks: readonly QuireStack[],
  query = '', filterType: ItemType | readonly ItemType[] | 'all' | null = 'all'): StreamEntry[] {
  const needle = query.trim().toLowerCase()
  const byType = (i: QuireItem) => !filterType || filterType === 'all' || (Array.isArray(filterType) ? filterType.includes(i.type) : i.type === filterType)
  const contains = (s?: string) => s?.toLowerCase().includes(needle)
  const matches = (i: QuireItem) => [i.title, i.content, i.meta.filename, i.meta.url].some(contains)
  const members = new Map<string, QuireItem[]>()
  const entries: StreamEntry[] = []
  for (const i of items) {
    if (i.deletedAt !== null) continue
    if (i.stackId !== null) {
      const group = members.get(i.stackId) ?? []
      group.push(i)
      members.set(i.stackId, group)
    } else if (byType(i) && matches(i)) entries.push({ kind: 'item', item: i })
  }
  for (const s of stacks) {
    if (s.deletedAt !== null) continue
    const group = members.get(s.id) ?? []
    const titleMatch = contains(s.title)
    if (!(titleMatch && (!filterType || filterType === 'all')) &&
        !group.some(i => byType(i) && (titleMatch || matches(i)))) continue
    entries.push({ kind: 'stack', stack: s, items: group.sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id)) })
  }
  const pin = (e: StreamEntry) => e.kind === 'stack' ? e.stack.pinnedAt ?? -1 : -1
  const record = (e: StreamEntry) => e.kind === 'stack' ? e.stack : e.item
  return entries.sort((a, b) => pin(b) - pin(a) || record(b).sortAt - record(a).sortAt ||
    record(a).id.localeCompare(record(b).id))
}
