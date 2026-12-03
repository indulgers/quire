import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'

const tauri = fileURLToPath(new URL('../packages/app/src-tauri/', import.meta.url))
const overlay = join(tauri, 'android-overlay')
const src = resolve(process.argv[2] || join(tauri, 'gen/android/app/src'))
const java = join(src, 'main/java/app/quire/flow')
for (const file of ['MainActivity.kt', 'ShareIntakeActivity.kt', 'OutgoingPlugin.kt']) await copyFile(join(overlay, file), join(java, file))

// The deep-link plugin edits every activity in the main manifest. Gradle merges the share target afterwards.
for (const variant of ['debug', 'release']) {
  const dir = join(src, variant)
  await mkdir(dir, { recursive: true })
  await copyFile(join(overlay, 'AndroidManifest.xml'), join(dir, 'AndroidManifest.xml'))
}

// Tauri already declares this provider. Scope its roots to outgoing files and Wry camera captures.
const manifest = join(src, 'main/AndroidManifest.xml')
const original = await readFile(manifest, 'utf8')
const provider = /<provider\b[^>]*android:name="androidx\.core\.content\.FileProvider"[^>]*>[\s\S]*?<\/provider>/
if (!provider.test(original)) throw Error('Generated Android FileProvider is missing')
const updated = original.replace(provider, block => block.replace(/android:resource="@xml\/[^"]+"/, 'android:resource="@xml/quire_file_paths"'))
await writeFile(manifest, updated)
await copyFile(join(overlay, 'quire_file_paths.xml'), join(src, 'main/res/xml/quire_file_paths.xml'))
