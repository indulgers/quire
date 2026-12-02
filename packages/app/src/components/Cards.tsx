import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpRight,
  Braces,
  Check,
  ChevronRight,
  Clipboard,
  Copy,
  Ellipsis,
  ExternalLink,
  File,
  FileImage,
  FileText,
  FileType2,
  FolderInput,
  Globe2,
  Image,
  Layers,
  Link2,
  Maximize2,
  Monitor,
  PencilLine,
  Pin,
  PinOff,
  Play,
  Replace,
  Smartphone,
  Square,
  Trash2,
  Type,
} from 'lucide-react'
import {
  composeStackText,
  httpUrl,
  markdownToPlainText,
  markdownToRichHtml,
  type QuireItem,
  type QuireStack,
} from '@quire/shared'
import { copyImage, copyRich, copyText, download, openLink, pickFile } from '../platform/bridge'
import type { SyncClient, View } from '../sync/syncClient'
import { putItem, putStack } from '../store/model'
import { MarkdownEditor } from './MarkdownEditor'
import { Modal } from './Modal'
import { Composer } from './Composer'

export const types = {
  text: { label: '文本', icon: Type },
  link: { label: '链接', icon: Link2 },
  image: { label: '图片', icon: Image },
  h5: { label: 'H5', icon: Braces },
  file: { label: '文件', icon: File },
}
type Act = (fn: () => Promise<unknown> | void, message?: string) => void
export interface Actions {
  client: SyncClient
  view: View
  report: (s: string) => void
  act: Act
  preview: (i: QuireItem) => void
}
function ActionsRow({ children }: { children: ReactNode }) {
  return <div className="actions">{children}</div>
}
function CopyFormats({ value, act }: { value: QuireItem | QuireItem[]; act: Act }) {
  const format = (f: 'plain' | 'markdown' | 'rich') =>
    Array.isArray(value)
      ? composeStackText(value, f)
      : f === 'markdown'
        ? value.content
        : f === 'rich'
          ? markdownToRichHtml(value.content)
          : markdownToPlainText(value.content)
  return (
    <>
      <button onClick={() => act(() => copyText(format('plain')), '已复制纯文本')}>
        <Clipboard />
        纯文本
      </button>
      <button onClick={() => act(() => copyText(format('markdown')), '已复制 Markdown')}>
        <FileType2 />
        Markdown
      </button>
      <RichButton rich={() => format('rich')} plain={() => format('plain')} act={act} />
    </>
  )
}
function RichButton({ rich, plain, act }: { rich: () => string; plain: () => string; act: Act }) {
  return (
    <button
      onClick={() =>
        act(async () => {
          if (!(await copyRich(rich(), plain()))) throw new Error('已复制纯文本 · 浏览器未开放富文本剪贴板')
        }, '已复制富文本')
      }
    >
      <Copy />
      富文本
    </button>
  )
}
function Menu({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null)
  return (
    <details
      className="menu"
      ref={ref}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false
      }}
    >
      <summary aria-label="更多操作">
        <Ellipsis size={18} />
      </summary>
      <div
        className="menu-options"
        onClick={() => {
          if (ref.current) ref.current.open = false
        }}
      >
        {children}
      </div>
    </details>
  )
}
function useBlob(item: QuireItem, client: SyncClient, enabled: boolean) {
  const [state, setState] = useState({ url: '', text: '', error: '' })
  useEffect(() => {
    if (!enabled) return
    let valid = true,
      url = ''
    setState({ url: '', text: '', error: '' })
    void client
      .blob(item)
      .then(async (b) => {
        const text =
          b.type.startsWith('text/') || /\.(txt|md|csv|log|json|ya?ml|xml)$/i.test(item.title)
            ? await b.slice(0, 1024 * 1024).text()
            : ''
        if (valid) {
          const pdf =
            item.type === 'file' && (item.meta.mimeType === 'application/pdf' || /\.pdf$/i.test(item.title))
          url = URL.createObjectURL(pdf ? b.slice(0, b.size, 'application/pdf') : b)
          setState({ url, text, error: '' })
        }
      })
      .catch((e) => {
        if (valid) setState({ url: '', text: '', error: e.message })
      })
    return () => {
      valid = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [client, item.meta.blobId, enabled])
  return state
}
const time = (ts: number) =>
  new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
export function ItemCard({
  item,
  actions: a,
  chosen,
  selecting,
  toggle,
  drag,
  drop,
}: {
  item: QuireItem
  actions: Actions
  chosen?: boolean
  selecting?: boolean
  toggle?: () => void
  drag?: (e: React.DragEvent, id: string) => void
  drop?: (e: React.DragEvent) => void
}) {
  const { client, view, act, report, preview } = a
  const { icon: Icon, label } = types[item.type]
  const src = useBlob(item, client, item.type === 'image')
  const replace = useRef<HTMLInputElement>(null)
  const remove = () => client.change([{ op: 'delete_item', entity: { id: item.id }, baseVersion: item.version }])
  const exportFile = () =>
    act(async () => download(await client.blob(item), item.meta.filename ?? item.title), '已导出原件')
  const exportHtml = () =>
    act(
      () => download(new Blob([item.content], { type: 'text/html' }), item.meta.filename ?? item.title + '.html'),
      '已导出 HTML',
    )
  return (
    <article
      className={'card item-card ' + (chosen ? 'chosen ' : '') + (selecting ? 'selecting' : '')}
      data-item-id={item.id}
      draggable={!!drag}
      onDragStart={(e) => drag?.(e, item.id)}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-quire-item')) e.preventDefault()
      }}
      onDrop={drop}
    >
      <header className="card-meta">
        <span className={'type-label t-' + item.type}>
          <Icon size={13} />
          {label}
        </span>
        <time dateTime={new Date(item.createdAt).toISOString()}>{time(item.createdAt)}</time>
        {view.held.has(item.id) && <span className="conflict-badge">超过同步上限 · 仅本机</span>}
        {item.meta.conflictOf && (
          <button className="conflict-badge" title="删除冲突副本" onClick={() => act(remove)}>
            冲突副本 ×
          </button>
        )}
        <span className="grow" />
        {toggle && (
          <button className="pick" aria-label="选择卡片" aria-pressed={!!chosen} onClick={toggle}>
            {chosen ? <Check /> : <Square />}
          </button>
        )}
        <Menu>
          {item.stackId && (
            <button onClick={() => act(() => client.change([putItem({ ...item, stackId: null })]))}>
              <FolderInput />
              移出主题卡
            </button>
          )}
          <button className="danger" onClick={() => act(remove, '已删除卡片')}>
            <Trash2 />
            删除
          </button>
        </Menu>
      </header>
      {item.type === 'text' ? (
        <MarkdownEditor
          item={item}
          confirmed={view.confirmed.get(item.id)}
          fromPeer={client.isPeerRevision(view.confirmed.get(item.id))}
          save={(i, v, c) => client.edit(i, v, c)}
          report={report}
        />
      ) : item.type === 'h5' ? (
        <>
          <button className="h5-thumb" aria-label={'预览 ' + item.title} onClick={() => preview(item)}>
            <iframe
              title={item.title + ' 缩略图'}
              tabIndex={-1}
              sandbox=""
              loading="lazy"
              referrerPolicy="no-referrer"
              srcDoc={item.content}
            />
            <span className="play">
              <Play size={13} fill="currentColor" />
            </span>
          </button>
          <h3 className="asset-title">{item.title}</h3>
        </>
      ) : item.type === 'image' ? (
        <button className="photo" onClick={() => preview(item)}>
          {src.url ? <img src={src.url} alt={item.title} /> : src.error || '正在读取图片…'}
        </button>
      ) : item.type === 'link' ? (
        <button className="link-block" onClick={() => act(() => openLink(item.meta.url || item.content))}>
          <span className="file-symbol">
            <Globe2 />
          </span>
          <span>
            <b>{item.title}</b>
            <small>{item.meta.siteName || httpUrl(item.content)?.hostname || item.content}</small>
          </span>
          <ArrowUpRight />
        </button>
      ) : (
        <button className="link-block" onClick={() => preview(item)}>
          <span className="file-symbol">
            <FileText />
          </span>
          <span>
            <b>{item.title}</b>
            <small>
              {item.meta.mimeType || '文件'} · {Math.ceil((item.meta.sizeBytes ?? 0) / 1024)} KB
            </small>
          </span>
        </button>
      )}
      <ActionsRow>
        {item.type === 'text' ? (
          <CopyFormats value={item} act={act} />
        ) : item.type === 'h5' ? (
          <>
            <button onClick={() => preview(item)}>
              <Play />
              预览
            </button>
            <button onClick={exportHtml}>
              <ArrowDownToLine />
              导出 HTML
            </button>
            <button onClick={() => act(() => copyText(item.content), '已复制源码')}>
              <Braces />
              复制源码
            </button>
          </>
        ) : item.type === 'link' ? (
          <>
            <button onClick={() => act(() => openLink(item.meta.url || item.content))}>
              <ExternalLink />
              打开
            </button>
            <button onClick={() => act(() => copyText(item.meta.url || item.content), '已复制链接')}>
              <Link2 />
              复制链接
            </button>
            <button
              onClick={() =>
                act(
                  () =>
                    copyText(
                      '[' +
                        item.title.replace(/[\\\[\]]/g, '\\$&') +
                        '](<' +
                        (item.meta.url || item.content).replaceAll('>', '%3E') +
                        '>)',
                    ),
                  '已复制 Markdown',
                )
              }
            >
              <FileType2 />
              Markdown
            </button>
          </>
        ) : (
          <>
            {item.type === 'image' ? (
              <button onClick={() => act(() => copyImage(client.blob(item), item.meta.mimeType), '已复制原图')}>
                <FileImage />
                复制原图
              </button>
            ) : (
              <button onClick={() => preview(item)}>
                <Maximize2 />
                预览
              </button>
            )}
            <button onClick={exportFile}>
              <ArrowDownToLine />
              {item.type === 'image' ? '导出' : '导出原件'}
            </button>
            <button onClick={() => act(() => pickFile(replace.current))}>
              <Replace />
              替换
            </button>
            <input
              hidden
              type="file"
              accept={item.type === 'image' ? 'image/*' : undefined}
              ref={replace}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) act(() => client.capture(f, null, item), '已替换原件')
                e.target.value = ''
              }}
            />
          </>
        )}
      </ActionsRow>
    </article>
  )
}
export function StackCard({
  stack,
  items,
  actions: a,
  open,
  drop,
}: {
  stack: QuireStack
  items: QuireItem[]
  actions: Actions
  open: () => void
  drop: (e: React.DragEvent) => void
}) {
  return (
    <article
      className="stack-paper"
      data-stack-id={stack.id}
      onDrop={drop}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-quire-item')) e.preventDefault()
      }}
    >
      <div className="card stack-card">
        <div className="stack-line">
          <button className="stack-open" onClick={open}>
            <span className="stack-symbol">
              <Layers size={24} strokeWidth={1.4} />
            </span>
            <span>
              <b>{stack.title}</b>
              <small>
                <span className="block-count">{items.length} 个内容块</span>
                {[...new Set(items.map((i) => types[i.type].label))].map((label) => (
                  <span className="block-type" key={label}>
                    {label}
                  </span>
                ))}
              </small>
            </span>
            <ChevronRight size={16} />
          </button>
          <Menu>
            <button
              onClick={() =>
                a.act(() =>
                  a.client.change([putStack({ ...stack, pinnedAt: stack.pinnedAt !== null ? null : Date.now() })]),
                )
              }
            >
              {stack.pinnedAt !== null ? <PinOff /> : <Pin />}
              {stack.pinnedAt !== null ? '取消置顶' : '置顶'}
            </button>
            <button onClick={open}>
              <PencilLine />
              编辑主题卡
            </button>
            <button
              className="danger"
              onClick={() =>
                a.act(
                  () =>
                    a.client.change([
                      { op: 'delete_stack', entity: { id: stack.id }, baseVersion: stack.version },
                    ]),
                  '内容块已移回时间流',
                )
              }
            >
              <Trash2 />
              解散主题卡
            </button>
          </Menu>
        </div>
        <ActionsRow>
          <CopyFormats value={items} act={a.act} />
        </ActionsRow>
      </div>
    </article>
  )
}
export function StackDrawer({
  stack,
  items,
  actions: a,
  close,
}: {
  stack: QuireStack
  items: QuireItem[]
  actions: Actions
  close: () => void
}) {
  const [name, setName] = useState(stack.title)
  useEffect(() => setName(stack.title), [stack.title])
  function move(index: number, step: number) {
    const reordered = items.slice()
    const [it] = reordered.splice(index, 1)
    reordered.splice(index + step, 0, it)
    a.act(() =>
      a.client.change(
        reordered.flatMap((item, i) => (item.orderIndex === i ? [] : [putItem({ ...item, orderIndex: i })])),
      ),
    )
  }
  return (
    <Modal title="主题卡" close={close}>
      <div className="drawer">
        <input
          aria-label="主题卡标题"
          className="stack-title"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
          }}
          onBlur={() => {
            const title = name.trim() || stack.title
            setName(title)
            if (title !== stack.title) a.act(() => a.client.change([putStack({ ...stack, title })]))
          }}
        />
        {items.map((item, i) => (
          <div className="block" key={item.id}>
            <div className="block-order">
              <small>内容块 {i + 1}</small>
              <button aria-label="上移" disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp size={13} />
              </button>
              <button aria-label="下移" disabled={i === items.length - 1} onClick={() => move(i, 1)}>
                <ArrowDown size={13} />
              </button>
            </div>
            <ItemCard item={item} actions={a} />
          </div>
        ))}
        <Composer compact capture={(v) => a.client.capture(v, stack.id)} report={a.report} />
      </div>
    </Modal>
  )
}
export function Preview({
  item,
  client,
  act,
  close,
}: {
  item: QuireItem
  client: SyncClient
  act: Act
  close: () => void
}) {
  const [mobile, setMobile] = useState(false)
  const src = useBlob(item, client, item.type !== 'h5')
  const pdf = item.meta.mimeType === 'application/pdf' || /\.pdf$/i.test(item.title)
  const isText = item.meta.mimeType?.startsWith('text/') || /\.(txt|md|csv|log|json|ya?ml|xml)$/i.test(item.title)
  return (
    <Modal wide title={item.title} close={close}>
      <div className="preview-tools">
        {item.type === 'h5' && (
          <>
            <button aria-pressed={!mobile} onClick={() => setMobile(false)}>
              <Monitor />
              桌面
            </button>
            <button aria-pressed={mobile} onClick={() => setMobile(true)}>
              <Smartphone />
              手机
            </button>
          </>
        )}
        <button
          onClick={() =>
            act(
              async () =>
                download(
                  item.type === 'h5' ? new Blob([item.content], { type: 'text/html' }) : await client.blob(item),
                  item.meta.filename || item.title + (item.type === 'h5' ? '.html' : ''),
                ),
              '已导出',
            )
          }
        >
          <ArrowDownToLine />
          导出
        </button>
      </div>
      <div className={'preview-content' + (mobile ? ' mobile' : '')}>
        {item.type === 'h5' ? (
          <iframe
            title="交互预览"
            sandbox="allow-scripts allow-forms allow-modals"
            referrerPolicy="no-referrer"
            srcDoc={item.content}
          />
        ) : src.error ? (
          <p>{src.error}</p>
        ) : !src.url ? (
          <p>正在读取原件…</p>
        ) : item.type === 'image' ? (
          <img src={src.url} alt={item.title} />
        ) : pdf ? (
          <iframe title="PDF 预览" src={src.url} />
        ) : isText ? (
          <pre>
            {src.text}
            {(item.meta.sizeBytes ?? 0) > 1024 * 1024 && <small>预览前 1 MiB，导出可查看全文。</small>}
          </pre>
        ) : (
          <p>此文件格式可导出后打开。</p>
        )}
      </div>
    </Modal>
  )
}
