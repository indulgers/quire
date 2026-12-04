import type {
  ItemMeta,
  PushResult,
  QuireItem,
  Snapshot,
  SyncMutation,
  WorkspaceCredentials,
  WsServerMessage,
} from '@quire/shared'
import { blobImageMarkdown, extractQuireBlobIds, detectContentType, type QuireStack } from '@quire/shared'
import { devicePlatform } from '../platform/bridge'
import { Notebook, type LocalView } from '../store/db'
import { newItem, newStack, putItem, putStack, titleFrom, uid } from '../store/model'
import { api, HttpError, pairingInput, serverAddress } from './api'

export interface RichCapture {
  text: string
  files: readonly File[]
  mode: 'card' | 'separate'
  stackId?: string | null
}

async function captureFile(file: File, blobs: [string, Blob][]) {
  const item = newItem('', file)
  if (item.type === 'h5') item.content = await file.text()
  item.meta.blobId = 'local-' + uid()
  blobs.push([item.meta.blobId, file])
  return item
}

export type View = LocalView & { status: 'local' | 'syncing' | 'live' | 'offline'; devices: number; error: string }
export class SyncClient {
  private view: View = {
    items: [],
    stacks: [],
    demo: [],
    pending: 0,
    lastSeq: 0,
    confirmed: new Map(),
    held: new Set(),
    uploads: new Map(),
    status: 'local',
    devices: 0,
    error: '',
  }
  private peerVersions = new Map<string, number>()
  isPeerRevision(item?: QuireItem) {
    return !!item && this.peerVersions.get(item.id) === item.version
  }
  private listeners = new Set<() => void>()
  private socket?: WebSocket
  private retry?: ReturnType<typeof setTimeout>
  private heartbeat?: ReturnType<typeof setInterval>
  private backoff = 800
  private running = false
  private flushing = false
  private flushAgain = false
  private live = false
  private revoked = false
  private channel?: BroadcastChannel
  private receiving = Promise.resolve()
  private readId = 0
  constructor(readonly db = new Notebook()) {}
  get = () => this.view
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  private publish(patch: Partial<View>) {
    const next = { ...this.view, ...patch }
    next.status = !next.credentials
      ? 'local'
      : !navigator.onLine || this.revoked || (!this.live && this.retry) || next.error
        ? 'offline'
        : !this.live || next.pending
          ? 'syncing'
          : 'live'
    this.view = next
    this.listeners.forEach((fn) => fn())
  }
  private async refresh(announce = false) {
    const id = ++this.readId
    const data = await this.db.read()
    if (id === this.readId) this.publish(data)
    if (announce) this.channel?.postMessage('changed')
  }
  async start(seed = true) {
    await this.db.init(seed)
    this.running = true
    await this.refresh()
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(this.db.name + ':changes')
      this.channel.onmessage = () => {
        void this.refresh().then(() => this.resume())
      }
    }
    window.addEventListener('online', this.resume)
    window.addEventListener('offline', this.offline)
    window.addEventListener('focus', this.resume)
    document.addEventListener('visibilitychange', this.visible)
    this.resume()
  }
  stop() {
    this.running = false
    window.removeEventListener('online', this.resume)
    window.removeEventListener('offline', this.offline)
    window.removeEventListener('focus', this.resume)
    document.removeEventListener('visibilitychange', this.visible)
    clearTimeout(this.retry)
    clearInterval(this.heartbeat)
    this.socket?.close()
    this.channel?.close()
  }
  private visible = () => {
    if (document.visibilityState === 'visible') this.resume()
  }
  private offline = () => {
    this.live = false
    this.socket?.close()
    this.publish({})
  }
  private resume = () => {
    if (!this.running || !this.view.credentials || this.revoked || !navigator.onLine) return
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type: 'catchup', since: this.view.lastSeq }))
      void this.flush()
    } else if (this.socket?.readyState !== WebSocket.CONNECTING) this.open()
  }
  private open() {
    clearTimeout(this.retry)
    this.retry = undefined
    const c = this.view.credentials!
    const url = new URL(c.serverUrl + '/ws')
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    url.search = new URLSearchParams({ token: c.token, deviceId: c.deviceId }).toString()
    const socket = new WebSocket(url)
    this.socket = socket
    let lastMessage = Date.now()
    socket.onopen = () => {
      this.backoff = 800
      clearInterval(this.heartbeat)
      this.heartbeat = setInterval(() => {
        if (Date.now() - lastMessage > 60_000) socket.close()
        else if (socket.readyState === WebSocket.OPEN)
          socket.send(JSON.stringify({ type: 'ping', ts: Date.now() }))
      }, 25_000)
    }
    socket.onmessage = (e) => {
      lastMessage = Date.now()
      this.receiving = this.receiving
        .then(async () => {
          if (socket !== this.socket || !this.running) return
          const msg = JSON.parse(String(e.data)) as WsServerMessage
          if (msg.type === 'ops' && msg.originDeviceId && msg.originDeviceId !== c.deviceId) {
            for (const op of msg.ops)
              if ('content' in op.entity)
                this.peerVersions.set(
                  op.entity.id,
                  Math.max(op.entity.version, this.peerVersions.get(op.entity.id) ?? 0),
                )
          }
          if (msg.type === 'hello' || msg.type === 'presence')
            this.publish({ devices: msg.connectedDevices.length })
          if (msg.type === 'hello') this.resume()
          if (msg.type === 'ops' || msg.type === 'resync_required') {
            if (
              msg.type === 'resync_required' ||
              !(await this.db.receive({ mode: 'delta', seq: msg.seq, ops: msg.ops }))
            )
              await this.snapshot()
            this.live = true
            await this.refresh()
            void this.flush()
          }
        })
        .catch((e) => {
          this.publish({ error: String(e.message) })
          socket.close()
        })
    }
    socket.onclose = (e) => {
      if (socket !== this.socket) return
      clearInterval(this.heartbeat)
      this.live = false
      if (e.code === 1008) {
        this.revoked = true
        this.publish({ error: '设备授权已撤销，本机内容仍可编辑' })
        return
      }
      if (this.running && navigator.onLine) {
        this.retry = setTimeout(this.resume, this.backoff)
        this.backoff = Math.min(30_000, this.backoff * 2)
      }
      this.publish({ devices: 0 })
    }
  }
  request<T>(path: string, init?: RequestInit) {
    const c = this.view.credentials!
    return api<T>(c.serverUrl, path, init, c.token)
  }
  private async snapshot() {
    const data = await this.request<Snapshot>('/api/sync/snapshot?since=0')
    await this.db.receive(data)
    return data
  }
  async connect(base: string, input: { code?: string; accessKey?: string }, deviceName: string) {
    const pair = input.code ? pairingInput(input.code) : null
    if (input.code && !pair) throw new Error('请输入六位配对码或完整配对链接')
    const serverUrl = serverAddress(pair?.serverUrl ?? base)
    const c = await api<WorkspaceCredentials>(serverUrl, pair ? '/api/pair/claim' : '/api/workspaces/bootstrap', {
      method: 'POST',
      body: JSON.stringify({ deviceName, platform: devicePlatform(), code: pair?.code, accessKey: input.accessKey }),
    })
    const workspaceKey = 'quire-workspace:' + JSON.stringify([serverUrl, c.workspaceId])
    const same =
      this.view.credentials?.serverUrl === serverUrl && this.view.credentials.workspaceId === c.workspaceId
    const target =
      this.view.credentials && !same
        ? new Notebook(localStorage.getItem(workspaceKey) ?? 'quire-' + uid())
        : this.db
    await target.init(false)
    await target.connect({ ...c, serverUrl })
    localStorage.setItem(workspaceKey, target.name)
    if (this.view.credentials) {
      localStorage.setItem('quire-active-notebook', target.name)
      history.replaceState(null, '', location.pathname)
      location.reload()
      return
    }
    await this.refresh(true)
    this.resume()
  }
  async change(mutations: SyncMutation[], blobs?: [string, Blob][], receipt?: string) {
    await this.db.change(mutations, blobs, receipt)
    await this.refresh(true)
    void this.flush()
  }
  async clearDemo() {
    await this.db.clearDemo()
    await this.refresh(true)
  }
  async capture(input: string | File, stackId: string | null = null, replacement?: QuireItem, receipt?: string) {
    const blobs: [string, Blob][] = []
    let i = typeof input === 'string' ? newItem(input.trim()) : await captureFile(input, blobs)
    if (replacement) {
      if (replacement.type !== i.type) throw new Error('请选择相同类型的替换文件')
      i = { ...replacement, title: i.title, content: i.content, meta: i.meta, updatedAt: Date.now() }
    } else if (stackId) {
      i.stackId = stackId
      i.orderIndex =
        1 + Math.max(-1, ...this.view.items.filter((it) => it.stackId === stackId).map((it) => it.orderIndex))
    }
    await this.change([putItem(i)], blobs, receipt)
    this.updateLinkTitle(i)
    return i.id
  }
  private updateLinkTitle(i: QuireItem) {
    if (i.type === 'link' && this.view.credentials && navigator.onLine) {
      void this.request<ItemMeta & { title?: string }>('/api/meta/url?url=' + encodeURIComponent(i.content))
        .then(async (meta) => {
          const current = this.view.items.find((it) => it.id === i.id)
          if (current && meta.title && current.content === i.content)
            await this.change([
              putItem({
                ...current,
                title: meta.title,
                meta: { ...current.meta, siteName: meta.siteName, favicon: meta.favicon },
              }),
            ])
        })
        .catch(() => {})
    }
  }
  async stageLocalBlob(file: File) {
    const id = 'local-' + uid()
    await this.db.cacheBlob(id, file)
    return id
  }
  async captureRich({ text, files, mode, stackId = null }: RichCapture) {
    const body = text.trim()
    if (!files.length) {
      if (body) await this.capture(body, stackId)
      return
    }
    const blobs: [string, Blob][] = []
    const items: QuireItem[] = []
    const images = new Map<string, string>()
    for (const file of files) {
      if (mode === 'card' && detectContentType(file) === 'image') {
        const id = 'local-' + uid()
        blobs.push([id, file])
        images.set(id, blobImageMarkdown(id, file.name || '图片'))
      } else items.push(await captureFile(file, blobs))
    }
    if (body || images.size) {
      const blocks = [...images.values()]
      let content = [body, ...blocks].filter(Boolean).join('\n\n')
      if (body && images.size) {
        // An unfinished code fence or HTML block would swallow appended images.
        const visible = new Set(extractQuireBlobIds(content))
        if ([...images.keys()].some(id => !visible.has(id))) content = [...blocks, body].join('\n\n')
      }
      const note = newItem(content)
      if (mode === 'card') {
        note.type = 'text'
        note.title = titleFrom(content)
        note.meta = {}
      }
      items.unshift(note)
    }
    let stack: QuireStack | undefined
    if (mode === 'card' && !stackId && items.length > 1) {
      stack = newStack(items[0].title)
      stackId = stack.id
    }
    if (stackId) {
      let order = 1 + Math.max(-1, ...this.view.items.filter(i => i.stackId === stackId).map(i => i.orderIndex))
      for (const item of items) {
        item.stackId = stackId
        item.orderIndex = order++
      }
    }
    await this.change([...(stack ? [putStack(stack)] : []), ...items.map(putItem)], blobs)
    items.forEach(item => this.updateLinkTitle(item))
  }
  async edit(item: QuireItem, content: string, copy = false) {
    const latest = this.view.items.find((i) => i.id === item.id) ?? item
    const update = { ...latest, content, title: titleFrom(content), updatedAt: Date.now() }
    if (copy)
      await this.change([
        putItem({
          ...update,
          id: uid(),
          version: 0,
          sortAt: Date.now(),
          meta: { ...update.meta, conflictOf: item.id },
        }),
      ])
    else await this.change([putItem({ ...update, version: item.version })])
  }
  async blob(item: QuireItem): Promise<Blob> {
    const id = item.meta.blobId
    if (!id) throw new Error('附件缺少原件')
    return this.blobById(id)
  }
  async blobById(id: string): Promise<Blob> {
    const cached = await this.db.blob(id)
    if (cached) return cached
    const c = this.view.credentials
    id = this.view.uploads.get(id) ?? id
    if (!c || id.startsWith('local-')) throw new Error('本机找不到此附件')
    const res = await fetch(c.serverUrl + '/api/blobs/' + encodeURIComponent(id), {
      headers: { Authorization: 'Bearer ' + c.token },
      redirect: 'error',
    })
    if (!res.ok) throw new Error('附件下载失败 · ' + res.status)
    const blob = await res.blob()
    await this.db.cacheBlob(id, blob)
    return blob
  }
  private async flush() {
    if (this.flushing) {
      this.flushAgain = true
      return
    }
    if (!this.running || !this.view.credentials || !navigator.onLine || this.revoked) return
    this.flushing = true
    try {
      const send = async () => {
        let next
        while (this.running && (next = await this.db.preparePush())) {
          if (next.kind === 'upload') {
            const headers = new Headers({
              'Content-Type': 'application/octet-stream',
              'X-Quire-Mime': next.blob.type || 'application/octet-stream',
            })
            // The item metadata carries the original name, including names that cannot go in a header.
            if (next.filename && /^[\x20-\x7e]+$/.test(next.filename)) headers.set('X-Quire-Filename', next.filename)
            try {
              const { blobId } = await this.request<{ blobId: string }>('/api/blobs', {
                method: 'POST',
                body: next.blob,
                headers,
              })
              await this.db.uploaded(next.id, blobId)
            } catch (err) {
              if (!(err instanceof HttpError) || err.status !== 413) throw err
              await this.db.holdBlob(next.id)
              await this.refresh(true)
            }
            continue
          }
          const { batch } = next
          try {
            const result = await this.request<PushResult>('/api/sync/push', {
              method: 'POST',
              body: JSON.stringify({ clientOpId: batch.clientOpId, mutations: batch.mutations }),
            })
            if (!(await this.db.receive({ mode: 'delta', seq: result.seq, ops: result.appliedOps })))
              await this.snapshot()
            await this.db.acknowledge(batch.key!, result.appliedOps, result.conflicts)
          } catch (err) {
            if (!(err instanceof HttpError) || err.status !== 409) throw err
            const current = await this.snapshot()
            if (current.mode !== 'full') throw err
            await this.db.correctRejected(batch.key!, current)
            this.publish({ error: '远端已修改，已保留最新记录' })
          }
          await this.refresh(true)
        }
        if (this.view.error) this.publish({ error: '' })
      }
      if (navigator.locks) await navigator.locks.request(this.db.name + ':send', send)
      else await send()
    } catch (err) {
      this.publish({ error: err instanceof Error ? err.message : '暂时无法同步' })
      if (err instanceof HttpError && err.status === 401) this.revoked = true
      else if (this.running && navigator.onLine) {
        clearTimeout(this.retry)
        this.retry = setTimeout(this.resume, Math.min(30_000, (this.backoff *= 2)))
      }
    } finally {
      this.flushing = false
      if (this.flushAgain) {
        this.flushAgain = false
        void this.flush()
      }
    }
  }
}
