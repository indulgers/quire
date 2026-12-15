import { fileMime } from './fileMime'
import { httpUrl, type DevicePlatform } from '@quire/shared'

export interface QuireBridge {
  writeText?(text: string): Promise<void>
  writeRich?(html: string, plain: string): Promise<void>
  writeImage?(blob: Blob): Promise<void>
  download?(blob: Blob, filename: string): Promise<void>
  open?(url: string): void
}
declare global {
  interface Window {
    quireNative?: QuireBridge
    __TAURI_INTERNALS__?: unknown
  }
  interface WindowEventMap {
    'quire:capture': CustomEvent<string | File[]>
    'quire:connect': CustomEvent<string>
    'quire:focus': Event
  }
}
export async function copyText(text: string) {
  if (window.quireNative?.writeText) return window.quireNative.writeText(text)
  if (native()) {
    try {
      await (await import('./tauri')).writeText(text)
      return
    } catch {}
  }
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {}
  }
  const el = document.createElement('textarea')
  el.value = text
  el.style.cssText = 'position:fixed;left:-10000px'
  const previous = document.activeElement as HTMLElement | null
  const parent = previous?.closest('dialog[open]') ?? Array.from(document.querySelectorAll('dialog[open]')).at(-1) ?? document.body
  parent.append(el)
  try {
    el.readOnly = true
    el.focus({ preventScroll: true })
    el.select()
    el.setSelectionRange(0, text.length)
    if (!document.execCommand('copy')) throw new Error('剪贴板不可用，请检查浏览器权限')
  } finally {
    el.remove()
    previous?.focus({ preventScroll: true })
  }
}
export async function copyRich(html: string | Promise<string>, plain: string) {
  if (window.quireNative?.writeRich) {
    await window.quireNative.writeRich(await html, plain)
    return true
  }
  if (desktopPanel()) {
    await (await import('./tauri')).writeHtml(await html, plain)
    return true
  }
  const formatted = Promise.resolve(html).then(value => new Blob([value], { type: 'text/html' }))
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': formatted,
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        }),
      ])
      return true
    } catch {}
  }
  await formatted
  await copyText(plain)
  return false
}
async function png(blob: Blob) {
  if (blob.type === 'image/png') return blob
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    canvas.getContext('2d')!.drawImage(image, 0, 0)
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('无法复制此图像'))), 'image/png'),
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}
export async function imageDataUrl(original: Blob): Promise<string> {
  const blob = /^image\/(?:png|jpeg|gif|webp|avif|bmp|tiff|x-icon)$/i.test(original.type) ? original : await png(original)
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}
export async function copyImage(blob: Promise<Blob>, mime?: string) {
  if (window.quireNative?.writeImage) return window.quireNative.writeImage(await blob)
  if (desktopPanel()) return (await import('./tauri')).writeImage(await (await png(await blob)).arrayBuffer())
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined')
    throw new Error('此浏览器无法复制图片，可导出原图')
  const formats: Record<string, Promise<Blob>> = { 'image/png': blob.then(png) }
  if (mime?.startsWith('image/') && mime !== 'image/png' && ClipboardItem.supports?.(mime)) formats[mime] = blob
  await navigator.clipboard.write([new ClipboardItem(formats)])
}
export async function download(blob: Blob, filename: string) {
  if (window.quireNative?.download) return window.quireNative.download(blob, filename)
  if (native()) return (await import('./tauri')).presentFile('export_temp_file', blob, filename)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
export function openLink(url: string) {
  if (!httpUrl(url)) throw new Error('链接地址无效')
  if (window.quireNative?.open) window.quireNative.open(url)
  else if (native()) return import('./tauri').then(api => api.openUrl(url))
  else window.open(url, '_blank', 'noopener,noreferrer')
}

export const native = () => Boolean(window.__TAURI_INTERNALS__)
export function devicePlatform(): DevicePlatform {
  const ua = navigator.userAgent
  if (/android/i.test(ua)) return 'android'
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'ios'
  if (native()) {
    if (/windows/i.test(ua)) return 'windows'
    if (/macintosh|mac os/i.test(ua)) return 'macos'
    if (/linux/i.test(ua)) return 'linux'
  }
  return 'web'
}
export const mobileNative = () => native() && ['ios', 'android'].includes(devicePlatform())
const desktopPanel = () => native() && !mobileNative()
let holds = 0
let update = Promise.resolve()
function updateHold(paused: boolean) {
  update = update.catch(console.error).then(async () => (await import('./tauri')).pauseAutoHide(paused))
  return update
}
export function holdPanel() {
  if (!desktopPanel()) return () => {}
  if (++holds === 1) void updateHold(true).catch(console.error)
  return () => {
    if (--holds === 0) void updateHold(false).catch(console.error)
  }
}

export function transferFiles(data: DataTransfer | null) {
  if (!data) return []
  if (data.files.length) return Array.from(data.files)
  return Array.from(data.items).filter(item => item.kind === 'file')
    .map(item => item.getAsFile()).filter((file): file is File => file !== null)
}

export async function pickFile(input: HTMLInputElement | null) {
  if (!input) return
  if (!desktopPanel()) return input.click()
  const release = holdPanel()
  const done = () => {
    input.removeEventListener('change', done)
    input.removeEventListener('cancel', done)
    release()
  }
  input.addEventListener('change', done, { once: true })
  input.addEventListener('cancel', done, { once: true })
  try {
    await update
    if (input.showPicker) input.showPicker()
    else input.click()
  } catch (error) {
    done()
    throw error
  }
}

export interface SharePayload {
  title?: string
  text?: string
  url?: string
  blob?: Blob
  filename?: string
  mimeType?: string
}

export async function shareContent({ blob, filename = '附件', mimeType, ...data }: SharePayload): Promise<'shared' | 'copied' | 'downloaded'> {
  if (blob) mimeType = fileMime(filename, mimeType, blob.type)
  if (!data.text?.trim()) delete data.text
  const text = [data.text, data.url].filter(Boolean).join('\n')
  if (!blob && !text) throw new Error('没有可分享的内容')
  if (mobileNative()) {
    const api = await import('./tauri')
    if (blob) await api.presentFile('share_temp_file', blob, filename, mimeType, text)
    else await api.shareText(data.title || '', text)
    return 'shared'
  }
  if (navigator.share) {
    const files = blob ? [new File([blob], filename, { type: mimeType || blob.type })] : undefined
    const withFiles = files && { ...data, files }
    const payload = withFiles && navigator.canShare?.(withFiles) ? withFiles : data
    if (!blob || payload === withFiles || text) {
      try {
        await navigator.share(payload)
      } catch (error) {
        if ((error as Error)?.name !== 'AbortError') throw error
      }
      // A dismissed share sheet also resolves silently. No success toast for either outcome.
      return 'shared'
    }
  }
  if (blob && !text) {
    await download(blob, filename)
    return 'downloaded'
  }
  await copyText(text)
  return 'copied'
}

export async function openFileWithSystem(blob: Blob, filename: string, mimeType?: string): Promise<void> {
  if (native()) return (await import('./tauri')).presentFile('open_temp_file', blob, filename, mimeType)
  await shareContent({ blob, filename, mimeType })
}
