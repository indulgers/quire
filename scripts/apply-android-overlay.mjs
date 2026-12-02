import { copyFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'

const tauri = fileURLToPath(new URL('../packages/app/src-tauri/', import.meta.url))
const overlay = join(tauri, 'android-overlay')
const src = resolve(process.argv[2] || join(tauri, 'gen/android/app/src'))
const java = join(src, 'main/java/app/quire/flow')
for (const file of ['MainActivity.kt', 'ShareIntakeActivity.kt']) await copyFile(join(overlay, file), join(java, file))

// The deep-link plugin edits every activity in the main manifest. Gradle merges the share target afterwards.
for (const variant of ['debug', 'release']) {
  const dir = join(src, variant)
  await mkdir(dir, { recursive: true })
  await copyFile(join(overlay, 'AndroidManifest.xml'), join(dir, 'AndroidManifest.xml'))
}
