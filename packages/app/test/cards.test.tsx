// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from '../src/App'
import { Notebook } from '../src/store/db'
import { newStack, putStack, uid } from '../src/store/model'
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
