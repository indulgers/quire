import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Paragraph from '@tiptap/extension-paragraph'
import Link from '@tiptap/extension-link'
import Placeholder from '@tiptap/extension-placeholder'
import { Markdown } from '@tiptap/markdown'
import { Code2 } from 'lucide-react'
import { blobScheme, replaceQuireBlobIds, type QuireItem } from '@quire/shared'
import type { Editor, EditorEvents } from '@tiptap/core'
import { pickFile, transferFiles } from '../platform/bridge'
import { ImageContext, QuireImage } from './QuireImage'
import type { SyncClient } from '../sync/syncClient'

export const extensions = [
  StarterKit.configure({ link: false, paragraph: false, trailingNode: false }),
  Paragraph.extend({
    parseMarkdown(token, helpers) {
      // StarterKit unwraps lone images as block nodes. Our images are inline.
      if (token.tokens?.length === 1 && token.tokens[0].type === 'image')
        return helpers.createNode('paragraph', undefined, helpers.parseInline(token.tokens))
      return this.parent!(token, helpers)
    },
  }),
  Link.configure({ openOnClick: false, autolink: false }),
  Placeholder.configure({ placeholder: '写点什么…' }),
  QuireImage,
  Markdown,
]

interface Props {
  item: QuireItem
  client: SyncClient
  focusAtEnd?: boolean
  preview: (id: string, alt: string) => void
  confirmed?: QuireItem
  fromPeer?: boolean
  save: (item: QuireItem, text: string, copy?: boolean) => Promise<void>
  report: (message: string) => void
}
export function MarkdownEditor({ item, client, focusAtEnd, preview, confirmed, fromPeer, save, report }: Props) {
  const currentEditor = useRef<Editor | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [source, setSource] = useState(false)
  const [raw, setRaw] = useState(item.content)
  const [remote, setRemote] = useState<QuireItem>()
  const draft = useRef({
    text: item.content,
    base: item,
    seen: confirmed,
    active: false,
    dirty: false,
    conflict: undefined as QuireItem | undefined,
    sent: new Set<string>(),
  }).current
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const handlers = useRef({ save, report })
  handlers.current = { save, report }
  async function persist(copy = false) {
    clearTimeout(timer.current)
    if ((!draft.dirty && !copy) || (draft.conflict && !copy)) return true
    draft.dirty = false
    draft.sent.add(draft.text)
    try {
      await handlers.current.save(draft.base, draft.text, copy)
      return true
    } catch (e) {
      draft.dirty = true
      handlers.current.report(e instanceof Error ? e.message : '保存失败')
      return false
    }
  }
  function changed(text: string) {
    draft.text = text
    draft.dirty = true
    clearTimeout(timer.current)
    timer.current = setTimeout(() => persist(), 450)
  }
  async function insertImages(editor: Editor, files: File[], from: number, to: number) {
    // Keep the insertion point attached to the document while IndexedDB writes the originals.
    const move = ({ transaction }: EditorEvents['transaction']) => {
      from = transaction.mapping.map(from)
      to = transaction.mapping.map(to)
    }
    editor.on('transaction', move)
    try {
      const nodes = await Promise.all(files.map(async file => ({
        type: 'image', attrs: { src: blobScheme + await client.stageLocalBlob(file), alt: file.name || '图片' },
      })))
      if (!editor.isDestroyed) editor.chain().focus().insertContentAt({ from, to }, nodes).run()
    } catch (error) {
      handlers.current.report(String(error))
    } finally {
      editor.off('transaction', move)
    }
  }
  const editor: Editor | null = useEditor({
    extensions,
    content: item.content,
    autofocus: focusAtEnd ? 'end' : false,
    contentType: 'markdown',
    editorProps: {
      handlePaste: (view, event) => {
        const files = transferFiles(event.clipboardData).filter(f => f.type.startsWith('image/'))
        const editor = currentEditor.current
        if (!files.length || !editor) return false
        event.preventDefault()
        event.stopPropagation()
        const { from, to } = view.state.selection
        void insertImages(editor, files, from, to)
        return true
      },
      handleDrop: (view, event) => {
        const files = transferFiles(event.dataTransfer).filter(f => f.type.startsWith('image/'))
        const editor = currentEditor.current
        if (!files.length || !editor) return false
        event.preventDefault()
        event.stopPropagation()
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? view.state.selection.from
        void insertImages(editor, files, pos, pos)
        return true
      },
      attributes: { role: 'textbox', 'aria-label': '编辑手记', 'aria-multiline': 'true', spellcheck: 'false' },
    },
    onUpdate: ({ editor }) => changed(editor.getMarkdown()),
    onFocus: () => {
      draft.active = true
    },
    onBlur: () => {
      draft.active = false
      persist()
    },
  })
  currentEditor.current = editor
  function load(next: QuireItem) {
    clearTimeout(timer.current)
    draft.base = next
    draft.text = next.content
    draft.dirty = false
    draft.conflict = undefined
    draft.sent.clear()
    setRaw(next.content)
    setRemote(undefined)
    editor?.commands.setContent(next.content, { contentType: 'markdown', emitUpdate: false })
  }
  useLayoutEffect(() => {
    if (confirmed && confirmed.version !== draft.seen?.version) {
      const before = draft.seen
      draft.seen = confirmed
      const uploads = client.get().uploads
      const sameBase = replaceQuireBlobIds(draft.base.content, uploads) === confirmed.content
      const sent = [...draft.sent].find(text => replaceQuireBlobIds(text, uploads) === confirmed.content)
      const own = sent !== undefined && draft.sent.delete(sent) && !fromPeer
      if (own && replaceQuireBlobIds(draft.text, uploads) === confirmed.content) draft.sent.clear()
      if (
        (draft.active || draft.dirty || draft.conflict) &&
        replaceQuireBlobIds(before?.content ?? draft.base.content, uploads) !== confirmed.content &&
        !sameBase && !own &&
        replaceQuireBlobIds(draft.text, uploads) !== confirmed.content
      ) {
        clearTimeout(timer.current)
        draft.conflict = confirmed
        setRemote(confirmed)
        return
      }
      if (own || sameBase) draft.base = confirmed
    }
    if (!draft.active && !draft.dirty && !draft.conflict && draft.text !== item.content) load(item)
    else if (item.content === draft.text) draft.base = item
  }, [item, confirmed, editor, fromPeer])
  useEffect(() => {
    const flush = () => {
      if (draft.dirty) void persist(Boolean(draft.conflict))
    }
    const hidden = () => {
      if (document.visibilityState === 'hidden' && !draft.conflict) void persist()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      clearTimeout(timer.current)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', hidden)
      flush()
    }
  }, [])
  return (
    <div className="note-editor">
      <button
        className="source quiet"
        aria-label={source ? '返回排版' : '编辑 Markdown 源码'}
        onClick={() => {
          setRaw(draft.text)
          editor?.commands.setContent(draft.text, { contentType: 'markdown', emitUpdate: false })
          setSource(!source)
        }}
      >
        <Code2 size={13} />
        {source ? '排版' : '源码'}
      </button>
      {source ? (
        <textarea
          className="source-area"
          aria-label="Markdown 源码"
          value={raw}
          onFocus={() => {
            draft.active = true
          }}
          onBlur={() => {
            draft.active = false
            persist()
          }}
          onChange={(e) => {
            setRaw(e.target.value)
            changed(e.target.value)
          }}
        />
      ) : (
        <ImageContext.Provider value={{ client, preview, report }}>
          <EditorContent editor={editor} />
          {editor && <div className="format-tools" role="toolbar" aria-label="文字排版"
            onMouseDown={event => event.preventDefault()}>
            <button aria-label="标题" onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>H2</button>
            <button aria-label="加粗" onClick={() => editor.chain().focus().toggleBold().run()}><b>B</b></button>
            <button aria-label="斜体" onClick={() => editor.chain().focus().toggleItalic().run()}><i>I</i></button>
            <button onClick={() => editor.chain().focus().toggleBulletList().run()}>列表</button>
            <button onClick={() => editor.chain().focus().toggleCode().run()}>代码</button>
            <button onClick={() => void pickFile(picker.current).catch(e => report(String(e)))}>插图</button>
            <input hidden ref={picker} aria-label="插入图片" type="file" accept="image/*" multiple
              onChange={event => {
                const files = Array.from(event.target.files ?? []).filter(f => f.type.startsWith('image/'))
                const { from, to } = editor.state.selection
                if (files.length) void insertImages(editor, files, from, to)
                event.target.value = ''
              }} />
          </div>}
        </ImageContext.Provider>
      )}
      {remote && (
        <div className="conflict" role="status">
          另一端已更新 <button onClick={() => load(remote)}>加载最新</button>
          <button
            onClick={async () => {
              if (await persist(true)) load(remote)
            }}
          >
            保留我的版本
          </button>
        </div>
      )}
    </div>
  )
}
