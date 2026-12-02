import { readFile } from 'node:fs/promises'
import { createTestHarness } from 'wrangler'
import { protocol } from '../../../tests/protocol.js'

protocol('cloudflare', async allowPublic => {
  const server = createTestHarness({ workers: [{ configPath: './wrangler.toml',
    vars: { QUIRE_ALLOW_PUBLIC_WORKSPACES: String(allowPublic), QUIRE_MAX_BLOB_BYTES: '1024' },
    secrets: { QUIRE_ACCESS_KEY: 'test-key' } }] })
  try {
    const { url } = await server.listen()
    const env = await server.getWorker().getEnv()
    const sql = await readFile(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8')
    await env.DB.batch(sql.split(';').map(s => s.trim()).filter(Boolean).map(s => env.DB.prepare(s)))
    return { url: url.origin, close: () => server.close(),
      async execute(sql, ...values) { await env.DB.prepare(sql).bind(...values).run() } }
  } catch (err) { await server.close(); throw err }
})
