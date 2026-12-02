# Phase 2 verification

Verified on December 2, 2026 with Node 24.22.1, pnpm 12.15.0 and Chrome 158.0.8127.89. The Node server and the local Cloudflare Workers runtime both served the production frontend. The browser test compares the response body at the origin with the built HTML file. The shared protocol suite also requests the emitted JavaScript and PWA manifest from each backend.

## Reproduce

Run from the repository root. The browser suites launch isolated storage, two Chromium contexts and temporary servers. Set `CHROME_BIN` to a Chrome or Chromium executable when auto-discovery is unavailable.

```sh
pnpm install --offline --frozen-lockfile  # use pnpm install --frozen-lockfile on a fresh machine
pnpm -r typecheck
pnpm exec tsc -p tests/tsconfig.json
pnpm -r build
pnpm -r test
pnpm --filter @quire/app test:live
pnpm --filter @quire/app test:live cloudflare
```

The frozen dependency install, both TypeScript commands, recursive build, recursive tests and both browser suites exited with status 0. The Cloudflare build ran Wrangler in dry-run mode.

| Package | Vitest cases passed |
| --- | ---: |
| shared | 39 |
| app | 10 |
| server-node | 14 |
| server-cloudflare | 13 |
| Total | 76 |

## Two-device observations

- A created a public workspace and displayed a QR code. Its copied web link contained the same six-character code. B opened the PWA at a second origin, accepted the proposed server and code, and joined. Both clients showed two live devices. A note and a Unicode-named attachment created before connecting arrived on B. Untouched samples stayed out of the workspace.
- B displayed five new notes, an inline edit, a new stack, a reordered block list and an appended block while its main frame recorded zero navigations. A server snapshot confirmed that reordering preserved the stack’s sort timestamp and appending increased it.
- A focused editor retained its text while B changed the same note. Choosing to keep the draft created a marked copy on B alongside the remote revision. Component tests also checked the cursor offset and the load-latest action.
- B reloaded with its browser context offline, reopened the cached workspace, created a note, and delivered it to A after network access returned. Revoking B disconnected it. Creating another workspace on A and returning to the original preserved the original content.
- The suites exercised HTML and URL paste, the metadata request, text/Markdown/rich clipboard output, sandboxed H5 interaction and mobile preview, file replacement, PNG clipboard output, byte-for-byte image export, native browser drag into a pinned stack, and removing a block. An oversized upload stayed available locally while the next note synced. Replacing it with a smaller file delivered the replacement to B.
- The UI checks covered persisted dark/light selection, 360 px and 440 px widths, and composition-event handling. Physical keyboard IME behavior, native Tauri packaging, and production Cloudflare deployment were outside these runs.

### WebSocket receipt to visible content

The receiving browser measured its monotonic clock at an incoming operations frame and at a DOM mutation displaying the exact note. Each row contains five sequential creations on loopback. These samples exclude typing, editor debounce, and travel time before the frame reaches the receiving browser.

| Runtime | Five samples in ms | Median |
| --- | --- | ---: |
| node | 4.5, 3.6, 3.7, 3.5, 3.6 | 3.6 ms |
| cloudflare | 5.2, 3.9, 3.9, 3.9, 3.9 | 3.9 ms |

## Implementation choices

The frontend reuses the shared stream ordering, mutation types, pairing format and Markdown exporters. The app stores confirmed entities and pending mutations separately in IndexedDB. Sealed pushes keep their request ID across retries. Local starter content is tracked separately so editing a sample preserves it on connection. Content exceeding the server limit stays available on the originating device.

The standalone PWA uses explicit bearer authentication across origins. Reproducing the preflight failure returned HTTP 401 before the shared API accepted OPTIONS. The Workers runtime returned HTTP 307 for `/index.html`. Caching the canonical root fixed offline navigation there. The Markdown round-trip test also caught an extra trailing paragraph after a fenced block, which was resolved in the editor configuration.

The Laziness Protocol guided reuse of the shared library. Fix Root Causes guided the changes to the API preflight response, cached navigation URL and editor configuration. Test Behavior, Not Implementation guided the cursor, clipboard and sort-order assertions. Prove It Works guided the two isolated browser sessions on each backend.

## Changed files

The following 37 paths are the maintained application, backend, build, documentation and test files created or modified in this phase.

```text
Dockerfile
README.md
docs/PHASE2-VERIFICATION.md
packages/app/index.html
packages/app/package.json
packages/app/public/icon-192.png
packages/app/public/icon-512.png
packages/app/public/icon.svg
packages/app/public/manifest.webmanifest
packages/app/src/App.tsx
packages/app/src/components/Cards.tsx
packages/app/src/components/Composer.tsx
packages/app/src/components/ConnectModal.tsx
packages/app/src/components/MarkdownEditor.tsx
packages/app/src/components/Modal.tsx
packages/app/src/main.tsx
packages/app/src/platform/bridge.ts
packages/app/src/store/db.ts
packages/app/src/store/model.ts
packages/app/src/store/starter.ts
packages/app/src/styles.css
packages/app/src/sync/api.ts
packages/app/src/sync/syncClient.ts
packages/app/test/editor.test.tsx
packages/app/test/live.mjs
packages/app/test/sync.test.ts
packages/app/tsconfig.json
packages/app/vite.config.ts
packages/server-cloudflare/package.json
packages/server-cloudflare/src/index.ts
packages/server-cloudflare/wrangler.toml
packages/shared/src/content.ts
packages/shared/src/server/router.ts
pnpm-lock.yaml
tests/protocol.ts
tests/tsconfig.json
wrangler.toml
```

The generated frontend served in both verification runs contained these files.

```text
packages/app/dist/assets/editor-jkAKlva0.js
packages/app/dist/assets/index-BgkUBvuc.js
packages/app/dist/assets/index-SYCXU-QJ.css
packages/app/dist/assets/react-BBzjLmxW.js
packages/app/dist/assets/rolldown-runtime-BLXQ4ufn.js
packages/app/dist/icon-192.png
packages/app/dist/icon-512.png
packages/app/dist/icon.svg
packages/app/dist/index.html
packages/app/dist/manifest.webmanifest
packages/app/dist/sw.js
```
