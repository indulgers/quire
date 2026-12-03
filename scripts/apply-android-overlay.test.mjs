import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
test('generated Android project grants URI reads for outgoing files and preserves camera capture', async (t) => {
  const src = await mkdtemp(join(tmpdir(), 'quire-android-overlay-'))
  t.after(() => rm(src, { recursive: true, force: true }))
  await mkdir(join(src, 'main/res/xml'), { recursive: true })
  await mkdir(join(src, 'main/java/app/quire/flow'), { recursive: true })
  const manifest = join(src, 'main/AndroidManifest.xml')
  await writeFile(
    manifest,
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application><provider android:name="androidx.core.content.FileProvider" android:authorities="${applicationId}.fileprovider" android:exported="false" android:grantUriPermissions="true"><meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/file_paths"/></provider></application></manifest>',
  )
  for (let i = 0; i < 2; i++) execFileSync(process.execPath, [join(root, 'scripts/apply-android-overlay.mjs'), src])
  const xml = await readFile(manifest, 'utf8')
  assert.equal(xml.match(/<provider\b/g).length, 1)
  assert.match(xml, /android:authorities="\$\{applicationId\}\.fileprovider"/)
  assert.match(xml, /android:exported="false"/)
  assert.match(xml, /android:grantUriPermissions="true"/)
  assert.match(xml, /android:resource="@xml\/quire_file_paths"/)
  const paths = await readFile(join(src, 'main/res/xml/quire_file_paths.xml'), 'utf8')
  assert.match(paths, /<cache-path name="shared" path="quire-share\/"\s*\/>/)
  assert.match(paths, /<external-files-path name="camera" path="Pictures\/"\s*\/>/)
  assert.doesNotMatch(paths, /path="\."|<root-path|<external-path/)
})
test('native filename sanitization preserves original bytes and isolates duplicate filenames', () => {
  const output = execFileSync(
    'cargo',
    [
      'test',
      '--locked',
      '--manifest-path',
      join(root, 'packages/app/src-tauri/Cargo.toml'),
      '--lib',
      'outgoing::tests::stage_originals_privately_with_portable_names',
      '--',
      '--exact',
    ],
    { cwd: root, encoding: 'utf8' },
  )
  assert.match(output, /1 passed/)
})
