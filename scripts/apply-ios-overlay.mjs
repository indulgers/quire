import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = new URL('../packages/app/src-tauri/', import.meta.url)
const target = process.argv[2] || fileURLToPath(new URL('gen/apple/quire_iOS/Info.plist', root))
const overlay = fileURLToPath(new URL('ios-overlay/Info.plist', root))
const read = path => JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', '--', path], { encoding: 'utf8' }))
const generated = read(target)
const { CFBundleURLTypes, ...settings } = read(overlay)
const types = generated.CFBundleURLTypes || []
if (!types.some(type => type.CFBundleURLSchemes?.includes('quire'))) types.push(...CFBundleURLTypes)
for (const [key, value] of Object.entries({ ...settings, CFBundleURLTypes: types })) {
  execFileSync('plutil', ['-replace', key, '-json', JSON.stringify(value), '--', target])
}
