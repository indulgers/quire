import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('adds Quire settings once and preserves generated plist values and URL schemes', { skip: process.platform !== 'darwin' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'quire-plist-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const plist = join(dir, 'Info.plist')
  const existing = { CFBundleURLSchemes: ['test'] }
  writeFileSync(plist, JSON.stringify({ CFBundleVersion: '42', CFBundleURLTypes: [existing] }))
  execFileSync('plutil', ['-convert', 'xml1', plist])
  const apply = fileURLToPath(new URL('./apply-ios-overlay.mjs', import.meta.url))
  for (let run = 0; run < 2; run++) execFileSync(process.execPath, [apply, plist])
  const result = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', plist]))
  assert.equal(result.CFBundleDisplayName, 'Quire')
  assert.equal(result.ITSAppUsesNonExemptEncryption, false)
  assert.equal(result.CFBundleVersion, '42')
  assert.deepEqual(result.CFBundleURLTypes.map(entry => entry.CFBundleURLSchemes), [['test'], ['quire']])
  assert.ok(result.NSPhotoLibraryUsageDescription)
  assert.ok(result.NSPhotoLibraryAddUsageDescription)
})
