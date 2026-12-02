import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createQuireServer } from '../src/server.js'

it('retains the generated private key, credentials and op sequence across restarts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'quire-restart-'))
  const start = async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {})
    let server
    try {
      server = createQuireServer({ QUIRE_DATA_DIR: dir })
      const key = (await readFile(join(dir, 'access-key.txt'), 'utf8')).trim()
      expect(log).toHaveBeenCalledWith(expect.stringContaining(key))
    } finally { log.mockRestore() }
    await new Promise<void>(done => server.http.listen(0, '127.0.0.1', done))
    return { url: 'http://127.0.0.1:' + (server.http.address() as AddressInfo).port, close: server.close }
  }
  let server = await start()
  try {
    const file = join(dir, 'access-key.txt')
    const key = (await readFile(file, 'utf8')).trim()
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    const body = { accessKey: key, deviceName: 'Persistent device', platform: 'web' }
    const d = await (await fetch(server.url + '/api/workspaces/bootstrap', { method: 'POST', body: JSON.stringify(body) })).json()
    const headers = { authorization: 'Bearer ' + d.token }
    const stack = { id: 's', title: 'Kept', pinnedAt: null, sortAt: 0, createdAt: 0, updatedAt: 0, version: 0, deletedAt: null }
    const request = { clientOpId: 'cached', mutations: [{ op: 'upsert_stack', baseVersion: 0, entity: stack }] }
    const push = () => fetch(server.url + '/api/sync/push', { method: 'POST', headers, body: JSON.stringify(request) })
    const first = await (await push()).json()
    expect(first.seq).toBe(1)
    await server.close()
    server = await start()
    expect((await readFile(file, 'utf8')).trim()).toBe(key)
    expect(await (await push()).json()).toEqual(first)
    const result = await (await fetch(server.url + '/api/sync/snapshot', { headers })).json()
    expect(result).toMatchObject({ mode: 'full', seq: 1, stacks: [{ id: 's', title: 'Kept', version: 1 }] })
  } finally { await server.close(); await rm(dir, { recursive: true }) }
})
