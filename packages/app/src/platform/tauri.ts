import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { getCurrent } from '@tauri-apps/plugin-deep-link'
import { writeHtml, writeImage, writeText } from '@tauri-apps/plugin-clipboard-manager'
import { openUrl } from '@tauri-apps/plugin-opener'
import { fileMime } from './fileMime'
import { devicePlatform } from './bridge'
import type { SyncClient } from '../sync/syncClient'
export { openUrl, writeHtml, writeImage, writeText }

export function pauseAutoHide(paused: boolean) {
  return invoke<void>('set_auto_hide_paused', { paused })
}

type SharePart = { kind: 'text'; value: string } | { kind: 'file'; name: string; mime: string; size: number }
type Share = { id: string; parts: SharePart[] }

async function importShares(client: SyncClient) {
  for (const { id, parts } of await invoke<Share[]>('take_pending_shares')) {
    for (const [index, part] of parts.entries()) {
      let input: string | File
      if (part.kind === 'text') input = part.value
      else {
        const chunks: ArrayBuffer[] = []
        for (let offset = 0; offset < part.size;) {
          const raw = await invoke<ArrayBuffer | number[]>('read_share_file', { id, index, offset })
          const bytes = Array.isArray(raw) ? Uint8Array.from(raw).buffer : raw
          if (!bytes.byteLength) throw new Error('分享附件读取不完整')
          chunks.push(bytes)
          offset += bytes.byteLength
        }
        input = new File(chunks, part.name, { type: part.mime })
      }
      await client.capture(input, null, undefined, id + ':' + index)
    }
    await invoke('acknowledge_share', { id })
  }
}

export async function attach(client: SyncClient, search: () => void, report: (message: string) => void, signal: AbortSignal) {
  const listeners: UnlistenFn[] = []
  const cleanup = () => listeners.splice(0).forEach(stop => stop())
  const connect = (url: string) => window.dispatchEvent(new CustomEvent('quire:connect', { detail: url }))
  let imports = Promise.resolve()
  const drain = () => {
    imports = imports.then(() => importShares(client)).catch(error => report(String(error)))
  }
  try {
    listeners.push(await listen<string>('quire:connect', event => connect(event.payload)))
    const platform = devicePlatform()
    if (platform === 'android') {
      listeners.push(await listen('quire:capture', drain))
      drain()
    } else if (platform !== 'ios') {
      listeners.push(await listen('quire:focus', () => window.dispatchEvent(new Event('quire:focus'))))
      listeners.push(await listen('quire:search', search))
    }
    const urls = await getCurrent()
    if (!signal.aborted) for (const url of urls ?? []) connect(url)
  } catch (error) {
    cleanup()
    throw error
  }
  if (signal.aborted) cleanup()
  else signal.addEventListener('abort', cleanup, { once: true })
}

export async function presentFile(
  command: 'open_temp_file' | 'share_temp_file' | 'export_temp_file',
  blob: Blob,
  filename: string,
  mime?: string,
  text?: string,
) {
  let payload: ArrayBuffer | { base64: string; text?: string }
  if (devicePlatform() === 'android' || text) {
    // Android requires JSON. Use it for captions too, keeping arbitrary text out of IPC headers.
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    payload = { base64: url.slice(url.indexOf(',') + 1) }
    if (text) payload.text = text
  } else payload = await blob.arrayBuffer()
  await invoke(command, payload, {
    headers: { 'x-quire-name': encodeURIComponent(filename), 'x-quire-type': fileMime(filename, mime, blob.type) },
  })
}

export function shareText(title: string, text: string) {
  return invoke<void>('share_text', { title, text })
}
