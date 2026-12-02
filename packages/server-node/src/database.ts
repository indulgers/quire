import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import type { Database, Row } from '@quire/shared/server'

export function openDatabase(path: string) {
  const sqlite = new DatabaseSync(path)
  sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;')
  sqlite.exec(readFileSync(new URL('../../server-cloudflare/migrations/0001_init.sql', import.meta.url), 'utf8'))
  const db: Database = { async batch(statements) {
    sqlite.exec('BEGIN')
    try {
      const rows = statements.map(([sql, ...params]) => sqlite.prepare(sql).all(...params) as Row[])
      sqlite.exec('COMMIT')
      return rows
    } catch (err) { sqlite.exec('ROLLBACK'); throw err }
  } }
  return { db, close: () => sqlite.close() }
}
