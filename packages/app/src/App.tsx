import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDownUp,
  Check,
  CheckCheck,
  ChevronDown,
  CircleHelp,
  FilePlus2,
  Inbox,
  Layers,
  ListChecks,
  Monitor,
  Moon,
  Pin,
  Search,
  Sun,
  X,
} from 'lucide-react'
import { buildStreamEntries, type StreamEntry } from '@quire/shared'
import { SyncClient } from './sync/syncClient'
import { pairingInput } from './sync/api'
import { newStack, putItem, putStack } from './store/model'
import { Menu } from './components/Menu'
import { Composer, type ComposerHandle } from './components/Composer'
import { ItemCard, Preview, StackCard, StackDrawer, type Actions } from './components/Cards'
import { ConnectModal } from './components/ConnectModal'
import type { QuireItem } from '@quire/shared'

import { native, transferFiles } from './platform/bridge'

const filters = ['全部', '文本', 'H5', '图片/文件', '主题卡'] as const
type Filter = (typeof filters)[number]
const filterTypes = { 全部: 'all', 文本: 'text', H5: 'h5', '图片/文件': ['image', 'file'], 主题卡: 'all' } as const
const themes = {
  system: { text: '跟随系统', icon: Monitor },
  light: { text: '浅色', icon: Sun },
  dark: { text: '深色', icon: Moon },
}
type Theme = keyof typeof themes
function ThemeMenu() {
  const [choice, setChoice] = useState<Theme>((document.documentElement.dataset.theme as Theme) || 'system')
  const Icon = themes[choice].icon
  return (
    <Menu className="theme-menu" label="切换外观" icon={<Icon size={17} />}>
      {(Object.keys(themes) as Theme[]).map((k) => {
        const Glyph = themes[k].icon
        return (
          <button
            key={k}
            onClick={() => {
              document.documentElement.dataset.theme = k
              setChoice(k)
              try {
                localStorage.setItem('quire-theme', k)
              } catch {}
            }}
          >
            <Glyph />
            {themes[k].text}
            {k === choice && <Check />}
          </button>
        )
      })}
    </Menu>
  )
}
const labels = { live: 'Live', syncing: '同步中', local: '本地模式', offline: '离线待同步' }
export function App({ client }: { client: SyncClient }) {
  const view = useSyncExternalStore(client.subscribe, client.get)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('全部')
  const [selected, setSelected] = useState<string[]>([])
  const [selectMode, setSelectMode] = useState(false)
  const [connection, setConnection] = useState<string | null>(() =>
    pairingInput(location.href) ? location.href : null,
  )
  const [drawer, setDrawer] = useState<string | null>(null)
  const [preview, setPreview] = useState<QuireItem>()
  const [toast, setToast] = useState('')
  const [dragFiles, setDragFiles] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const composer = useRef<ComposerHandle>(null)
  const drawerComposer = useRef<ComposerHandle>(null)
  const search = useRef<HTMLInputElement>(null)
  const report = (s: string) => {
    clearTimeout(timer.current)
    setToast(s)
    timer.current = setTimeout(() => setToast(''), 3200)
  }
  const act: Actions['act'] = (fn, message) => {
    void Promise.resolve()
      .then(fn)
      .then(() => {
        if (message) report(message)
      })
      .catch((e) => report(e instanceof Error ? e.message : String(e)))
  }
  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      const typing = (e.target as HTMLElement)?.closest('input,textarea,[contenteditable="true"]')
      if (document.querySelector('dialog[open]')) return
      if (((e.key === 'f' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) && !e.isComposing) {
        e.preventDefault()
        search.current?.focus()
        search.current?.select()
      } else if (e.key === 'Escape' && e.target === search.current) {
        setQuery('')
        search.current?.blur()
      }
    }
    let depth = 0
    const hasFile = (e: DragEvent) => e.dataTransfer?.types.includes('Files')
    const enter = (e: DragEvent) => {
      if (hasFile(e)) {
        e.preventDefault()
        depth++
        setDragFiles(true)
      }
    }
    const leave = (e: DragEvent) => {
      if (hasFile(e) && --depth <= 0) {
        depth = 0
        setDragFiles(false)
      }
    }
    const over = (e: DragEvent) => {
      if (hasFile(e)) e.preventDefault()
    }
    const endDrag = () => {
      depth = 0
      setDragFiles(false)
    }
    const drop = (e: DragEvent) => {
      if (hasFile(e)) {
        e.preventDefault()
        const target = drawerComposer.current || composer.current
        target?.stage([...e.dataTransfer!.files])
      }
    }
    const paste = (e: ClipboardEvent) => {
      const modal = Array.from(document.querySelectorAll('dialog[open]')).at(-1)
      if (
        e.defaultPrevented || (modal && !modal.querySelector('.drawer')) ||
        (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable="true"]'))
      )
        return
      const files = transferFiles(e.clipboardData)
      if (files.length) {
        e.preventDefault()
        const target = drawerComposer.current || composer.current
        target?.stage(files)
      }
    }
    const deep = (e: WindowEventMap['quire:connect']) => {
      if (pairingInput(e.detail)) setConnection(e.detail)
    }
    const share = (e: WindowEventMap['quire:capture']) =>
      act(async () => {
        for (const value of typeof e.detail === 'string' ? [e.detail] : e.detail) await client.capture(value)
      })
    window.addEventListener('keydown', shortcuts)
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', endDrag, true)
    window.addEventListener('drop', drop)
    window.addEventListener('paste', paste)
    window.addEventListener('quire:connect', deep)
    window.addEventListener('quire:capture', share)
    return () => {
      window.removeEventListener('keydown', shortcuts)
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', endDrag, true)
      window.removeEventListener('drop', drop)
      window.removeEventListener('paste', paste)
      window.removeEventListener('quire:connect', deep)
      window.removeEventListener('quire:capture', share)
    }
  }, [client])
  useEffect(() => {
    if (!native()) return
    const controller = new AbortController()
    const focusSearch = () => {
      search.current?.focus()
      search.current?.select()
    }
    void import('./platform/tauri')
      .then(api => api.attach(client, focusSearch, report, controller.signal))
      .catch(error => report(String(error)))
    return () => controller.abort()
  }, [client])
  const entries = buildStreamEntries(view.items, view.stacks, query, filterTypes[filter]).filter(
    (e) => filter !== '主题卡' || e.kind === 'stack',
  )
  const pinned = entries.filter((e) => e.kind === 'stack' && e.stack.pinnedAt !== null)
  const feed = entries.filter((e) => !(e.kind === 'stack' && e.stack.pinnedAt !== null))
  const selectedItems = selected
    .map((id) => view.items.find((i) => i.id === id && i.stackId === null))
    .filter((i): i is QuireItem => !!i)
  function cancel() {
    setSelected([])
    setSelectMode(false)
  }
  function group(ids: string[], stackId?: string) {
    const members = ids
      .map((id) => view.items.find((i) => i.id === id && !i.stackId))
      .filter((i): i is QuireItem => !!i)
    if (!members.length) return
    const s = stackId ? view.stacks.find((s) => s.id === stackId) : newStack(members[0].title)
    if (!s) return
    const first = Math.max(-1, ...view.items.filter((i) => i.stackId === s.id).map((i) => i.orderIndex)) + 1
    act(
      async () => {
        await client.change([
          ...(stackId ? [] : [putStack(s)]),
          ...members.map((i, n) => putItem({ ...i, stackId: s.id, orderIndex: first + n, updatedAt: Date.now() })),
        ])
        if (!stackId && members.length === 1) setDrawer(s.id)
        cancel()
      },
      stackId ? '已加入主题卡' : '已叠成主题卡',
    )
  }
  const a: Actions = { client, view, act, report, group, preview: setPreview }
  function card(e: StreamEntry) {
    const receive = (event: React.DragEvent) => {
      if (e.kind === 'stack' && event.dataTransfer.files.length) {
        event.preventDefault()
        event.stopPropagation()
        const files = Array.from(event.dataTransfer.files)
        act(() => client.captureRich({ text: '', files, mode: 'separate', stackId: e.stack.id }), '已加入主题卡')
        return
      }
      const id = event.dataTransfer.getData('application/x-quire-item')
      if (!id) return
      event.preventDefault()
      if (e.kind === 'stack') group([id], e.stack.id)
      else if (id !== e.item.id) group([e.item.id, id])
    }
    if (e.kind === 'stack')
      return (
        <StackCard
          key={e.stack.id}
          stack={e.stack}
          items={e.items}
          actions={a}
          drop={receive}
          open={() => setDrawer(e.stack.id)}
        />
      )
    const id = e.item.id
    return (
      <ItemCard
        key={id}
        item={e.item}
        actions={a}
        selecting={selectMode || !!selectedItems.length}
        chosen={selected.includes(id)}
        toggle={() => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))}
        drop={receive}
        drag={(event, id) => {
          event.dataTransfer.setData('application/x-quire-item', id)
          event.dataTransfer.effectAllowed = 'move'
        }}
      />
    )
  }
  const stack = view.stacks.find((s) => s.id === drawer)
  const date = new Date()
  return (
    <>
      <header className="topbar">
        <div className="top-inner">
          <a className="wordmark" href="./" aria-label="Quire 首页">
            <img src="/icon.svg" alt="" />
            Quire
          </a>
          <label className="search">
            <Search size={15} />
            <input
              aria-label="搜索内容"
              placeholder="搜索内容"
              ref={search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query ? (
              <button aria-label="清空搜索" onClick={() => setQuery('')}>
                <X size={13} />
              </button>
            ) : (
              <kbd>/</kbd>
            )}
          </label>
          <button className="sync-pill" title={view.error || '同步与配对'} onClick={() => setConnection('')}>
            <i className={'dot ' + view.status} />
            {labels[view.status]}
            {view.status === 'live' && ' · ' + view.devices + ' 台设备'}
            <ChevronDown size={12} />
          </button>
          <ThemeMenu />
        </div>
      </header>
      <main className="stream max-w-[680px] mx-auto">
        <div className="page-title">
          <div>
            <h1>
              我的手记<span>.</span>
            </h1>
            <p>{date.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}</p>
          </div>
          <div className="stream-count">
            <span>{view.items.filter((i) => !i.stackId).length + view.stacks.length}</span> 张卡片
          </div>
        </div>
        <Composer ref={composer} capture={(draft) => client.captureRich(draft)} report={report} />
        <nav className="filter-strip" aria-label="筛选内容">
          {filters.map((f) => (
            <button
              key={f}
              className={filter === f ? 'active' : ''}
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
            >
              {f}
            </button>
          ))}
          <button
            className={'multi ' + (selectMode ? 'active' : '')}
            aria-label="多选卡片"
            aria-pressed={selectMode}
            onClick={() => {
              if (selectMode) cancel()
              else setSelectMode(true)
            }}
          >
            <ListChecks size={16} />
          </button>
        </nav>
        {view.demo.length > 0 && (
          <aside className="demo">
            <CircleHelp size={14} />
            <span>当前为本地体验数据 · 可直接编辑或清空</span>
            <button onClick={() => act(() => client.clearDemo(), '已清空体验数据')}>清空</button>
          </aside>
        )}
        {!!pinned.length && (
          <section className="shelf">
            <div className="section-label">
              <Pin size={12} />
              <h2>置顶主题</h2>
              <i />
            </div>
            {pinned.map(card)}
          </section>
        )}
        {!!feed.length && (
          <section>
            <div className="section-label">
              <ArrowDownUp size={12} />
              <h2>时间流</h2>
              <i />
              <small>最新在前</small>
            </div>
            <div className="feed">{feed.map(card)}</div>
          </section>
        )}
        {!entries.length && (
          <div className="empty">
            <Inbox size={30} />
            <h2>{query || filter !== '全部' ? '没有匹配的卡片' : '写下第一条手记'}</h2>
            <p>{query || filter !== '全部' ? '试试其他关键词或筛选条件。' : '输入文字、粘贴链接，或拖入文件。'}</p>
          </div>
        )}
      </main>
      {selectedItems.length > 0 && (
        <div className="selection">
          <CheckCheck size={16} />
          已选 {selectedItems.length} 条
          <button onClick={() => group(selectedItems.map((i) => i.id))}>
            <Layers size={14} />
            叠成主题卡
          </button>
          <button onClick={cancel}>取消</button>
        </div>
      )}
      {connection !== null && (
        <ConnectModal key={connection} client={client} view={view} initial={connection} close={() => setConnection(null)} />
      )}
      {stack && (
        <StackDrawer
          composerRef={drawerComposer}
          stack={stack}
          items={view.items
            .filter((i) => i.stackId === stack.id)
            .sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id))}
          actions={a}
          close={() => setDrawer(null)}
        />
      )}
      {preview && <Preview item={preview} client={client} act={act} report={report} close={() => setPreview(undefined)} />}
      {dragFiles && (
        <div className="dropzone">
          <FilePlus2 size={36} />
          <b>松开以添加附件</b>
        </div>
      )}
      {toast &&
        createPortal(
          <div role="status" className="toast">
            {toast}
          </div>,
          Array.from(document.querySelectorAll('dialog[open]')).at(-1) ?? document.body,
        )}
    </>
  )
}
