// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from '../src/App'
import { Notebook } from '../src/store/db'
import { newStack, putItem, putStack, uid } from '../src/store/model'
import { SyncClient } from '../src/sync/syncClient'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let root: Root
let client: SyncClient
const photo = () => new File(['photo'], 'beach.png', { type: 'image/png' })
const file = () => new File(['file'], 'ticket.pdf', { type: 'application/pdf' })

async function launch(inputs: (string | File)[], existing = false) {
  client = new SyncClient(new Notebook(uid()))
  await client.start(false)
  if (existing) await client.change([putStack(newStack('旅行'))])
  const ids = []
  for (const input of inputs) ids.push(await client.capture(input))
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:photo'
    static revokeObjectURL = () => {}
  })
  const parent = document.body.appendChild(document.createElement('div'))
  root = createRoot(parent)
  await act(() => root.render(<App client={client} />))
  return ids
}
afterEach(async () => {
  await act(() => root?.unmount())
  client?.stop()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete window.quireNative
  document.body.replaceChildren()
  delete document.documentElement.dataset.theme
})
const card = (id: string) => document.querySelector<HTMLElement>(`[data-item-id="${id}"]`)!
function button(container: ParentNode, label: string) {
  const found = [...container.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent) === label)
  expect(found, label).toBeDefined()
  return found!
}
async function click(el: HTMLElement) {
  await act(() => el.click())
}
async function openMenu(container: ParentNode) {
  const menu = container.querySelector('details')!
  await act(async () => {
    const toggled = new Promise(resolve => menu.addEventListener('toggle', resolve, { once: true }))
    menu.querySelector('summary')!.click()
    await toggled
  })
  expect(menu.open).toBe(true)
  return menu
}
async function webkitClick(menu: HTMLDetailsElement, label: string) {
  const target = button(menu, label)
  await act(() => {
    target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    menu.querySelector('summary')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
  })
  expect(menu.open).toBe(true)
  await click(target)
}
async function until(check: () => void) {
  await act(() => vi.waitFor(check))
}

it('keeps theme and delete actions clickable when WebKit blurs the summary without focusing the button', async () => {
  const [id] = await launch([photo()])
  const theme = await openMenu(document.querySelector('.topbar')!)
  await webkitClick(theme, '深色')
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(theme.open).toBe(false)
  await webkitClick(await openMenu(card(id)), '删除')
  await until(() => expect(client.get().items).toHaveLength(0))
  expect(card(id)).toBeNull()
})
it('dismisses an open menu with Escape or a pointer press outside it', async () => {
  await launch([])
  const menu = await openMenu(document.querySelector('.topbar')!)
  await act(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  expect(menu.open).toBe(false)
  await openMenu(document.querySelector('.topbar')!)
  await act(() => document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })))
  expect(menu.open).toBe(false)
})
it.each([['image', photo], ['file', file]] as const)('creates and opens a new stack from one %s card', async (_, input) => {
  const [id] = await launch([input()])
  const menu = await openMenu(card(id))
  await click(button(menu, '放入新主题卡'))
  await until(() => expect(client.get().stacks).toHaveLength(1))
  expect(document.querySelector('dialog[open]')?.contains(card(id))).toBe(true)
  expect(client.get().items[0].stackId).toBe(client.get().stacks[0].id)
})
it('offers an existing stack on every card type and shares the original from a media-only stack', async () => {
  const ids = await launch([photo(), file(), '<html><title>map</title></html>', 'https://example.org', 'memo'], true)
  const share = vi.fn(async () => {})
  Object.defineProperties(navigator, {
    share: { configurable: true, value: share },
    canShare: { configurable: true, value: () => true },
  })
  try {
    for (const [index, id] of ids.entries()) {
      const menu = await openMenu(card(id))
      await click(button(menu, '加入主题卡：旅行'))
      await until(() => expect(client.get().items.find(i => i.id === id)?.stackId).toBe(client.get().stacks[0].id))
      const stack = document.querySelector('.stack-card')!
      if (index === 1) {
        expect(stack.textContent).not.toMatch(/纯文本|Markdown|富文本/)
        await click(button(stack, '分享首个附件'))
        await until(() => expect(share).toHaveBeenCalledTimes(1))
        expect(share.mock.lastCall).toMatchObject([{ files: [{ name: 'beach.png', type: 'image/png' }] }])
        await click(button(stack, '打开查看'))
        expect(document.querySelectorAll('dialog[open] .block')).toHaveLength(2)
        await click(button(document.querySelector('dialog')!, '关闭'))
      }
    }
    expect(button(document.querySelector('.stack-card')!, '纯文本')).toBeDefined()
  } finally {
    Reflect.deleteProperty(navigator, 'share')
    Reflect.deleteProperty(navigator, 'canShare')
  }
})
it('drags an image as a card and enables stacking one selected card', async () => {
  const [id] = await launch([photo()])
  await until(() => expect(card(id).querySelector('img')).toBeTruthy())
  const image = card(id).querySelector('img')!
  expect(image.draggable).toBe(false)
  const dataTransfer = { setData: vi.fn(), effectAllowed: '' }
  image.dispatchEvent(Object.assign(new Event('dragstart', { bubbles: true }), { dataTransfer }))
  expect(dataTransfer.setData).toHaveBeenCalledWith('application/x-quire-item', id)
  await click(button(card(id), '选择卡片'))
  const group = button(document, '叠成主题卡')
  expect(group.disabled).toBe(false)
  await click(group)
  await until(() => expect(client.get().items[0].stackId).toBe(client.get().stacks[0]?.id))
})

function attach(composer: Element, ...files: File[]) {
  const picker = composer.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(picker, 'files', { configurable: true, value: files })
  return act(() => { picker.dispatchEvent(new Event('change', { bubbles: true })) })
}
function typeDraft(composer: Element, text: string) {
  const input = composer.querySelector('textarea')!
  return act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function selectedMode(composer: Element) {
  return [...composer.querySelectorAll('.capture-mode [aria-pressed=true]')].map(b => b.textContent)
}
it.each(['picker', 'paste', 'drop'])('stages one image from %s and sends an image card by default', async source => {
  await launch([])
  const composer = document.querySelector('.main-composer')!
  const input = composer.querySelector('textarea')!
  const image = photo()
  if (source === 'picker') await attach(composer, image)
  else await act(() => {
    const transfer = { files: [image], types: ['Files'], getData: () => '' }
    input.dispatchEvent(Object.assign(new Event(source, { bubbles: true, cancelable: true }),
      source === 'paste' ? { clipboardData: transfer } : { dataTransfer: transfer }))
  })
  expect(composer.querySelector('img')?.alt).toBe(image.name)
  expect(document.activeElement).toBe(input)
  expect(client.get().items).toHaveLength(0)
  expect(selectedMode(composer)).toEqual(['图片卡'])
  await click(button(composer, '保存卡片'))
  await until(() => expect(client.get().items).toMatchObject([{ type: 'image', content: '',
    meta: { blobId: expect.stringMatching(/^local-/), mimeType: image.type, filename: image.name, sizeBytes: image.size } }]))
  expect(card(client.get().items[0].id).querySelector('.type-label')?.textContent).toBe('图片')
})
it('tracks draft text across whitespace and erasure for multiple images', async () => {
  await launch([])
  const composer = document.querySelector('.main-composer')!
  await attach(composer, photo(), photo())
  expect(selectedMode(composer)).toEqual(['分别发送'])
  await typeDraft(composer, '海边')
  expect(selectedMode(composer)).toEqual(['图文卡'])
  await typeDraft(composer, ' \n ')
  expect(selectedMode(composer)).toEqual(['分别发送'])
  await click(button(composer, '保存卡片'))
  await until(() => expect(client.get().items.map(i => i.type)).toEqual(['image', 'image']))
  expect(new Set(client.get().items.map(i => i.meta.blobId)).size).toBe(2)
})
it('combines text and a staged image automatically, including in the stack drawer', async () => {
  await launch([])
  const composer = document.querySelector('.main-composer')!
  await attach(composer, photo())
  await typeDraft(composer, '**海边**')
  expect(selectedMode(composer)).toEqual(['图文卡'])
  await click(button(composer, '保存卡片'))
  await until(() => expect(client.get().items).toHaveLength(1))
  const [note] = client.get().items
  expect(note.type).toBe('text')
  expect(note.content).toMatch(/^\*\*海边\*\*\n\n!\[beach\.png\]\(quire-blob:\/\/local-[\w-]+\)$/)
  expect(card(note.id).querySelector('.type-label')?.textContent).toBe('图文')
  await click(button(await openMenu(card(note.id)), '放入新主题卡'))
  await until(() => expect(client.get().stacks).toHaveLength(1))
  expect(document.querySelector('.block-type')?.textContent).toBe('图文')
  const compact = document.querySelector('.composer.compact')!
  await attach(compact, photo())
  expect(selectedMode(compact)).toEqual(['图片卡'])
  await click(button(compact, '保存卡片'))
  await until(() => expect(client.get().items).toHaveLength(2))
  await typeDraft(compact, '标题')
  await attach(compact, photo())
  expect(selectedMode(compact)).toEqual(['图文卡'])
  await click(button(compact, '保存卡片'))
  await until(() => expect(client.get().items).toHaveLength(3))
  const blocks = [...client.get().items].sort((a, b) => a.orderIndex - b.orderIndex)
  expect(blocks.map(i => i.type)).toEqual(['text', 'image', 'text'])
  expect(blocks.every(i => i.stackId === client.get().stacks[0].id)).toBe(true)
  expect(blocks[2].content).toContain('标题\n\n![beach.png]')
})
it('keeps an explicit choice through edits until the last attachment is removed or sent', async () => {
  await launch([])
  const composer = document.querySelector('.main-composer')!
  await attach(composer, photo())
  await click(button(composer, '图文卡'))
  await typeDraft(composer, '标题')
  await typeDraft(composer, '')
  expect(selectedMode(composer)).toEqual(['图文卡'])
  await click(button(composer, '移除 beach.png'))
  expect(composer.querySelector('img')).toBeNull()
  await attach(composer, photo())
  expect(selectedMode(composer)).toEqual(['图片卡'])
  await click(button(composer, '图片卡'))
  await typeDraft(composer, '正文')
  expect(selectedMode(composer)).toEqual(['分别发送'])
  await click(button(composer, '保存卡片'))
  await until(() => expect(client.get().items.map(i => i.type).sort()).toEqual(['image', 'text']))
  expect(client.get().items.find(i => i.type === 'text')?.content).toBe('正文')
  await attach(composer, file())
  expect(composer.querySelector('.capture-mode')).toBeNull()
  await typeDraft(composer, '新笔记')
  expect(selectedMode(composer)).toEqual(['合为主题卡'])
})

it('keeps a direct drop on a stack as an image block', async () => {
  await launch([], true)
  const dataTransfer = { types: ['Files'], files: [photo()] }
  await act(() => {
    document.querySelector('.stack-paper')!.dispatchEvent(Object.assign(
      new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer }))
  })
  await until(() => expect(client.get().items).toMatchObject([{ type: 'image', stackId: client.get().stacks[0].id }]))
  expect(document.querySelector('.staged-files')).toBeNull()
})

it('shares the original of an image-only note even without Web Share, including in a stack', async () => {
  await launch([])
  const image = photo()
  vi.spyOn(client, 'blobById').mockResolvedValue(image)
  const download = vi.fn(), writeText = vi.fn()
  window.quireNative = { download, writeText }
  const composer = document.querySelector('.main-composer')!
  await attach(composer, image)
  await click(button(composer, '图文卡'))
  await click(button(composer, '保存卡片'))
  await until(() => expect(client.get().items).toHaveLength(1))
  const [note] = client.get().items
  expect(note.type).toBe('text')
  await click(button(card(note.id), '分享'))
  await until(() => expect(download).toHaveBeenCalledWith(image, image.name))
  await click(button(await openMenu(card(note.id)), '放入新主题卡'))
  await until(() => expect(client.get().stacks).toHaveLength(1))
  await click(button(document.querySelector('dialog')!, '关闭'))
  await click(button(document.querySelector('.stack-card')!, '分享'))
  await until(() => expect(download).toHaveBeenCalledTimes(2))
  expect(writeText).not.toHaveBeenCalled()
})

it.each(['Android', 'iPhone'])('shares inline images through the %s bridge without relying on canShare', async userAgent => {
  const ids = await launch(['![](quire-blob://photo)', '**海边**\n\n![beach.png](quire-blob://photo)'])
  vi.spyOn(client, 'blobById').mockResolvedValue(photo())
  const ipc = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', Object.create(navigator, { userAgent: { value: userAgent } }))
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke: ipc })
  for (const id of ids) await click(button(card(id), '分享'))
  await until(() => expect(ipc).toHaveBeenCalledTimes(2))
  expect(ipc.mock.calls.map(([command]) => command)).toEqual(['share_temp_file', 'share_temp_file'])
  expect(ipc.mock.calls[1][1]).toEqual({ base64: btoa('photo'), text: '海边' })
})

it('reports a missing original instead of silently sharing its filename or an empty note', async () => {
  const [id] = await launch(['![](quire-blob://missing)'])
  const writeText = vi.fn()
  window.quireNative = { writeText }
  await click(button(card(id), '分享'))
  await until(() => expect(document.querySelector('.toast')?.textContent).toContain('本机找不到此附件'))
  expect(writeText).not.toHaveBeenCalled()
})

it('converts an existing image in place and reuses its uploaded original', async () => {
  await launch(['before'])
  const stack = newStack('相册')
  const stored = { ...client.get().items[0], type: 'image' as const, title: '海边.png', stackId: stack.id,
    meta: { blobId: 'remote-photo', filename: '海边.png' } }
  await act(() => client.change([putStack(stack), putItem(stored)], [['remote-photo', photo()]]))
  await click(document.querySelector<HTMLButtonElement>('.stack-open')!)
  await click(button(await openMenu(card(stored.id)), '添加文字'))
  await until(() => expect(client.get().items[0]).toMatchObject({ type: 'text', id: stored.id, stackId: stack.id,
    sortAt: stored.sortAt, content: '![海边.png](quire-blob://remote-photo)\n\n' }))
  expect(client.get().items).toHaveLength(1)
  expect(card(stored.id).querySelector('.type-label')?.textContent).toBe('图文')
  expect(document.querySelector('.block-type')?.textContent).toBe('图文')
  await until(() => expect(card(stored.id).querySelector('.inline-preview img')?.getAttribute('src')).toBe('blob:photo'))
})
