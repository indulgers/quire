// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import { MarkdownEditor, extensions } from '../src/components/MarkdownEditor'
import 'fake-indexeddb/auto'
import { SyncClient } from '../src/sync/syncClient'
import { blobImageMarkdown } from '@quire/shared'
import { newItem } from '../src/store/model'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
// jsdom has no layout engine; ProseMirror scrolls the selection after toolbar actions.
Object.assign(Range.prototype, {
  getClientRects: () => [],
  getBoundingClientRect: () => new DOMRect(),
})
let root: Root | undefined
afterEach(async () => {
  if (root) await act(() => root!.unmount())
  root = undefined
  document.body.replaceChildren()
})

it('round-trips headings, emphasis, lists, links, quotes and code through the real editor', () => {
  const input = [
    '## Field note',
    '',
    '**bold** and *italic* with `a_b` and [Quire](https://example.org).',
    '',
    '> quoted line',
    '',
    '- one',
    '- two',
    '',
    '1. first',
    '2. second',
    '',
    '```js',
    'const hash = "# *";',
    '```',
  ].join('\n')
  const editor = new Editor({ extensions, content: input, contentType: 'markdown' })
  try {
    const doc = editor.getJSON()
    const html = editor.getHTML()
    for (const marker of [
      '<h2>',
      '<strong>',
      '<em>',
      '<code>',
      '<ul>',
      '<ol>',
      '<blockquote>',
      'href="https://example.org"',
      'language-js',
    ])
      expect(html).toContain(marker)
    const markdown = editor.getMarkdown()
    expect(markdown).toContain('const hash = "# *";')
    editor.commands.setContent(markdown, { contentType: 'markdown' })
    expect(editor.getJSON()).toEqual(doc)
  } finally {
    editor.destroy()
  }
})

it.each(['加载最新', '保留我的版本'])(
  'preserves the focused draft and cursor until the user selects %s',
  async (action) => {
    const parent = document.createElement('div')
    document.body.append(parent)
    root = createRoot(parent)
    const local = { ...newItem('old content'), version: 1 }
    const save = vi.fn(async () => {})
    const client = new SyncClient()
    const show = async (i: typeof local) =>
      act(() => root!.render(<MarkdownEditor client={client} preview={() => {}} item={i} confirmed={i} save={save} report={() => {}} />))
    await show(local)
    const editor = parent.querySelector<HTMLElement>('[contenteditable=true]')!
    await act(() => editor.focus())
    const selection = window.getSelection()!
    selection.collapse(editor.querySelector('p')!.firstChild, 3)
    await show({ ...local, content: 'other device content', version: 2 })
    expect(editor.textContent).toBe('old content')
    expect(selection.anchorOffset).toBe(3)
    expect(parent.textContent).toContain('另一端已更新')
    await act(() => [...parent.querySelectorAll('button')].find((b) => b.textContent === action)!.click())
    expect(editor.textContent).toBe('other device content')
    if (action === '保留我的版本') expect(save).toHaveBeenCalledWith(local, 'old content', true)
    else expect(save).not.toHaveBeenCalled()
  },
)

it('round-trips images between formatted paragraphs and within lines', () => {
  const image = blobImageMarkdown('local-a', 'A [一]_two.png')
  const md = '## 标题\n\n**之前** ' + image + ' *之后*\n\n![](quire-blob://b)'
  const editor = new Editor({ extensions, content: md, contentType: 'markdown' })
  try {
    expect(editor.getHTML()).toContain('alt="A [一]_two.png"')
    expect(editor.getMarkdown()).toBe(md)
    editor.commands.setContent(editor.getMarkdown(), { contentType: 'markdown' })
    expect(editor.getMarkdown()).toBe(md)
  } finally {
    editor.destroy()
  }
})

it('inserts pasted and picked images at the cursor and retains focus when formatting', async () => {
  const save = vi.fn(async (_item: ReturnType<typeof newItem>, _text: string) => {})
  const client = new SyncClient()
  const parent = document.body.appendChild(document.createElement('div'))
  root = createRoot(parent)
  const urls = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview')
  try {
    await act(() => root!.render(<MarkdownEditor client={client} item={newItem('左右')} preview={() => {}} save={save} report={() => {}} />))
    const input = parent.querySelector<HTMLElement>('[contenteditable]')!
    const toolbar = parent.querySelector('[role=toolbar]')!
    await act(() => input.focus())
    const node = input.querySelector('p')!.firstChild!
    const selection = document.getSelection()!
    selection.collapse(node, 1)
    input.ownerDocument.dispatchEvent(new Event('selectionchange'))
    const f = new File(['pixels'], '图.png', { type: 'image/png' })
    const escaped = vi.fn()
    window.addEventListener('paste', escaped)
    try {
      await act(() => {
        const paste = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
          clipboardData: { files: [f], getData: () => '' },
        })
        input.dispatchEvent(paste)
        expect(paste.defaultPrevented).toBe(true)
      })
      await act(() => vi.waitFor(() => expect(input.querySelectorAll('.inline-preview')).toHaveLength(1)))
      expect(escaped).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('paste', escaped)
    }
    const run = async (label: string) => {
      const button = [...toolbar.querySelectorAll('button')].find(b => (b.ariaLabel || b.textContent) === label)!
      await act(() => {
        const mouse = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
        button.dispatchEvent(mouse)
        expect(mouse.defaultPrevented).toBe(true)
        button.click()
      })
      expect(document.activeElement).toBe(input)
    }
    await run('标题')
    expect(input.querySelector('h2')).toBeTruthy()
    await run('列表')
    expect(input.querySelector('li')).toBeTruthy()
    const first = input.querySelector('li p')!.firstChild!
    selection.setBaseAndExtent(first, 0, first, 1)
    document.dispatchEvent(new Event('selectionchange'))
    await run('加粗')
    expect(input.querySelector('strong')?.textContent).toBe('左')
    const picker = toolbar.querySelector('input')!
    const choose = vi.spyOn(picker, 'click')
    await run('插图')
    expect(choose).toHaveBeenCalledOnce()
    selection.collapse(input.querySelector('li p')!.lastChild, 1)
    document.dispatchEvent(new Event('selectionchange'))
    Object.defineProperty(picker, 'files', { value: [new File(['b'], '二.png', { type: 'image/png' })] })
    await act(() => picker.dispatchEvent(new Event('change', { bubbles: true })))
    await act(() => vi.waitFor(() => expect(input.querySelectorAll('.inline-preview')).toHaveLength(2)))
    await act(() => input.blur())
    expect(save.mock.lastCall?.[1]).toMatch(/左\*\*!\[图.png\]\(quire-blob:\/\/local-[\w-]+\)右!\[二.png\]/)
  } finally {
    urls.mockRestore()
  }
})

it('keeps typing through the acknowledgement that converts an existing photo to a note', async () => {
  const parent = document.body.appendChild(document.createElement('div'))
  root = createRoot(parent)
  const client = new SyncClient()
  const photo = { ...newItem(''), version: 1, type: 'image' as const, meta: { blobId: 'remote' } }
  const note = { ...photo, type: 'text' as const, content: '![图](quire-blob://remote)\n\n', meta: {} }
  const save = vi.fn(async () => {})
  const show = (confirmed: ReturnType<typeof newItem>) => act(() => root!.render(
    <MarkdownEditor client={client} preview={() => {}} item={note} confirmed={confirmed} save={save} report={() => {}} />,
  ))
  await show(photo)
  await act(() => parent.querySelector<HTMLButtonElement>('.source')!.click())
  const source = parent.querySelector('textarea')!
  const content = note.content + '刚写的说明'
  await act(() => {
    source.focus()
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(source, content)
    source.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const confirmed = { ...note, version: 2 }
  await show(confirmed)
  expect(parent.textContent).not.toContain('另一端已更新')
  await act(() => source.blur())
  expect(save).toHaveBeenCalledWith(confirmed, content, false)
})
