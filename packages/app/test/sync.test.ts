// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import type { WsServerMessage } from '@quire/shared'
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
      body: JSON.stringify({ deviceName: 'phone', platform: 'Web', code: 'A7K9M2' }),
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
  const sent = await db.seal(batch.key!, new Map())
  await db.change([putItem({ ...item, content: 'third' })])
  expect(await db.first()).toEqual(sent)
  const saved = { ...item, content: 'second', version: 1 }
  const ops = [{ op: 'upsert_item' as const, seq: 1, entity: saved }]
  await db.receive({ mode: 'delta', seq: 1, ops })
  await db.acknowledge(batch.key!, ops, [])
  expect((await db.first())!.mutations).toMatchObject([{ baseVersion: 1, entity: { content: 'third' } }])
  expect((await db.read()).items[0].content).toBe('third')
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
