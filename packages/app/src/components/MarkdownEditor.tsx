import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import Placeholder from '@tiptap/extension-placeholder'
import { Markdown } from '@tiptap/markdown'
import { Code2 } from 'lucide-react'
import type { QuireItem } from '@quire/shared'

export const extensions = [
  StarterKit.configure({ link: false, trailingNode: false }),
  Link.configure({ openOnClick: false, autolink: false }),
  Placeholder.configure({ placeholder: '写点什么…' }),
  Markdown,
]

interface Props {
  item: QuireItem
  confirmed?: QuireItem
  fromPeer?: boolean
  save: (item: QuireItem, text: string, copy?: boolean) => Promise<void>
  report: (message: string) => void
}
export function MarkdownEditor({ item, confirmed, fromPeer, save, report }: Props) {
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
  const editor = useEditor({
    extensions,
    content: item.content,
    contentType: 'markdown',
    editorProps: {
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
      const own = draft.sent.delete(confirmed.content) && !fromPeer
      if (own && draft.text === confirmed.content) draft.sent.clear()
      if (
        (draft.active || draft.dirty || draft.conflict) &&
        before?.content !== confirmed.content &&
        !own &&
        draft.text !== confirmed.content
      ) {
        clearTimeout(timer.current)
        draft.conflict = confirmed
        setRemote(confirmed)
        return
      }
      if (own || confirmed.content === draft.base.content) draft.base = confirmed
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
        <EditorContent editor={editor} />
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
