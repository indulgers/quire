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

export function uid() {
  return (
    crypto.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
  )
}

export function titleFrom(text: string) {
  return (
    text
      .trim()
      .split('\n')[0]
      ?.replace(/^#{1,6}\s+/, '')
      .slice(0, 100) || '未命名'
  )
}

export function newItem(content: string, file?: { name?: string; type: string; size: number }): QuireItem {
  const now = Date.now()
  const type = detectContentType(file ?? content)
  const title =
    file?.name ??
    (type === 'h5' ? content.match(/<title\b[^>]*>([^<]+)<\/title>/i)?.[1] || 'HTML 页面' : titleFrom(content))
  return {
    id: uid(),
    type,
    title,
    content,
    meta: file
      ? { filename: file.name, mimeType: file.type, sizeBytes: file.size }
      : type === 'link'
        ? { url: content.trim() }
        : {},
    stackId: null,
    orderIndex: 0,
    sortAt: now,
    createdAt: now,
    updatedAt: now,
    version: 0,
    deletedAt: null,
  }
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
