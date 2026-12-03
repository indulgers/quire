# Quire — Architecture & Product Specification

> **Quire** (折页本) is an open-source, real-time, cross-device personal content stream and formatting workbench for creators, indie developers, and AI workflows.
> Drop Markdown notes, interactive H5/HTML artifacts, links, images, and PDFs from macOS, Windows, Linux, Android, iOS, or the web — edit inline, stack related pieces into theme cards, sync in real time (<300ms via WebSocket), and copy out in the exact format each target platform expects.

---

## 1. Core Product Philosophy & Visual Language

### Differentiator
- **Not a heavy folder-tree workspace** (no Notion/Evernote hierarchy friction).
- **Not a raw-only clipboard relay** (adds inline WYSIWYG Markdown editing, sandboxed H5 preview, theme card stacking, and multi-format publishing output).
- **Zero-OAuth multi-device pairing**: No Google Cloud Console, no SHA-1 fingerprints, no manual JSON drops. Pair any device in 10 seconds with a one-time QR code or 6-character pairing code.

### Visual System ("Warm Paper & Obsidian Ink")
- **Light Theme (Default on Light OS)**:
  - Canvas: `#F6F5F1` (warm editorial paper)
  - Card Surface: `#FFFFFF` with subtle hairline border `rgba(24, 24, 27, 0.08)` and soft lift on hover
  - Elevated / Stack back-card: `#EFECE6`
  - Primary Text: `#18181B`
  - Secondary / Meta Text: `#71717A`
  - Single Semantic Accent: `#C85532` (warm terracotta-vermilion), subtle tint `rgba(200, 85, 50, 0.10)`
  - Status Tokens: Live `#16A34A`, Syncing `#D97706`, Offline/Error `#DC2626`
- **Dark Theme (Obsidian Ink)**:
  - Canvas: `#111113`
  - Card Surface: `#19191D` with hairline `rgba(255, 255, 255, 0.08)`
  - Elevated / Stack back-card: `#212126`
  - Primary Text: `#F4F4F5`
  - Secondary / Meta Text: `#A1A1AA`
  - Accent: `#E6734F`, tint `rgba(230, 115, 79, 0.14)`
- **Typography & Density**:
  - Clean sans-serif UI (`Inter`, `-apple-system`, `"PingFang SC"`, `"Noto Sans SC"`, sans-serif)
  - Monospace (`"JetBrains Mono"`, `ui-monospace`, monospace) for code blocks, pairing codes, and metadata badges
  - Progressive disclosure: action bars stay quiet until card hover/focus on desktop, or stay compact/iconic on mobile.

---

## 2. Data Model (Strictly 2 Core Entities)

### `Item`
```ts
export type ItemType = 'text' | 'link' | 'h5' | 'image' | 'file';

export interface ItemMeta {
  url?: string;
  siteName?: string;
  favicon?: string;
  filename?: string;
  mimeType?: string;
  sizeBytes?: number;
  blobId?: string;
  width?: number;
  height?: number;
  conflictOf?: string;
  sourceDevice?: string;
}

export interface QuireItem {
  id: string;
  type: ItemType;
  title: string;           // Optional / auto-derived for display & search
  content: string;         // Markdown body, URL, HTML source, or caption
  meta: ItemMeta;
  stackId: string | null;  // Single source of truth for stack membership
  orderIndex: number;      // Ordering within a stack
  sortAt: number;          // Epoch ms controlling stream position
  createdAt: number;
  updatedAt: number;
  version: number;         // Monotonic optimistic lock per entity
  deletedAt: number | null;
}
```

### `Stack`
```ts
export interface QuireStack {
  id: string;
  title: string;
  pinnedAt: number | null; // Non-null stays in top pinned section
  sortAt: number;          // Bumped when a new item is appended; stays put on edit/reorder
  createdAt: number;
  updatedAt: number;
  version: number;
  deletedAt: number | null;
}
```

### Sorting & Movement Rules
1. **Pinned Stacks** always render at the top (`pinnedAt` DESC).
2. **Stream entries** (standalone items where `stackId === null`, plus unpinned stacks) sort by `sortAt` DESC.
3. **New item** -> `sortAt = Date.now()` (top below pinned).
4. **Appending an item to an existing stack** -> bumps that stack's `sortAt = Date.now()`.
5. **Editing text, replacing an image/file, renaming, or reordering blocks inside a stack** -> `sortAt` is **preserved** (card stays in place so editing never jumps the list).
6. **Removing an item from a stack** -> sets `stackId = null`; item returns to stream at its own `sortAt`.

---

## 3. Unified Real-Time Sync Protocol (Identical Across Node/Docker & Cloudflare Workers)

### Multi-Workspace & Auth
- Every server supports isolated **Workspaces** (`workspaceId`).
- Mode 1 (Private personal server, default `QUIRE_ALLOW_PUBLIC_WORKSPACES=false`):
  - Uses `QUIRE_ACCESS_KEY` (auto-generated on first boot and printed to stdout if unset) to bootstrap/claim the default workspace or create a workspace.
- Mode 2 (Shared/demo server, `QUIRE_ALLOW_PUBLIC_WORKSPACES=true`):
  - Any user can click **"Create Private Workspace"** to get an isolated `workspaceId` + device token immediately — ideal for letting non-technical users try Quire on a community server before migrating to their own Cloudflare or Docker instance.
- **Device Pairing (Zero-OAuth, 10 Seconds)**:
  - `POST /api/pair/create` (authenticated) -> `{ code: "A7K9M2", expiresAt, deepLink: "quire://connect?...", webLink: "https://.../?pair=..." }` (5-minute TTL, single-use).
  - `POST /api/pair/claim` (public) -> `{ code, deviceName, platform }` -> returns `{ workspaceId, deviceId, token, serverUrl }`.
  - Web & Mac display a scannable **QR code** + 6-character code + copyable pairing link. Mobile scans QR or enters the 6-character code -> connected immediately.

### HTTP REST Endpoints
- `GET /api/health` -> `{ ok: true, engine: 'node' | 'cloudflare', storage: 'local' | 's3' | 'r2', allowPublicWorkspaces: boolean, version: string }`
- `POST /api/workspaces/bootstrap` -> `{ accessKey?, workspaceName?, deviceName, platform }` -> `{ workspaceId, deviceId, token }`
- `POST /api/pair/create` (Bearer token) -> `{ code, expiresAt }`
- `POST /api/pair/claim` -> `{ code, deviceName, platform }` -> `{ workspaceId, deviceId, token }`
- `GET /api/sync/snapshot?since=<seq>` (Bearer token) ->
  - If `since === 0` or missing: `{ mode: 'full', seq, items, stacks }`
  - If `since > 0`: `{ mode: 'delta', seq, ops }` (falls back to `'full'` if `since` is older than op log retention)
- `POST /api/sync/push` (Bearer token) ->
  - Body: `{ clientOpId, mutations: SyncMutation[] }`
  - Each mutation has `{ op: 'upsert_item' | 'delete_item' | 'upsert_stack' | 'delete_stack', entity, baseVersion }`
  - **Conflict Protection**:
    - If `upsert_item` has `baseVersion < current.version` and `entity.content !== current.content` (concurrent text edit):
      - Server keeps existing latest version AND creates a new conflict copy item (`id = newId`, `meta.conflictOf = current.id`, `sortAt = now`) and broadcasts both so **neither device loses work**!
    - Otherwise applies cleanly, increments `version` and workspace `seq`, appends to `ops` log, and broadcasts immediately to all WebSocket clients in that `workspaceId`.
  - Returns: `{ seq, appliedOps, conflicts }`
- `POST /api/intake` requires an `Authorization: Bearer <device-token>` header and creates one card. A dedicated Shortcuts token is a separately revocable workspace device with ordinary device permissions.
  - JSON accepts `text`, `content`, `url` and `title`. The first nonblank field in the order `text`, `content`, `url` supplies the content.
  - Multipart accepts those fields plus one `file`. A supplied file determines the card type. Text fields can caption an image or attachment. HTML files supply the HTML source.
  - Raw bodies use the request Content-Type. Optional headers are `x-quire-mime`, `x-quire-filename` and `x-quire-title`. Raw text is classified as a note, link or HTML. Images and other binary payloads go into the workspace's blob store.
  - Uploads observe `QUIRE_MAX_BLOB_BYTES`. JSON and inline items are limited to 512 KiB. An empty text submission receives 400. An oversized submission receives 413.
  - Success returns **201** `{ ok: true, seq, item }`. The workspace writer commits the blob metadata, item, sequence and op log in one database batch and broadcasts `ops` to its sockets. Node uses its workspace queue. Workers route intake to that workspace's Durable Object.
- `POST /api/blobs` (Bearer token, raw body or multipart + headers `x-quire-filename`, `x-quire-mime`) -> `{ blobId, sizeBytes, mimeType, sha256 }`
- `GET /api/blobs/:blobId` (Bearer token or signed query `?token=...` for `<img>`/PDF iframe) -> streams binary with `Content-Type` and `Cache-Control: private, max-age=31536000, immutable`
- `GET /api/meta/url?url=<encoded>` (Bearer token) -> `{ url, title, siteName, favicon }` (with private-IP / SSRF guard and 4s timeout)

### WebSocket Real-Time Channel (`/ws?token=<token>&deviceId=<deviceId>`)
- Persistent bi-directional socket per connected device.
- **Server -> Client messages**:
  - `{ type: 'hello', seq, workspaceId, connectedDevices }`
  - `{ type: 'ops', seq, ops, originDeviceId }` (pushed immediately after a write through `/api/sync/push` or `/api/intake`)
  - `{ type: 'presence', connectedDevices }`
  - `{ type: 'pong', ts }`
- **Client -> Server messages**:
  - `{ type: 'ping', ts }`
  - `{ type: 'catchup', since: lastSeq }` -> Server replies with `{ type: 'ops', seq, ops }` or `{ type: 'resync_required' }`
- **Client Resilience**:
  - Local IndexedDB stores full snapshot + `lastSeq` + pending offline outbox.
  - Optimistic UI updates immediately on local edit/create.
  - On reconnect, `window.focus`, `document.visibilitychange === 'visible'`, or `online` event -> triggers instant `catchup(lastSeq)` + flushes any pending outbox mutations.
  - **Active Editor Protection**: If a remote `ops` event updates the exact item the user is actively typing in, Quire does not yank their cursor away; it displays an inline banner on that card (`另一端已更新 · [加载最新版] [保留我的版本为副本]`).

---

## 4. Dual Deployment Backends (Same Protocol)

### A. `packages/server-node` (Docker / VPS / NAS / Local LAN + Optional S3/Aliyun OSS)
- Runtime: Node 22+ / TypeScript (`fastify` or `hono` + `ws` + `better-sqlite3` or Node built-in `node:sqlite` / `sql.js` — prefer `better-sqlite3` or `node:sqlite`? Note: Node 24 is installed and has `node:sqlite` built-in, OR `better-sqlite3`; wait: `node:sqlite` has zero native compilation issues across macOS/Linux/Docker alpine! Let's check Node 24's `node:sqlite` or use `better-sqlite3` with clean fallback — actually Node 22.5+/24 built-in `node:sqlite` `DatabaseSync` works with zero C++ toolchain and zero node-gyp failures in Docker & macOS!).
- Blob storage adapter:
  - `QUIRE_STORAGE_DRIVER=local` (default): writes to `./data/blobs/<blobId>`.
  - `QUIRE_STORAGE_DRIVER=s3`: uses `@aws-sdk/client-s3` (or lightweight SigV4 fetch) supporting **Aliyun OSS, Tencent COS, Cloudflare R2, AWS S3, MinIO** via `QUIRE_S3_ENDPOINT`, `QUIRE_S3_REGION`, `QUIRE_S3_BUCKET`, `QUIRE_S3_ACCESS_KEY_ID`, `QUIRE_S3_SECRET_ACCESS_KEY`, `QUIRE_S3_FORCE_PATH_STYLE`.
- Also serves the built `packages/app/dist` static files on the same port (`8787`), so one `docker compose up -d` gives you Web + API + WebSocket + Blob Storage + HTTPS via optional Caddyfile.

### B. `packages/server-cloudflare` (1-Click Free Cloudflare Deploy)
- Cloudflare Workers + **Durable Objects** (WebSocket Hibernation API per workspace for zero-idle-cost real-time push!) + **D1** (SQLite at edge) + **R2** (10GB free blob storage) + Static Assets (serves `packages/app/dist` right from the Worker!).
- Includes `wrangler.toml`, D1 migration SQL (`migrations/0001_init.sql`), and a one-click `Deploy to Cloudflare` README workflow.

---

## 5. Multi-Format Output & Smart Content Detection (`packages/shared`)

- **Auto-Detection on Paste/Drop**:
  1. Image file / clipboard image -> `image`
  2. `.html` / `.htm` file OR pasted text starting with `<!doctype html` / `<html` (or containing `<style>`/`<script>` + HTML tags) -> `h5`
  3. Non-image, non-HTML uploaded file (PDF, ZIP, DOCX, etc.) -> `file`
  4. Single trimmed HTTP/HTTPS URL -> `link`
  5. Everything else -> `text` (Markdown)
- **Format Converters (tested rigorously)**:
  - `markdownToPlainText(md)`: Strips headings `#`, bold/italic `**/*`, links `[text](url)` -> `text (url)` or clean text, list markers to clean bullets, **while preserving `#`, `*`, `_` inside fenced/inline code blocks**, and normalizes clean paragraph line breaks for WeChat / Xiaohongshu / Moments.
  - `markdownToRichHtml(md)`: Converts Markdown to clean semantic HTML (`<h1>`–`<h3>`, `<p>`, `<strong>`, `<em>`, `<ul>`/`<ol>`, `<blockquote>`, `<pre><code>`, `<a href>`) for pasting into WeChat Official Account, Feishu, Notion, Google Docs (writes both `text/html` and `text/plain` to clipboard).
  - `composeStackText(items, format)`: Concatenates text/link items inside a Stack in current `orderIndex` order, separated by blank lines, skipping images/H5/binary files.

---

## 6. Client Applications (`packages/app`)

### Unified Web / PWA + Desktop + Mobile Responsive UI
- Built with **React 19 + Vite + TypeScript + Tailwind CSS v4 + TipTap (ProseMirror) + Lucide Icons + `qrcode`**.
- **Top Bar**: Logo + real-time search (`⌘F` / `/`) + type filter pills + Live Sync Status Pill (opens **Connect & Pair Modal** with QR Code, 6-char code, server URL, and workspace switch) + Theme toggle.
- **Capture Bar**:
  - Desktop: Top of feed; paste text/HTML/links/images (`⌘V`) or drag files anywhere; `Enter` submits, `Shift+Enter` newline, IME `isComposing` safe.
  - Mobile (<768px): Sticky bottom composer above virtual keyboard + attach button.
- **Stream & Cards**:
  - Pinned Stacks shelf at top.
  - Chronological stream below.
  - Inline TipTap WYSIWYG editing directly inside text cards (click to edit, debounced auto-save + blur flush, zero mode switching; fallback textarea option for legacy WebView IME).
  - Multi-select checkboxes / drag-to-stack -> **"叠成主题卡"**.
  - Expanded Stack modal/drawer with drag-and-drop block reordering, inline editing per block, block removal, and quick-append composer.
  - H5 Card: Sandboxed `<iframe sandbox="allow-scripts allow-forms allow-modals">` fullscreen preview modal + Export `.html` + Copy HTML source.
  - Image Card: Thumbnail + Lightbox + Copy Image + Download + Replace.
  - File Card: File icon/size badge + inline PDF/text preview + Download + Replace.
  - First-launch starter items (3 curated examples: Release Note Markdown, Interactive H5 Demo, Stacked Launch Kit) with a subtle dismiss/clear option.

### Tauri 2 Native Shell (`packages/app/src-tauri`)
- **macOS**: Menu bar tray icon + global shortcut (`Ctrl+Option+V`) + floating panel toggle + blur auto-hide (guarded during modals/file pickers/H5 preview) + `quire://` deep link handler.
- **Windows and Linux**: A full-color tray icon and `Ctrl+Alt+V` toggle the panel. The deep-link plugin reads a cold launch URL and the single-instance plugin forwards subsequent launches to the running app. The frontend reads the initial URL after subscribing to events.
- **iPhone**: The Safari PWA respects safe areas and the visual viewport. A share-sheet shortcut posts directly to the paired server. The native app uses the same notebook UI and handles `quire://connect`. The release IPA requires the user's signature.
- **Android**: Kotlin Share Intent bridge (`ACTION_SEND` / `ACTION_SEND_MULTIPLE`) to receive text/links/images/HTML/files silently, show 1s confirmation toast, enqueue local save + background sync, and return to the calling app.
- **Device badges**: New registrations use `windows`, `linux`, `macos`, `ios`, `android` or `web`. Desktop browsers use `web`. The list also displays earlier mixed-case registrations.
- **Release builds**: macOS Universal DMG and app archive, Windows x64 NSIS and MSI installers, Linux x64 AppImage and Debian package, Android APK, unsigned iPhone IPA and static web ZIP. Each platform contributes its file digests to the release checksum manifest.
