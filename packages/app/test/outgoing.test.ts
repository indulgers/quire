// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { clearMocks } from '@tauri-apps/api/mocks'
import { download as exportOriginal, openFileWithSystem, shareContent } from '../src/platform/bridge'

afterEach(() => {
  clearMocks()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete window.quireNative
})
function browser(methods: Partial<Navigator>) {
  vi.stubGlobal(
    'navigator',
    Object.create(navigator, Object.fromEntries(Object.entries(methods).map(([name, value]) => [name, { value }]))),
  )
}
it('shares text and links, and silently handles a dismissed sheet', async () => {
  const share = vi.fn().mockResolvedValue(undefined)
  browser({ share })
  await shareContent({ title: '笔记', text: '正文' })
  await shareContent({ url: 'https://example.org/' })
  expect(share.mock.calls).toEqual([[{ title: '笔记', text: '正文' }], [{ url: 'https://example.org/' }]])
  share.mockRejectedValue(new DOMException('Cancelled', 'AbortError'))
  await expect(shareContent({ text: '取消' })).resolves.toBe('shared')
  share.mockRejectedValue(new Error('failed'))
  await expect(shareContent({ text: '正文' })).rejects.toThrow('failed')
})
it('sends the original named file and bytes when supported', async () => {
  const share = vi.fn()
  const canShare = vi.fn(() => true)
  browser({ share, canShare })
  const blob = new Blob(['原件'])
  expect(await shareContent({ blob, filename: '稿.doc', mimeType: 'application/msword' })).toBe('shared')
  const file = share.mock.calls[0][0].files[0]
  expect(file).toBeInstanceOf(File)
  expect([file.name, file.type, await file.text()]).toEqual(['稿.doc', 'application/msword', '原件'])
  expect(canShare).toHaveBeenCalledWith({ files: [file] })
  await shareContent({ blob, filename: '空类型.docx' })
  expect(share.mock.calls[1][0].files[0].type).toBe(
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  )
  await shareContent({ blob, filename: 'attachment.constructor' })
  expect(share.mock.calls[2][0].files[0].type).toBe('application/octet-stream')
})
it('downloads unsupported files and copies both text and URL in the browser fallback', async () => {
  const download = vi.fn()
  const writeText = vi.fn()
  window.quireNative = { download, writeText }
  browser({ share: undefined, canShare: undefined })
  expect(await shareContent({ text: '笔记', url: 'https://example.org' })).toBe('copied')
  expect(writeText).toHaveBeenCalledWith('笔记\nhttps://example.org')
  browser({ share: vi.fn(), canShare: () => false })
  const blob = new Blob(['file'])
  expect(await shareContent({ blob, filename: 'a.pages' })).toBe('downloaded')
  expect(download).toHaveBeenCalledWith(blob, 'a.pages')
  await openFileWithSystem(blob, 'a.pages')
  expect(download).toHaveBeenCalledTimes(2)
})
it.each(['Android', 'iPhone', 'Macintosh'])('passes original bytes and metadata to native %s', async (ua) => {
  browser({ userAgent: ua })
  const ipc = vi
    .fn<(command: string, args: unknown, options?: { headers: HeadersInit }) => Promise<void>>()
    .mockResolvedValue()
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke: ipc })
  const blob = new Blob(['file'], { type: 'application/pdf' })
  await openFileWithSystem(blob, '合同.pdf')
  const [command, body, options] = ipc.mock.calls[0]
  expect(command).toBe('open_temp_file')
  expect(
    ua === 'Android' ? atob((body as { base64: string }).base64) : new TextDecoder().decode(body as ArrayBuffer),
  ).toBe('file')
  expect(decodeURIComponent(new Headers(options?.headers).get('x-quire-name')!)).toBe('合同.pdf')
  await exportOriginal(blob, '合同.pdf')
  expect(ipc.mock.calls.at(-1)?.[0]).toBe('export_temp_file')
  if (ua !== 'Macintosh') {
    await shareContent({ text: '文字', url: 'https://example.org' })
    expect(ipc.mock.calls.at(-1)?.slice(0, 2)).toEqual(['share_text', { title: '', text: '文字\nhttps://example.org' }])
    await shareContent({ blob, filename: '合同.pdf' })
    expect(ipc.mock.calls.at(-1)?.[0]).toBe('share_temp_file')
  } else {
    expect(await shareContent({ blob, filename: '合同.pdf' })).toBe('downloaded')
    expect(ipc.mock.calls.at(-1)?.[0]).toBe('export_temp_file')
  }
})

it.each([true, false])('shares formatted-card text with its original when files are supported (%s)', async supported => {
  const share = vi.fn(async () => {})
  browser({ share, canShare: () => supported })
  const blob = new Blob(['image'], { type: 'image/png' })
  await shareContent({ title: '旅行', text: '海边', blob, filename: '封面.png' })
  expect(share).toHaveBeenCalledWith(supported
    ? { title: '旅行', text: '海边', files: [expect.objectContaining({ name: '封面.png', type: 'image/png' })] }
    : { title: '旅行', text: '海边' })
})

it.each(['Android', 'iPhone'])('passes an image and its caption together to native %s', async userAgent => {
  browser({ userAgent, canShare: undefined })
  const ipc = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke: ipc })
  const blob = new Blob(['image'], { type: 'image/png' })
  await shareContent({ blob, filename: '海边.png', text: '海边\n日落' })
  expect(ipc).toHaveBeenCalledTimes(1)
  expect(ipc.mock.calls[0].slice(0, 2)).toEqual(['share_temp_file', { base64: btoa('image'), text: '海边\n日落' }])
  const headers = new Headers(ipc.mock.calls[0][2].headers)
  expect(decodeURIComponent(headers.get('x-quire-name')!)).toBe('海边.png')
  expect(headers.get('x-quire-type')).toBe('image/png')
})

it('does not share or copy blank text, even with a title', async () => {
  const share = vi.fn(), writeText = vi.fn(), download = vi.fn()
  browser({ share, canShare: undefined })
  window.quireNative = { writeText, download }
  await expect(shareContent({ title: '图片', text: '\n  ' })).rejects.toThrow('没有可分享的内容')
  const blob = new Blob(['image'], { type: 'image/png' })
  expect(await shareContent({ text: '  ', blob, filename: '原图.png' })).toBe('downloaded')
  expect(download).toHaveBeenCalledWith(blob, '原图.png')
  expect(share).not.toHaveBeenCalled()
  expect(writeText).not.toHaveBeenCalled()
})
