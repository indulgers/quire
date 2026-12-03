import type { QuireItem } from '@quire/shared'
import type { SyncClient } from '../sync/syncClient'

export function filename(item: QuireItem) {
  return item.meta.filename || item.title + (item.type === 'h5' && !/\.html?$/i.test(item.title) ? '.html' : '')
}
export function original(item: QuireItem, client: SyncClient) {
  return item.type === 'h5' && !item.meta.blobId ? new Blob([item.content], { type: 'text/html' }) : client.blob(item)
}
