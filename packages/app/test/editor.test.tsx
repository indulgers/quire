// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import { MarkdownEditor, extensions } from '../src/components/MarkdownEditor'
import { newItem } from '../src/store/model'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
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
    const show = async (i: typeof local) =>
      act(() => root!.render(<MarkdownEditor item={i} confirmed={i} save={save} report={() => {}} />))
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
