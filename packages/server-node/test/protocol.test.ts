import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createQuireServer } from '../src/server.js'
import { protocol } from '../../../tests/protocol.js'

protocol('node', async allowPublic => {
  const dir = await mkdtemp(join(tmpdir(), 'quire-node-'))
  const server = createQuireServer({ QUIRE_DATA_DIR: dir, QUIRE_ACCESS_KEY: 'test-key',
    QUIRE_MAX_BLOB_BYTES: '1024', QUIRE_ALLOW_PUBLIC_WORKSPACES: String(allowPublic) })
  await new Promise<void>(done => server.http.listen(0, '127.0.0.1', done))
  return { url: 'http://127.0.0.1:' + (server.http.address() as AddressInfo).port,
    async execute(sql, ...values) {
      const db = new DatabaseSync(join(dir, 'quire.sqlite'))
      try { db.prepare(sql).run(...values) } finally { db.close() }
    },
    async close() { await server.close(); await rm(dir, { recursive: true }) } }
})
