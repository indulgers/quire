// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { extractQuireBlobIds, type QuireItem, type WsServerMessage } from '@quire/shared'
import { SyncClient } from '../src/sync/syncClient'
import { pairingInput } from '../src/sync/api'
import { Notebook } from '../src/store/db'
import { newItem, putItem, uid } from '../src/store/model'

const credentials = {
  deviceId: 'phone',
  token: 'dev-token',
  workspaceId: 'work',
  serverUrl: 'https://notes.example',
}
let client: SyncClient | undefined
afterEach(() => {
  client?.stop()
  client = undefined
  vi.unstubAllGlobals()
})
class Socket {
  static CONNECTING = 0
  static OPEN = 1
  static last: Socket
  readyState = 1
  onmessage?: (event: { data: string }) => void
  sent: string[] = []
  constructor(readonly url: URL) {
    Socket.last = this
  }
  send(m: string) {
    this.sent.push(m)
  }
  close() {}
  deliver(m: WsServerMessage) {
    this.onmessage?.({ data: JSON.stringify(m) })
  }
}
it.each([
  'https://notes.example/?pair=A7K9M2',
  'quire://connect?code=A7K9M2&server=https%3A%2F%2Fnotes.example',
  'https://app.example/?code=A7K9M2&server=https%3A%2F%2Fnotes.example',
])('offers and claims the workspace in %s', async (link) => {
  vi.stubGlobal('WebSocket', Socket)
  const fetcher = vi.fn(async () => Response.json(credentials))
  vi.stubGlobal('fetch', fetcher)
  const db = new Notebook(uid())
  client = new SyncClient(db)
  await client.start(false)
  const candidate = pairingInput(link)!
  expect(candidate).toEqual({ code: 'A7K9M2', serverUrl: credentials.serverUrl })
  await client.connect('https://app.example', { code: link }, 'phone')
  expect(fetcher).toHaveBeenCalledWith(
    'https://notes.example/api/pair/claim',
    expect.objectContaining({
      body: JSON.stringify({ deviceName: 'phone', platform: 'web', code: 'A7K9M2' }),
    }),
  )
  expect((await db.read()).credentials).toEqual(credentials)
})
it('applies incoming WebSocket operations to the subscribed view and durable notebook without focus or refresh', async () => {
  vi.stubGlobal('WebSocket', Socket)
  const db = new Notebook(uid())
  await db.init(false)
  await db.connect(credentials)
  client = new SyncClient(db)
  await client.start()
  const i = { ...newItem('from desktop'), version: 1 }
  const updated = new Promise<void>((resolve) => {
    const off = client!.subscribe(() => {
      if (client!.get().items.some((item) => item.id === i.id)) {
        off()
        resolve()
      }
    })
  })
  Socket.last.deliver({ type: 'hello', workspaceId: 'work', seq: 1, connectedDevices: ['phone', 'desk'] })
  Socket.last.deliver({
    type: 'ops',
    seq: 1,
    ops: [{ op: 'upsert_item', seq: 1, entity: i }],
    originDeviceId: 'desk',
  })
  await updated
  expect(client.get().items[0].content).toBe('from desktop')
  expect((await db.read()).lastSeq).toBe(1)
  expect(Socket.last.sent.map((s) => JSON.parse(s))).toContainEqual({ type: 'catchup', since: 0 })
})
it('keeps edited samples and local uploads on first connection while excluding untouched examples', async () => {
  const db = new Notebook(uid())
  await db.init(true)
  const sample = (await db.read()).items.find((i) => !i.stackId && i.type === 'text')!
  const image = newItem('', new File(['bytes'], 'photo.png', { type: 'image/png' }))
  image.meta.blobId = 'local-1'
  await db.change(
    [putItem({ ...sample, content: 'my first note' }), putItem(image)],
    [['local-1', new Blob(['bytes'])]],
  )
  await db.connect(credentials)
  expect((await db.read()).items.map((i) => i.content).sort()).toEqual(['', 'my first note'])
  expect((await db.read()).stacks).toHaveLength(0)
  expect(await db.blob('local-1')).toBeDefined()
})
it('coalesces unsent edits, preserves a sealed retry, and rebases the following edit on its acknowledgement', async () => {
  const db = new Notebook(uid())
  await db.init(false)
  await db.connect(credentials)
  const item = newItem('first')
  await db.change([putItem(item)])
  await db.change([putItem({ ...item, content: 'second' })])
  const batch = (await db.first())!
  const next = await db.preparePush()
  if (next?.kind !== 'push') throw new Error('expected a push batch')
  const sent = next.batch
  await db.change([putItem({ ...item, content: 'third' })])
  expect(await db.first()).toEqual(sent)
  const saved = { ...item, content: 'second', version: 1 }
  const ops = [{ op: 'upsert_item' as const, seq: 1, entity: saved }]
  await db.receive({ mode: 'delta', seq: 1, ops })
  await db.acknowledge(batch.key!, ops, [])
  expect((await db.first())!.mutations).toMatchObject([{ baseVersion: 1, entity: { content: 'third' } }])
  expect((await db.read()).items[0]).toMatchObject({ content: 'third', version: 1 })
})

it('keeps an oversized attachment on this device while sending subsequent notes and its replacement', async () => {
  const db = new Notebook(uid())
  await db.init(false)
  await db.connect(credentials)
  const attachment = {
    ...newItem(''),
    type: 'file' as const,
    meta: { blobId: 'local-big', filename: 'large.bin' },
  }
  const note = newItem('next note')
  await db.change([putItem(attachment), putItem(note)])
  await db.holdBlob('local-big')
  expect((await db.first())?.mutations.map((m) => m.entity.id)).toEqual([note.id])
  expect((await db.read()).items.map((i) => i.id)).toContain(attachment.id)
  expect((await db.read()).held.has(attachment.id)).toBe(true)
  await db.change([putItem({ ...attachment, meta: { blobId: 'local-small', filename: 'small.bin' } })])
  expect((await db.read()).held.has(attachment.id)).toBe(false)
  expect((await db.read()).items.find((i) => i.id === attachment.id)?.meta.filename).toBe('small.bin')
})

it('imports a retried Android share once, including after a notebook restart', async () => {
  const name = uid()
  client = new SyncClient(new Notebook(name))
  await client.start(false)
  await client.capture('Shared from Android', null, undefined, 'batch:0')
  client.stop()
  client = new SyncClient(new Notebook(name))
  await client.start(false)
  await client.capture('Shared from Android', null, undefined, 'batch:0')
  expect(client.get().items.map(item => item.content)).toEqual(['Shared from Android'])
})

const imageFile = () => new File(['original bytes'], 'camera.png', { type: 'image/png' })
it.each(['local', 'pending', 'held', 'confirmed'] as const)('deletes a %s image and preserves unrelated work', async (mode) => {
  const db = new Notebook(uid())
  await db.init(false)
  if (mode !== 'local') await db.connect(credentials)
  const image = newItem('', imageFile())
  const blobId = mode === 'confirmed' ? 'remote-photo' : 'local-photo'
  image.meta.blobId = blobId
  if (mode === 'confirmed') {
    image.version = 4
    await db.receive({ mode: 'full', seq: 4, stacks: [], items: [image] })
  } else {
    await db.change([putItem(image)], [[blobId, imageFile()]])
    if (mode === 'held') await db.holdBlob(blobId)
  }
  const note = newItem('keep this')
  await db.change([putItem(note)])
  await db.change([{ op: 'delete_item', entity: { id: image.id }, baseVersion: image.version }])
  const view = await db.read()
  expect(view.items.map(i => i.id)).toEqual([note.id])
  expect(view.held.size).toBe(0)
  expect(await db.blob(blobId)).toBeUndefined()
  const ops = (await db.first())?.mutations ?? []
  expect(ops).toEqual(mode === 'local' ? [] : [
    putItem(note),
    ...(mode === 'confirmed' ? [{ op: 'delete_item', entity: { id: image.id }, baseVersion: 4 }] : []),
  ])
})
it.each([200, 413])('deletes during an image upload that later returns HTTP %i', async (status) => {
  vi.stubGlobal('WebSocket', Socket)
  const clone = structuredClone
  vi.stubGlobal('structuredClone', (value: unknown) => value instanceof Blob ? value.slice(0, value.size, value.type) : clone(value))
  let finishUpload!: (response: Response) => void
  const upload = new Promise<Response>(resolve => { finishUpload = resolve })
  const pushes: string[] = []
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    if (_url.endsWith('/api/blobs')) return upload
    const { mutations } = JSON.parse(String(init.body))
    const appliedOps = mutations.map((m: { op: string; entity: { id: string } }) => {
      pushes.push(m.entity.id)
      return { op: m.op, seq: pushes.length, entity: { ...m.entity, version: 1 } }
    })
    return Response.json({ seq: pushes.length, appliedOps, conflicts: [] })
  })
  vi.stubGlobal('fetch', fetcher)
  const db = new Notebook(uid())
  await db.init(false)
  await db.connect(credentials)
  client = new SyncClient(db)
  await client.start(false)
  const id = await client.capture(imageFile())
  const blobId = client.get().items[0].meta.blobId!
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
  await client.change([{ op: 'delete_item', entity: { id }, baseVersion: 0 }])
  expect(client.get().items).toEqual([])
  const note = await client.capture('next note')
  finishUpload(Response.json({ blobId: 'remote-photo' }, { status }))
  await vi.waitFor(() => expect(client!.get().pending).toBe(0))
  expect(client.get().items.map(i => i.id)).toEqual([note])
  expect(client.get().error).toBe('')
  expect(pushes).toEqual([note])
  expect(await db.blob(blobId)).toBeUndefined()
  expect(await db.blob('remote-photo')).toBeUndefined()
})

it('keeps a delete visible across a pending create acknowledgement and retries against its confirmed version', async () => {
  const db = new Notebook(uid())
  await db.init(false)
  await db.connect(credentials)
  const item = newItem('', imageFile())
  item.meta.blobId = 'remote-photo'
  await db.change([putItem(item)], [['remote-photo', imageFile()]])
  const create = await db.preparePush()
  if (create?.kind !== 'push') throw new Error('expected a create batch')
  const del = { op: 'delete_item' as const, entity: { id: item.id }, baseVersion: 0 }
  await db.change([del])
  expect((await db.read()).items).toEqual([])
  expect(await db.preparePush()).toEqual(create)
  const confirmed = { ...item, version: 1 }
  const created = [{ op: 'upsert_item' as const, seq: 1, entity: confirmed }]
  await db.receive({ mode: 'delta', seq: 1, ops: created })
  expect((await db.read()).items).toEqual([])
  await db.acknowledge(create.batch.key!, created, [])
  const deletion = await db.preparePush()
  if (deletion?.kind !== 'push') throw new Error('expected a delete batch')
  expect(deletion.batch.mutations).toEqual([{ ...del, baseVersion: 1 }])
  const deleted = [{ op: 'delete_item' as const, seq: 2, entity: { ...confirmed, deletedAt: 2, version: 2 } }]
  await db.receive({ mode: 'delta', seq: 2, ops: deleted })
  await db.acknowledge(deletion.batch.key!, deleted, [])
  expect(await new Notebook(db.name).read()).toMatchObject({ items: [], pending: 0 })
  expect(await db.blob('remote-photo')).toBeUndefined()
})

it('cancels a held image and its earlier pending edit while retaining a shared original', async () => {
  const db = new Notebook(uid())
  await db.init(false)
  await db.connect(credentials)
  const image = newItem('', imageFile())
  image.meta.blobId = 'local-shared'
  const sibling = { ...image, id: uid() }
  await db.change([putItem(image), putItem(sibling)], [['local-shared', imageFile()]])
  const large = { ...image, title: 'x'.repeat(510_000), meta: { ...image.meta, blobId: 'local-held' } }
  await db.change([putItem(large)], [['local-held', imageFile()]])
  expect((await db.read()).held.has(image.id)).toBe(true)
  await db.change([{ op: 'delete_item', entity: { id: image.id }, baseVersion: 0 }])
  expect((await db.first())?.mutations).toEqual([putItem(sibling)])
  expect((await db.read()).items).toEqual([sibling])
  expect(await db.blob('local-shared')).toBeDefined()
  expect(await db.blob('local-held')).toBeUndefined()
})

it('deletes the local conflict copy when a concurrent push preserved the peer’s revision', async () => {
  const db = new Notebook(uid())
  await db.init(false)
  await db.connect(credentials)
  const local = { ...newItem('<html>local</html>'), version: 1 }
  const peer = { ...local, content: '<html>peer</html>', version: 2 }
  await db.receive({ mode: 'full', seq: 2, items: [peer], stacks: [] })
  await db.change([putItem(local)])
  const sent = await db.preparePush()
  if (sent?.kind !== 'push') throw new Error('expected a push batch')
  await db.change([{ op: 'delete_item', entity: { id: local.id }, baseVersion: 1 }])
  const copy = { ...local, id: uid(), meta: { conflictOf: local.id } }
  const ops = [peer, copy].map((entity, i) => ({ op: 'upsert_item' as const, seq: 3 + i, entity }))
  await db.receive({ mode: 'delta', seq: 4, ops })
  await db.acknowledge(sent.batch.key!, ops, [copy])
  expect((await db.read()).items).toEqual([peer])
  expect((await db.first())?.mutations).toEqual([{ op: 'delete_item', baseVersion: 1, entity: { id: copy.id } }])
})

for (const mode of ['separate', 'card'] as const) {
  for (const text of ['  ', '旅行']) {
    it.each([
      [1, 0], [2, 0], [0, 1], [0, 2], [1, 1],
    ])(mode + ' with ' + (text.trim() || 'no text') + ' syncs %i images and %i files', async (images, documents) => {
      const phone = new Notebook(uid()), desktop = new Notebook(uid())
      await phone.connect(credentials)
      // Drive the upload queue explicitly, without starting the background transport.
      client = new SyncClient(phone)
      const photos = Array.from({ length: images }, (_, i) => new File(['png'], i + '.png', { type: 'image/png' }))
      const pdfs = Array.from({ length: documents }, (_, i) => new File(['file'], i + '.pdf', { type: 'application/pdf' }))
      const files = [...photos, ...pdfs]
      await client.captureRich({ text, files, mode })
      for (const file of files) {
        const next = await phone.preparePush()
        if (next?.kind !== 'upload') throw new Error('missing upload for ' + file.name)
        await phone.uploaded(next.id, 'remote-' + file.name.replace('.', '-'))
      }
      const push = await phone.preparePush()
      if (push?.kind !== 'push') throw new Error('expected a single complete batch')
      const ops = push.batch.mutations.map((mutation, i) => {
        if (mutation.op !== 'upsert_item' && mutation.op !== 'upsert_stack') throw new Error('unexpected deletion')
        return { ...mutation, seq: i + 1 }
      })
      await desktop.receive({ mode: 'delta', seq: ops.length, ops })
      const { items, stacks } = await desktop.read()
      const inline = mode === 'card' ? photos.map((f, i) => '![' + f.name + '](quire-blob://remote-' + i + '-png)') : []
      const note = [text.trim(), ...inline].filter(Boolean).join('\n\n')
      const originals = mode === 'card' ? pdfs : files
      expect(items.filter(i => i.type === 'text').map(i => i.content)).toEqual(note ? [note] : [])
      expect(items).toHaveLength(originals.length + Number(!!note))
      for (const file of originals) {
        expect(items.find(i => i.meta.filename === file.name)).toMatchObject({
          type: photos.includes(file) ? 'image' : 'file', content: '',
          meta: { blobId: 'remote-' + file.name.replace('.', '-'), mimeType: file.type, sizeBytes: file.size },
        })
      }
      expect(stacks).toHaveLength(mode === 'card' && items.length > 1 ? 1 : 0)
      expect(items.every(i => i.stackId === (stacks[0]?.id ?? null))).toBe(true)
    })
  }
}

it('uploads two embedded originals, delivers one text card, and caches both originals on a second device', async () => {
  vi.stubGlobal('WebSocket', Socket)
  const clone = structuredClone
  vi.stubGlobal('structuredClone', (value: unknown) => value instanceof Blob ? value.slice(0, value.size, value.type) : clone(value))
  const a = new Notebook(uid()), b = new Notebook(uid())
  await a.connect(credentials)
  await b.connect(credentials)
  const peer = new SyncClient(b)
  await peer.start(false)
  const peerSocket = Socket.last
  client = new SyncClient(a)
  await client.start(false)
  const uploads: Blob[] = []
  const downloads: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/api/blobs')) {
      uploads.push(init.body as Blob)
      return Response.json({ blobId: 'remote-' + uploads.length })
    }
    if (url.endsWith('/api/sync/push')) {
      const { mutations } = JSON.parse(String(init.body))
      const entity: QuireItem = { ...mutations[0].entity, version: 1 }
      const result = { seq: 1, appliedOps: [{ op: 'upsert_item' as const, entity, seq: 1 }], conflicts: [] }
      peerSocket.deliver({ type: 'ops', originDeviceId: 'desk', ops: result.appliedOps, seq: 1 })
      return Response.json(result)
    }
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer dev-token')
    downloads.push(url)
    return new Response('downloaded', { headers: { 'content-type': 'image/png' } })
  })
  try {
    await client.captureRich({ text: '## 旅行', files: [imageFile(), imageFile()], mode: 'card' })
    await vi.waitFor(() => expect(peer.get().items).toHaveLength(1))
    expect(uploads.map(b => b.size)).toEqual([14, 14])
    const [item] = peer.get().items
    expect(item.type).toBe('text')
    expect(item.content).toBe('## 旅行\n\n![camera.png](quire-blob://remote-1)\n\n![camera.png](quire-blob://remote-2)')
    for (const id of extractQuireBlobIds(item.content)) {
      expect((await peer.blobById(id)).type).toBe('image/png')
      expect(await b.blob(id)).toBeDefined()
      await peer.blobById(id)
    }
    expect(downloads).toEqual(['remote-1', 'remote-2'].map(id => credentials.serverUrl + '/api/blobs/' + id))
  } finally {
    peer.stop()
  }
})

it('holds only the item containing an oversized embedded image and resumes when that image is removed', async () => {
  const db = new Notebook(uid())
  await db.connect(credentials)
  const item = newItem('![a](quire-blob://local-a)\n\n![b](quire-blob://local-b)')
  const other = newItem('send this')
  await db.change([putItem(item), putItem(other)], [['local-a', imageFile()], ['local-b', imageFile()]])
  await db.holdBlob('local-a')
  expect((await db.first())?.mutations).toEqual([putItem(other)])
  await db.change([putItem({ ...item, content: item.content + '\n\nmore text' })])
  expect((await db.read()).held.has(item.id)).toBe(true)
  await db.change([putItem({ ...item, content: '![b](quire-blob://local-b)' })])
  expect((await db.read()).held.size).toBe(0)
  expect(await db.preparePush()).toMatchObject({ kind: 'upload', id: 'local-b' })
  await db.uploaded('local-b', 'remote-b')
  // A still-focused editor can save its pre-upload URI again.
  await db.change([putItem({ ...item, content: 'edited ![b](quire-blob://local-b)' })])
  expect((await db.read()).items.find(i => i.id === item.id)?.content).toBe('edited ![b](quire-blob://remote-b)')
  expect(await db.preparePush()).toMatchObject({ kind: 'push' })
})

it('groups a rich note and other attachments atomically and appends to an existing stack', async () => {
  client = new SyncClient(new Notebook(uid()))
  await client.start(false)
  const pdf = new File(['pdf'], '地图.pdf', { type: 'application/pdf' })
  await client.captureRich({ text: '旅行', files: [pdf, imageFile()], mode: 'card' })
  const { items, stacks } = client.get()
  expect(stacks.map(s => s.title)).toEqual(['旅行'])
  expect(items.every(i => i.stackId === stacks[0].id)).toBe(true)
  expect(items.find(i => i.orderIndex === 0)?.type).toBe('text')
  expect(items.find(i => i.orderIndex === 1)?.type).toBe('file')
  await client.captureRich({ text: '', files: [imageFile()], mode: 'card', stackId: stacks[0].id })
  expect(client.get().stacks).toHaveLength(1)
  expect(client.get().items.find(i => i.orderIndex === 2)).toMatchObject({ type: 'text', stackId: stacks[0].id })
})

it('retains staged images when the draft ends inside a Markdown fence', async () => {
  client = new SyncClient(new Notebook(uid()))
  await client.start(false)
  await client.captureRich({ text: '示例\n\n~~~js\n1 + 1', files: [imageFile()], mode: 'card' })
  const [card] = client.get().items
  expect(card.content).toContain('示例\n\n~~~js\n1 + 1')
  expect(extractQuireBlobIds(card.content)).toHaveLength(1)
})
