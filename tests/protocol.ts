import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import type { PushResult, QuireItem, SyncMutation, WorkspaceCredentials, WsServerMessage } from '../packages/shared/src/types.js'

export interface RunningServer {
  url: string
  execute(sql: string, ...values: (string | number)[]): Promise<void>
  close(): Promise<void>
}
export type Start = (publicWorkspaces: boolean) => Promise<RunningServer>
const fixture = (id: string, content: string): QuireItem => ({
  id, type: 'text', title: '', content, stackId: null, orderIndex: 0, meta: {},
  createdAt: 0, updatedAt: 0, sortAt: 0, deletedAt: null, version: 0,
})
const upsert = (id: string, content: string, baseVersion = 0): SyncMutation => ({
  op: 'upsert_item', entity: fixture(id, content), baseVersion,
})
class Inbox {
  socket: WebSocket
  private messages: WsServerMessage[] = []
  private event = new EventTarget()
  constructor(url: string, d: WorkspaceCredentials) {
    // A peer can send its close frame before its HTTP proxy releases the TCP connection.
    const options = { handshakeTimeout: 3000, closeTimeout: 1000 }
    this.socket = new WebSocket(url.replace(/^http/, 'ws') + '/ws?' + new URLSearchParams({ token: d.token, deviceId: d.deviceId }), options)
    this.socket.on('message', data => {
      this.messages.push(JSON.parse(data.toString()))
      this.event.dispatchEvent(new Event('message'))
    })
  }
  async next<T extends WsServerMessage['type']>(type: T, timeout = 3000): Promise<Extract<WsServerMessage, { type: T }>> {
    const deadline = Date.now() + timeout
    for (;;) {
      const pos = this.messages.findIndex(m => m.type === type)
      if (pos !== -1) return this.messages.splice(pos, 1)[0] as Extract<WsServerMessage, { type: T }>
      await new Promise<void>((resolve, reject) => {
        const wake = () => { clearTimeout(timer); resolve() }
        const timer = setTimeout(() => { this.event.removeEventListener('message', wake); reject(new Error('Timed out waiting for ' + type)) }, Math.max(0, deadline - Date.now()))
        this.event.addEventListener('message', wake, { once: true })
      })
    }
  }
  async close() {
    if (this.socket.readyState === WebSocket.CLOSED) return
    const closed = once(this.socket, 'close')
    this.socket.close()
    await closed
  }
}
export function protocol(engine: 'node' | 'cloudflare', start: Start) {
  describe(engine + ' public protocol', () => {
    let server: RunningServer
    beforeAll(async () => { server = await start(false) }, 45000)
    afterAll(async () => { await server?.close() })
    const call = (path: string, d?: WorkspaceCredentials, init: RequestInit = {}) => fetch(server.url + path, {
      ...init, headers: { ...(d && { Authorization: 'Bearer ' + d.token }), ...init.headers },
    })
    async function post(path: string, data: unknown, d?: WorkspaceCredentials) {
      return call(path, d, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
    }
    const info = { deviceName: 'Desk', platform: 'web' }
    async function owner(): Promise<WorkspaceCredentials> {
      const res = await post('/api/workspaces/bootstrap', { ...info, accessKey: 'test-key', workspaceName: 'Private workspace' })
      expect(res.status).toBe(200)
      return res.json()
    }
    async function pair(a: WorkspaceCredentials): Promise<WorkspaceCredentials> {
      const { code } = await (await post('/api/pair/create', {}, a)).json()
      return (await post('/api/pair/claim', { ...info, code })).json()
    }
    const push = (d: WorkspaceCredentials, mutations: SyncMutation[], clientOpId = crypto.randomUUID()) =>
      post('/api/sync/push', { mutations, clientOpId }, d)
    async function accepted(d: WorkspaceCredentials, mutations: SyncMutation[]): Promise<PushResult> {
      const res = await push(d, mutations)
      expect(res.status).toBe(200)
      return res.json()
    }

    it('serves the SPA, health and authentication on one port', async () => {
      const html = await (await call('/nested/view', undefined, { headers: { accept: 'text/html' } })).text()
      expect(html).toContain('<title>Quire</title>')
      const js = html.match(/<script[^>]+src="(\/assets\/[^"]+\.js)"/)?.[1]
      expect(js).toBeTruthy()
      expect((await call(js!)).headers.get('content-type')).toMatch(/javascript/)
      expect(await (await call('/manifest.webmanifest')).json()).toMatchObject({ display: 'standalone' })
      expect(await (await call('/api/health')).json()).toMatchObject({ ok: true, engine, storage: engine === 'node' ? 'local' : 'r2', allowPublicWorkspaces: false })
      expect((await post('/api/workspaces/bootstrap', { ...info, accessKey: 'wrong' })).status).toBe(403)
      expect((await call('/api/sync/snapshot', undefined, { headers: { authorization: 'Bearer invalid' } })).status).toBe(401)
    })
    it('accepts bearer-authenticated requests from a standalone frontend', async () => {
      const headers = { origin: 'https://notebook.example', 'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type' }
      const preflight = await call('/api/sync/push', undefined, { method: 'OPTIONS', headers })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get('access-control-allow-headers')).toMatch(/authorization/i)
      const response = await call('/api/devices', await owner(), { headers: { origin: headers.origin } })
      expect(response.status).toBe(200)
      expect(response.headers.get('access-control-allow-origin')).toBe('*')
    })
    it('allows exactly one concurrent pairing claim and revokes an online device', async () => {
      const a = await owner()
      const p = await (await post('/api/pair/create', {}, a)).json()
      expect(p.code).toMatch(/^[A-Z0-9]{6}$/)
      expect(p.expiresAt - Date.now()).toBeGreaterThan(299000)
      expect(p.webLink).toContain('?pair=' + p.code)
      expect(p.deepLink).toContain('quire://connect?')
      const results = await Promise.all([1, 2].map(() => post('/api/pair/claim', { ...info, code: p.code })))
      expect(results.map(r => r.status).sort()).toEqual([200, 404])
      const b = await results.find(r => r.ok)!.json()
      expect(b.workspaceId).toBe(a.workspaceId)
      expect(b.token).not.toBe(a.token)
      const inbox = new Inbox(server.url, b)
      expect((await inbox.next('hello')).connectedDevices).toContain(b.deviceId)
      const devices = await (await call('/api/devices', a)).json()
      expect(devices.devices.map((d: WorkspaceCredentials) => d.deviceId).sort()).toEqual([a.deviceId, b.deviceId].sort())
      expect(JSON.stringify(devices)).not.toContain('token')
      const closed = once(inbox.socket, 'close')
      expect((await call('/api/devices/' + b.deviceId, a, { method: 'DELETE' })).status).toBe(204)
      expect((await closed)[0]).toBe(1008)
      expect((await call('/api/devices', b)).status).toBe(401)
    })
    it('broadcasts device presence and rejects WebSocket credentials for another device', async () => {
      const a = await owner(), b = await pair(a)
      const wrong = new WebSocket(server.url.replace(/^http/, 'ws') + '/ws?' + new URLSearchParams({ token: a.token, deviceId: b.deviceId }))
      const [error] = await once(wrong, 'error')
      expect(String(error)).toContain('403')
      const first = new Inbox(server.url, a)
      try {
        await first.next('hello')
        expect((await first.next('presence')).connectedDevices).toEqual([a.deviceId])
        const second = new Inbox(server.url, b)
        try {
          expect((await second.next('hello')).connectedDevices.sort()).toEqual([a.deviceId, b.deviceId].sort())
          expect((await first.next('presence')).connectedDevices.sort()).toEqual([a.deviceId, b.deviceId].sort())
        } finally { await second.close() }
        expect((await first.next('presence')).connectedDevices).toEqual([a.deviceId])
      } finally { await first.close() }
    })
    it('delivers creates, edits and stack membership without polling, then catches up in order', async () => {
      const a = await owner(), b = await pair(a)
      const inbox = new Inbox(server.url, b)
      await inbox.next('hello')
      try {
        const stack = { id: 's', title: 'stack', pinnedAt: null, createdAt: 0, updatedAt: 0, sortAt: 0, version: 0, deletedAt: null }
        for (const m of [upsert('i', 'one'), upsert('i', 'two', 1), { op: 'upsert_stack', entity: stack, baseVersion: 0 },
          { op: 'upsert_item', baseVersion: 2, entity: { ...fixture('i', 'two'), stackId: 's' } }] satisfies SyncMutation[]) {
          const started = performance.now()
          const response = push(a, [m])
          const event = await inbox.next('ops')
          expect(performance.now() - started).toBeLessThan(300)
          expect(event.originDeviceId).toBe(a.deviceId)
          expect(event.ops).toEqual((await (await response).json()).appliedOps)
        }
        inbox.socket.send(JSON.stringify({ type: 'ping', ts: 42 }))
        expect(await inbox.next('pong')).toEqual({ type: 'pong', ts: 42 })
      } finally { await inbox.close() }
      for (const [index, content] of ['A', 'B', 'C'].entries()) await accepted(a, [upsert('offline', content, index)])
      const again = new Inbox(server.url, b)
      try {
        expect((await again.next('hello')).seq).toBe(8)
        again.socket.send(JSON.stringify({ type: 'catchup', since: 5 }))
        const missed = await again.next('ops')
        expect(missed.ops.map(op => op.seq)).toEqual([6, 7, 8])
        expect(missed.ops.map(op => ('content' in op.entity) && op.entity.content)).toEqual(['A', 'B', 'C'])
        expect(await (await call('/api/sync/snapshot?since=5', b)).json()).toEqual({ mode: 'delta', seq: 8, ops: missed.ops })
        again.socket.send(JSON.stringify({ type: 'catchup', since: 999 }))
        expect(await again.next('resync_required')).toEqual({ type: 'resync_required' })
      } finally { await again.close() }
    })
    it('preserves conflicting content on both sockets and deduplicates a retried push', async () => {
      const a = await owner(), b = await pair(a)
      await accepted(a, [upsert('note', 'original')])
      await accepted(a, [upsert('note', 'winner', 1)])
      const sockets = [new Inbox(server.url, a), new Inbox(server.url, b)]
      try {
        await Promise.all(sockets.map(s => s.next('hello')))
        const id = crypto.randomUUID()
        const loser = [upsert('note', 'other edit', 1)]
        const result: PushResult = await (await push(b, loser, id)).json()
        expect(result.conflicts).toHaveLength(1)
        expect(result.conflicts[0]).toMatchObject({ content: 'other edit', version: 1, meta: { conflictOf: 'note' } })
        expect(result.conflicts[0].id).not.toBe('note')
        for (const socket of sockets) expect((await socket.next('ops')).ops).toEqual(result.appliedOps)
        expect(await (await push(b, loser, id)).json()).toEqual(result)
        const snap = await (await call('/api/sync/snapshot', a)).json()
        expect(snap.items).toHaveLength(2)
        expect(snap.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'note', content: 'winner', version: 2 }), result.conflicts[0]]))
      } finally { await Promise.all(sockets.map(s => s.close())) }
    })
    it('keeps both simultaneous edits, and accepts a stale edit with identical content', async () => {
      const a = await owner(), b = await pair(a)
      await accepted(a, [upsert('note', 'original')])
      const outcomes = await Promise.all([accepted(a, [upsert('note', 'A', 1)]), accepted(b, [upsert('note', 'B', 1)])])
      expect(outcomes.flatMap(result => result.conflicts)).toHaveLength(1)
      const snap = await (await call('/api/sync/snapshot', a)).json()
      expect(snap.items.map((i: QuireItem) => i.content).sort()).toEqual(['A', 'B'])
      const canonical = snap.items.find((i: QuireItem) => i.id === 'note')
      const edit = await accepted(a, [upsert('note', canonical.content, 1)])
      expect(edit.conflicts).toEqual([])
      expect(edit.appliedOps[0].entity.version).toBe(3)
    })
    it('preserves order on edit, bumps a stack on append and detaches members on delete', async () => {
      const a = await owner()
      const stack = { id: 's', title: '', pinnedAt: null, sortAt: 0, updatedAt: 0, createdAt: 0, version: 0, deletedAt: null }
      const created = await accepted(a, [{ op: 'upsert_stack', entity: stack, baseVersion: 0 }, upsert('i', 'first')])
      const original = created.appliedOps[1].entity as QuireItem
      const appended = await accepted(a, [{ op: 'upsert_item', entity: { ...original, stackId: 's' }, baseVersion: 1 }])
      expect(appended.appliedOps[1]).toMatchObject({ op: 'upsert_stack', entity: { version: 2 } })
      expect(appended.appliedOps[1].entity.sortAt).toBeGreaterThanOrEqual(created.appliedOps[0].entity.sortAt)
      const edited = await accepted(a, [{ op: 'upsert_item', entity: { ...original, stackId: 's', orderIndex: 3, sortAt: 999 }, baseVersion: 2 }])
      expect(edited.appliedOps).toHaveLength(1)
      expect(edited.appliedOps[0].entity.sortAt).toBe(original.sortAt)
      const removed = await accepted(a, [{ op: 'delete_stack', entity: { id: 's' }, baseVersion: 2 }])
      expect(removed.appliedOps).toMatchObject([{ op: 'upsert_item', entity: { stackId: null, sortAt: original.sortAt } }, { op: 'delete_stack' }])
      expect((await push(a, [{ op: 'delete_item', entity: { id: 'i' }, baseVersion: 3 }])).status).toBe(409)
      await accepted(a, [{ op: 'delete_item', entity: { id: 'i' }, baseVersion: 4 }])
      const snap = await (await call('/api/sync/snapshot', a)).json()
      expect(snap.items[0].deletedAt).toBeGreaterThan(0)
      expect(snap.stacks[0].deletedAt).toBeGreaterThan(0)
    })
    it('rejects an expired code and falls back when the requested log interval is missing', async () => {
      const a = await owner()
      const p = await (await post('/api/pair/create', {}, a)).json()
      await server.execute('UPDATE pairing SET expires=0 WHERE code=?', p.code)
      expect((await post('/api/pair/claim', { ...info, code: p.code })).status).toBe(404)
      for (let version = 0; version < 3; version++) await accepted(a, [upsert('x', String(version), version)])
      await server.execute('DELETE FROM ops WHERE workspace=? AND seq<=2', a.workspaceId)
      const snap = await (await call('/api/sync/snapshot?since=1', a)).json()
      expect(snap).toMatchObject({ mode: 'full', seq: 3, items: [{ content: '2' }] })
      const socket = new Inbox(server.url, a)
      try {
        await socket.next('hello')
        socket.socket.send(JSON.stringify({ type: 'catchup', since: 1 }))
        expect(await socket.next('resync_required')).toEqual({ type: 'resync_required' })
      } finally { await socket.close() }
    })
    it('rolls back an invalid mutation batch without consuming sequence numbers', async () => {
      const a = await owner()
      expect((await push(a, [upsert('created', 'first'), upsert('missing', 'invalid', 99)])).status).toBe(409)
      expect(await (await call('/api/sync/snapshot?since=99', a)).json()).toEqual({ mode: 'full', seq: 0, items: [], stacks: [] })
    })
    it('streams exact blob bytes, scopes tokens, accepts multipart and enforces the upload limit', async () => {
      const a = await owner(), other = await owner()
      const bytes = new Uint8Array([0, 1, 2, 255, 40])
      const params = { method: 'POST', body: bytes, headers: { 'x-quire-mime': 'application/pdf', 'x-quire-filename': 'brief.pdf' } }
      const meta = await (await call('/api/blobs', a, params)).json()
      expect(meta).toMatchObject({ sizeBytes: 5, mimeType: 'application/pdf', sha256: createHash('sha256').update(bytes).digest('hex') })
      const path = '/api/blobs/' + meta.blobId
      const res = await call(path + '?token=' + a.token)
      expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([...bytes])
      expect(res.headers.get('cache-control')).toContain('immutable')
      expect(res.headers.get('content-disposition')).toContain('brief.pdf')
      expect((await call(path)).status).toBe(401)
      expect((await call(path, other)).status).toBe(404)
      expect((await call('/api/devices?token=' + a.token)).status).toBe(401)
      const form = new FormData()
      form.append('file', new Blob([bytes], { type: 'image/png' }), '图.png')
      expect(await (await call('/api/blobs', a, { method: 'POST', body: form })).json()).toMatchObject({ sha256: meta.sha256, mimeType: 'image/png' })
      expect((await call('/api/blobs', a, { method: 'POST', body: new Uint8Array(1025) })).status).toBe(413)
    })
    it('saves intake text, links and HTML, and broadcasts the committed item to a paired notebook', async () => {
      const a = await owner(), b = await pair(a)
      const inbox = new Inbox(server.url, b)
      const items: QuireItem[] = []
      try {
        await inbox.next('hello')
        for (const [fields, type, content] of [
          [{ text: '    code block\n', title: 'Quick note' }, 'text', '    code block\n'],
          [{ url: 'https://example.org/docs' }, 'link', 'https://example.org/docs'],
          [{ content: '<html><title>Preview</title></html>' }, 'h5', '<html><title>Preview</title></html>'],
        ] as const) {
          const res = await post('/api/intake', fields, a)
          expect(res.status).toBe(201)
          const { ok, seq, item } = await res.json()
          expect(ok).toBe(true)
          expect(seq).toBe(items.length + 1)
          expect(item).toMatchObject({ type, content, version: 1, stackId: null })
          if ('title' in fields) expect(item.title).toBe(fields.title)
          if (type === 'link') expect(item.meta.url).toBe(content)
          expect(await inbox.next('ops')).toEqual({ type: 'ops', seq, originDeviceId: a.deviceId,
            ops: [{ seq, op: 'upsert_item', entity: item }] })
          items.push(item)
        }
        const delta = await (await call('/api/sync/snapshot?since=1', b)).json()
        expect(delta.ops.map((op: {entity: QuireItem}) => op.entity)).toEqual(items.slice(1))
        expect((await (await call('/api/sync/snapshot', b)).json()).items).toHaveLength(3)
      } finally { await inbox.close() }
    })
    it('orders concurrent captures and normal pushes on the same workspace sequence', async () => {
      const a = await owner(), b = await pair(a)
      const results = await Promise.all([
        post('/api/intake', { text: 'A' }, a),
        post('/api/intake', { text: 'B' }, b),
        push(a, [upsert('desktop', 'C')]),
      ])
      expect(results.map(r => r.status)).toEqual([201, 201, 200])
      const receipts = await Promise.all(results.map(r => r.json()))
      expect(receipts.map(r => r.seq).sort()).toEqual([1, 2, 3])
      const snapshot = await (await call('/api/sync/snapshot', a)).json()
      expect(snapshot.seq).toBe(3)
      expect(snapshot.items.map((i: QuireItem) => i.content).sort()).toEqual(['A', 'B', 'C'])
    })
    it('accepts form fields, raw text and HTML, and downloadable multipart and raw attachments', async () => {
      const a = await owner(), other = await owner()
      const intake = async (body: BodyInit, headers?: Record<string, string>) => {
        const res = await call('/api/intake', a, { method: 'POST', body, headers })
        expect(res.status).toBe(201)
        return (await res.json()).item as QuireItem
      }
      const form = new FormData()
      form.set('content', 'from Shortcuts')
      expect(await intake(form)).toMatchObject({ type: 'text', content: 'from Shortcuts' })
      expect(await intake('plain note', { 'content-type': 'text/plain' })).toMatchObject({ type: 'text', content: 'plain note' })
      const htmlBytes = new TextEncoder().encode('\ufeff<p>page</p>')
      const html = await intake(htmlBytes, { 'content-type': 'text/html; charset=utf-8' })
      expect(html).toMatchObject({ type: 'h5', content: '<p>page</p>' })
      expect(new Uint8Array(await (await call('/api/blobs/' + html.meta.blobId, a)).arrayBuffer())).toEqual(htmlBytes)
      const bytes = new Uint8Array([0, 128, 255])
      for (const [mime, filename, type] of [['image/png', '图.png', 'image'], ['application/pdf', 'notes.pdf', 'file']]) {
        form.set('file', new Blob([bytes], { type: mime }), filename)
        form.set('title', 'Shared file')
        const item = await intake(form)
        expect(item).toMatchObject({ type, title: 'Shared file', content: 'from Shortcuts',
          meta: { filename, mimeType: mime, sizeBytes: 3 } })
        const path = '/api/blobs/' + item.meta.blobId
        expect([...new Uint8Array(await (await call(path, a)).arrayBuffer())]).toEqual([...bytes])
        expect((await call(path, other)).status).toBe(404)
      }
      const raw = await intake(bytes, { 'content-type': 'application/octet-stream', 'x-quire-mime': 'application/pdf',
        'x-quire-filename': 'scan.pdf', 'x-quire-title': 'Receipt' })
      expect(raw).toMatchObject({ type: 'file', title: 'Receipt', meta: { filename: 'scan.pdf', mimeType: 'application/pdf' } })
      expect([...new Uint8Array(await (await call('/api/blobs/' + raw.meta.blobId, a)).arrayBuffer())]).toEqual([...bytes])
    })
    it('rejects unauthorized, malformed and oversized intake without advancing the workspace', async () => {
      const a = await owner(), shortcut = await pair(a)
      expect((await post('/api/intake', { text: 'hello' })).status).toBe(401)
      await call('/api/devices/' + shortcut.deviceId, a, { method: 'DELETE' })
      expect((await post('/api/intake', { text: 'hello' }, shortcut)).status).toBe(401)
      expect((await post('/api/intake', { title: 'missing content' }, a)).status).toBe(400)
      expect((await call('/api/intake', a, { method: 'POST' })).status).toBe(400)
      const large = new Uint8Array(1025)
      const form = new FormData()
      form.set('file', new Blob([large]), 'large.bin')
      for (const body of [large, form]) {
        expect((await call('/api/intake', a, { method: 'POST', body })).status).toBe(413)
      }
      expect(await (await call('/api/sync/snapshot', a)).json()).toMatchObject({ seq: 0, items: [] })
    })
    it('rejects private and non-HTTP metadata URLs', async () => {
      const a = await owner()
      for (const url of ['http://127.0.0.1', 'http://169.254.169.254', 'file:///tmp/note', 'http://[::1]']) {
        expect((await call('/api/meta/url?' + new URLSearchParams({ url }), a)).status).toBe(400)
      }
    })
    it('creates isolated public workspaces without an access key', async () => {
      const pub = await start(true)
      try {
        const signup = async () => (await fetch(pub.url + '/api/workspaces/bootstrap', { method: 'POST', body: JSON.stringify(info) })).json()
        const a = await signup(), b = await signup()
        expect(a.workspaceId).toBeTruthy()
        expect(a.workspaceId).not.toBe(b.workspaceId)
        const res = await fetch(pub.url + '/api/devices', { headers: { authorization: 'Bearer ' + a.token } })
        expect((await res.json()).devices).toHaveLength(1)
      } finally { await pub.close() }
    }, 45000)
  })
}
