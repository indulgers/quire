import { lazy, Suspense, useEffect, useRef, useState, type Ref, type ReactNode } from 'react'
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
  PencilLine,
  Pin,
  PinOff,
  Play,
  Replace,
  Square,
  Trash2,
  Type,
} from 'lucide-react'
import {
  blobImageMarkdown,
  blobScheme,
  extractQuireBlobIds,
  composeStackText,
  httpUrl,
  markdownToPlainText,
  markdownToRichHtml,
  type QuireItem,
  type QuireStack,
} from '@quire/shared'
import { imageDataUrl, copyImage, copyRich, copyText, download, mobileNative, openLink, pickFile } from '../platform/bridge'
import type { SyncClient, View } from '../sync/syncClient'
import { putItem, putStack } from '../store/model'
import { useBlobImage } from './QuireImage'
import { MarkdownEditor } from './MarkdownEditor'
import { Menu } from './Menu'
import { Modal } from './Modal'
import { Composer, type ComposerHandle } from './Composer'
import { original, filename } from './cardFile'
import { ShareButton } from './ShareButton'

const FilePreview = lazy(() => import('./FilePreview'))

export const types = {
  text: { label: '文本', icon: Type },
  link: { label: '链接', icon: Link2 },
  image: { label: '图片', icon: Image },
  h5: { label: 'H5', icon: Braces },
  file: { label: '文件', icon: File },
}
function cardType(item: QuireItem) {
  return item.type === 'text' && extractQuireBlobIds(item.content).length
    ? { label: '图文', icon: FileImage }
    : types[item.type]
}
type Act = (fn: () => Promise<unknown> | void, message?: string) => void
export interface Actions {
  client: SyncClient
  view: View
  report: (s: string) => void
  act: Act
  preview: (i: QuireItem) => void
  group: (ids: string[], stackId?: string) => void
}
function ActionsRow({ children }: { children: ReactNode }) {
  return <div className="actions">{children}</div>
}
function CopyFormats({ value, act, client }: { value: QuireItem | QuireItem[]; act: Act; client: SyncClient }) {
  const format = (f: 'plain' | 'markdown' | 'rich', images?: Map<string, string>) => {
    const options = { resolveImage: (src: string) => images?.get(src) }
    if (Array.isArray(value)) return composeStackText(value, f, options)
    if (f === 'rich') return markdownToRichHtml(value.content, options)
    return f === 'markdown' ? value.content : markdownToPlainText(value.content)
  }
  async function rich() {
    const items = Array.isArray(value) ? value : [value]
    const ids = new Set(items.filter(i => i.type === 'text').flatMap(i => extractQuireBlobIds(i.content)))
    const images = new Map<string, string>()
    await Promise.all([...ids].map(async id => {
      images.set(blobScheme + id, await imageDataUrl(await client.blobById(id)))
    }))
    return format('rich', images)
  }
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
      <button onClick={() => act(async () => {
        if (!(await copyRich(rich(), format('plain')))) throw new Error('已复制纯文本 · 浏览器未开放富文本剪贴板')
      }, '已复制富文本')}><Copy />富文本</button>
    </>
  )
}
const time = (ts: number) =>
  new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
function noteShare(title: string, items: QuireItem[], actions: Actions) {
  const ids = items.flatMap(i => i.type === 'text' ? extractQuireBlobIds(i.content) : [])
  // Alt text is usually a filename. It must not turn an image-only share into a text share.
  const text = composeStackText(items, 'plain', { omitBlobImages: true })
  const data = { title, text }
  if (!ids.length || (text.trim() && !mobileNative() && !navigator.canShare)) return data
  if (ids.length > 1) actions.report('分享仅附带第一张图片')
  return actions.client.blobById(ids[0]).then(blob => ({
    ...data, blob, filename: (blob as File).name || '图片.' + (blob.type.split('/')[1] || 'png'),
  }))
}
function ItemShare({ item, actions, label }: { item: QuireItem; actions: Actions; label?: string }) {
  return (
    <ShareButton
      key={item.meta.blobId || item.id}
      label={label}
      act={actions.act}
      report={actions.report}
      payload={() => {
        if (item.type === 'text') return noteShare(item.title, [item], actions)
        if (item.type === 'link') return { title: item.title, url: item.meta.url || item.content }
        const file = original(item, actions.client)
        const payload = (blob: Blob) => ({
          title: item.title,
          filename: filename(item),
          mimeType: item.meta.mimeType,
          blob,
        })
        return file instanceof Blob ? payload(file) : file.then(payload)
      }}
    />
  )
}

function StackOptions({ item, actions }: { item: QuireItem; actions: Actions }) {
  const recent = [...actions.view.stacks].sort((a, b) => b.sortAt - a.sortAt).slice(0, 5)
  return (
    <>
      <button onClick={() => actions.group([item.id])}><Layers />放入新主题卡</button>
      {recent.map(stack => (
        <button key={stack.id} onClick={() => actions.group([item.id], stack.id)}>
          <FolderInput /><span>加入主题卡：{stack.title}</span>
        </button>
      ))}
    </>
  )
}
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
  const { icon: Icon, label } = cardType(item)
  const src = useBlobImage(item.type === 'image' ? item.meta.blobId : undefined, client)
  const [addText, setAddText] = useState(false)
  const replace = useRef<HTMLInputElement>(null)
  const remove = () => {
    const latest = client.get().items.find(i => i.id === item.id)
    if (latest) return client.change([{ op: 'delete_item', entity: { id: latest.id }, baseVersion: latest.version }])
  }
  const exportFile = () =>
    act(
      async () => download(await original(item, client), filename(item)),
      mobileNative() ? undefined : item.type === 'h5' ? '已导出 HTML' : '已导出原件',
    )
  const share = <ItemShare item={item} actions={a} />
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
          {item.type === 'image' && item.meta.blobId &&
            <button onClick={() => {
              setAddText(true)
              act(() => client.change([putItem({
                ...item, type: 'text', content: blobImageMarkdown(item.meta.blobId!, item.title) + '\n\n',
                meta: { conflictOf: item.meta.conflictOf, sourceDevice: item.meta.sourceDevice }, updatedAt: Date.now(),
              })]))
            }}><PencilLine />添加文字</button>}
          {item.stackId ? (
            <button onClick={() => act(() => client.change([putItem({ ...item, stackId: null })]))}>
              <FolderInput />
              移出主题卡
            </button>
          ) : <StackOptions item={item} actions={a} />}
          <button className="danger" onClick={() => act(remove, '已删除卡片')}>
            <Trash2 />
            删除
          </button>
        </Menu>
      </header>
      {item.type === 'text' ? (
        <MarkdownEditor
          focusAtEnd={addText}
          client={client}
          preview={(id, alt) => preview({ ...item, type: 'image', title: alt, meta: { blobId: id, filename: alt } })}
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
          {src.url ? <img src={src.url} alt={item.title} draggable={false} /> : src.error || '正在读取图片…'}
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
          <>
            <CopyFormats value={item} client={client} act={act} />
            {share}
          </>
        ) : item.type === 'h5' ? (
          <>
            <button onClick={() => preview(item)}>
              <Play />
              预览
            </button>
            {share}
            <button onClick={exportFile}>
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
            {share}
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
            {share}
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
  const hasText = items.some(i => i.type === 'text' || i.type === 'link')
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
                {[...new Set(items.map((i) => cardType(i).label))].map((label) => (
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
                  () => a.client.change([{ op: 'delete_stack', entity: { id: stack.id }, baseVersion: stack.version }]),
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
          {hasText ? (
            <>
              <CopyFormats value={items} client={a.client} act={a.act} />
              <ShareButton
                act={a.act}
                report={a.report}
                payload={() => noteShare(stack.title, items, a)}
              />
            </>
          ) : (
            <>
              <button onClick={open}><Layers />打开查看</button>
              {items[0] && <ItemShare item={items[0]} actions={a} label={items.length > 1 ? '分享首个附件' : '分享'} />}
            </>
          )}
        </ActionsRow>
      </div>
    </article>
  )
}
export function StackDrawer({
  composerRef,
  stack,
  items,
  actions: a,
  close,
}: {
  stack: QuireStack
  items: QuireItem[]
  actions: Actions
  close: () => void
  composerRef: Ref<ComposerHandle>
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
        <Composer ref={composerRef} compact capture={(draft) => a.client.captureRich({ ...draft, stackId: stack.id })} report={a.report} />
      </div>
    </Modal>
  )
}
export function Preview(props: Parameters<typeof FilePreview>[0]) {
  return (
    <Suspense
      fallback={
        <Modal title={props.item.title} close={props.close}>
          <p>正在读取原件…</p>
        </Modal>
      }
    >
      <FilePreview key={props.item.meta.blobId || props.item.id} {...props} />
    </Suspense>
  )
}
