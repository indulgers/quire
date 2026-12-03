import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [
    tailwindcss(),
    {
      name: 'quire-offline-shell',
      enforce: 'post',
      generateBundle(_, bundle) {
        const files = [
          ...new Set([
            '/',
            '/manifest.webmanifest',
            '/icon.svg',
            '/icon-192.png',
            '/icon-512.png',
            ...Object.keys(bundle).filter(name => !name.startsWith('assets/tauri-')).map((name) => '/' + name),
          ]),
        ]
        const hash = createHash('sha256').update(JSON.stringify(files))
        for (const name of [
          'index.html',
          'public/manifest.webmanifest',
          'public/icon.svg',
          'public/icon-192.png',
          'public/icon-512.png',
        ])
          hash.update(readFileSync(new URL('./' + name, import.meta.url)))
        const version = 'quire-shell-' + hash.digest('hex').slice(0, 16)
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `
const name = ${JSON.stringify(version)}
const files = ${JSON.stringify(files)}
self.addEventListener('install', e => e.waitUntil(caches.open(name).then(c => c.addAll(files)).then(() => self.skipWaiting())))
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('quire-shell-') && k !== name).map(k => caches.delete(k)))).then(() => self.clients.claim())))
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname === '/ws') return
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(() => caches.open(name).then(c => c.match('/'))))
  else if (files.includes(url.pathname)) e.respondWith(caches.open(name).then(async c => (await c.match(e.request)) || fetch(e.request)))
})`,
        })
      },
    },
  ],
  worker: { format: 'es' },
  build: {
    target: 'safari15',
    rolldownOptions: {
      checks: { moduleLevelDirective: false },
      output: {
        codeSplitting: {
          groups: [
            { name: 'tauri', test: /node_modules\/@tauri-apps\// },
            { name: 'editor', test: /@tiptap|prosemirror|marked@/ },
            { name: 'react', test: /node_modules\/(react|react-dom|scheduler)\// },
          ],
        },
      },
    },
  },
})
