# Quire

[简体中文](README.zh-CN.md)

Save an image from your phone and copy it on your Mac. Quire keeps notes, links, interactive HTML pages and files in a local notebook. Pair two devices to sync changes over WebSocket.

## Preview

![Light desktop with a pinned stack, Markdown note and HTML preview](docs/screenshots/desktop-light.png)

[Dark desktop](docs/screenshots/desktop-dark.png) · [Mobile notebook](docs/screenshots/mobile-light.png) · [Pairing and connected devices](docs/screenshots/pair-modal.png)

Open a file card to read Word documents (.docx, .doc, RTF), browse spreadsheet tabs, or read slide text in .pptx files. Quire also previews PDFs, ZIP listings, images, audio, video, and source code. Tables show up to 500 rows and 50 columns. Choose **用系统应用打开** for the original layout or another format. **分享** sends a note, link, or file to another mobile app. Browsers without file sharing download the original.

## Choose your path

| What you need | Get started |
| --- | --- |
| Let your AI Agent deploy it for you | Point Claude Code, Codex, Cursor, or Antigravity at [skills/quire-deploy](skills/quire-deploy/SKILL.md) or copy a prompt from [Agent Deploy Prompts](docs/AGENT-DEPLOY-PROMPTS.md) (supports Cloudflare, GCP, Aliyun, Tencent Cloud & any Linux VPS). |
| One device, no sync server | Open a Quire web address, write a note and press Enter. IndexedDB keeps it in this browser. Install the PWA for offline use. |
| A personal cloud without a VPS | Click [**Deploy to Cloudflare**](https://deploy.workers.cloudflare.com/?url=https://github.com/indulgers/quire) (or use the link in [GitHub Releases](https://github.com/indulgers/quire/releases/latest)). The Worker runs in your Cloudflare account. |
| Your own VPS or NAS | Run `docker compose up -d` from the checkout. Keep files on disk or use Aliyun OSS, Tencent COS or R2. |

## Use the web app locally

Open the Quire URL your host shares with you. **本地模式** in the header means you can start writing. Install from your browser menu over HTTPS or localhost. After the first load, reopen the same address in the same browser profile to work offline. Clearing site data removes that profile's local notebook.

If you have no hosted URL, download `Quire-web.zip` from a release, unzip it and run `python3 -m http.server 8080 --bind 127.0.0.1` in the extracted directory. Open [Quire on localhost](http://localhost:8080). This only serves static files. You can also place the extracted files at the root of an HTTPS site.

## Deploy a free personal cloud

1. Enable R2 in your Cloudflare account. Open **Deploy to Cloudflare** in the release notes, connect GitHub or GitLab and choose your repository and Worker names.
2. Use the repository root. Set the build command to `pnpm build` and the deploy command to `pnpm run deploy`. Keep the bindings named `DB`, `BLOBS` and `HUB`. D1 stores cards, R2 stores attachments and a Durable Object pushes edits to connected devices.
3. In your Worker's **Settings → Variables and Secrets**, add a Secret named `QUIRE_ACCESS_KEY`. Choose a random value, save and deploy. Keep it for the first device.
4. Open the HTTPS URL shown by Cloudflare. Click **本地模式**, enter the access key and select **初始化私有工作区**. The header changes to **Live**.

R2 Standard includes **10 GB-month of storage per month**. Requests, Workers, D1 and Durable Objects have separate quotas. [Deploy to Cloudflare](https://developers.cloudflare.com/workers/platform/deploy-buttons/) · [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

For a published fork, generate a one-click deployment link from its clone and open the printed URL.

```sh
repo=$(git remote get-url origin | sed -E 's|^git@([^:]+):|https://\1/|; s|\.git$||')
printf 'https://deploy.workers.cloudflare.com/?url=%s\n' "$repo"
```

For a CLI deployment, use Node 24.12 or later in the 24.x line. Run these commands at the repository root. Skip creation for existing resources. If their names differ, edit the root `wrangler.toml`. Wrangler resolves D1 by name or uses the `database_id` printed by the creation command. Enter your private bootstrap key at the final prompt.

```sh
npm install --global pnpm@12.15.0
pnpm install --frozen-lockfile
pnpm build
cf() { pnpm --filter @quire/server-cloudflare exec wrangler "$@" --config ../../wrangler.toml; }
cf login
cf d1 create quire --no-update-config
cf r2 bucket create quire-blobs --no-update-config
pnpm run deploy
cf secret put QUIRE_ACCESS_KEY
```

## The 10-second pairing walkthrough

On your first device, click **Live → 配对新设备**. Scan the QR code with the second device's camera, or enter the same HTTPS server address and the six-character code in Quire. Select **加入工作区**. You can also share a web link or open the `quire://connect?…` link with an installed app. The code works once and expires after five minutes. When the header shows **Live · 2 台设备**, write a note on either device and watch it appear on the other.

Each device receives its own revocable token. Pairing needs no Google Cloud OAuth account, SHA-1 fingerprint or JSON credential file.

## Install Quire on your devices

Download the build for your device and compare its SHA-256 with `SHA256SUMS.txt`. [GitHub Releases](https://github.com/indulgers/quire/releases/latest)

- **Mac**. Open `Quire-macOS.dmg` and drag Quire to Applications. The Universal build supports Intel and Apple silicon. **Control + Option + V** or a click on the menu bar icon toggles the panel. Right-click the icon for search and quit. The panel hides when it loses focus and stays open during dialogs, file selection and fullscreen previews. Community builds are ad-hoc signed and lack Apple notarization.
- **Windows x64**. Run `Quire-Windows-x64-setup.exe` (NSIS) or install `Quire-Windows-x64.msi`. Use **Ctrl + Alt + V** to toggle the panel. The system tray menu offers search and quit. Opening a `quire://connect` link brings the running window forward.
- **Linux x64**. Install `Quire-Linux-x64.deb` or run `chmod +x Quire-Linux-x64.AppImage` and launch it. Open the tray menu to show the panel, search or quit. **Ctrl + Alt + V** toggles the panel on supported desktops. Tray and global shortcut support depend on your desktop environment and session. Launch the AppImage once to register `quire://` pairing links.
- **Android**. Install `Quire-Android.apk`. In your browser, gallery or file manager, choose **Share → Quire**. The toast **已存入 Quire** confirms the phone has saved the share. Quire returns you to the sending app. A running notebook imports it when active. If Quire was closed, opening it imports and syncs the queue. When the release notes identify a temporary signing key, sync before uninstalling for a later release.

### iPhone

**Use Safari and Shortcuts without sideloading.** Open your Quire HTTPS address in Safari, choose **Share → Add to Home Screen**, then open Quire from the Home Screen and pair it. To save from the share sheet:

1. In Quire, open **Live → 配对新设备 → iPhone 快捷指令 / API 入库**. Generate a dedicated token and copy the endpoint and Bearer header value.
2. Create a shortcut named **Save to Quire**. Enable **Show in Share Sheet** and accept Text, URLs, Images and Files.
3. Add **Get Contents of URL**, enter the endpoint and choose **POST**. Add an `Authorization` header containing the copied `Bearer …` value. Choose **Form** for the request body.
4. For text and URLs, add a Text field named `text`. For images and files, use a File field named `file`. Set the value to **Shortcut Input**. To handle both in one shortcut, branch on the input type and use the matching request. For multiple shares, repeat for each input.

The shortcut needs a connection to your server. A successful request returns HTTP 201 and the new card appears on paired devices. The token has workspace device permissions. Revoke **iPhone 快捷指令** in the device list to disable it independently.

**Install the native app.** Download `Quire-iOS-unsigned.ipa`. Sign and install it with AltStore, SideStore or Sideloadly using your own Apple account. To self-sign from source, open the generated iOS project in Xcode, select your signing team and run it on your iPhone. Use the same shortcut for share-sheet intake.

### Send a card from the command line

Set `QUIRE_URL` to your server address and `QUIRE_TOKEN` to the token without its `Bearer ` prefix. Each request creates one card.

```sh
curl -f "$QUIRE_URL/api/intake" -H "Authorization: Bearer $QUIRE_TOKEN" \
  -H 'Content-Type: application/json' -d '{"url":"https://example.org","title":"Reference"}'
curl -f "$QUIRE_URL/api/intake" -H "Authorization: Bearer $QUIRE_TOKEN" -F 'file=@photo.jpg'
```

## Run on a VPS or NAS

From a checkout on a host with Docker Compose, run the following. The first launch builds the image.

```sh
docker compose up -d
docker compose logs quire
```

Open [Quire on localhost](http://localhost:8787). Use the private key from the first startup logs to initialize your workspace. The named volume holds SQLite, local attachments and the generated key. To change configuration, run `cp .env.example .env`, edit the values and repeat `docker compose up -d`. Set `QUIRE_PUBLIC_URL` to the HTTPS origin both devices can reach.

For a private object store, copy the shared settings and one provider block into `.env`. Replace the example region, bucket name and credentials. Migrate existing blobs before switching drivers. Back up the SQLite volume and its object store together.

```dotenv
QUIRE_STORAGE_DRIVER=s3
QUIRE_S3_ACCESS_KEY_ID=your-access-key-id
QUIRE_S3_SECRET_ACCESS_KEY=your-secret-key
```

**Aliyun OSS · Singapore**

```dotenv
QUIRE_S3_ENDPOINT=https://s3.oss-ap-southeast-1.aliyuncs.com
QUIRE_S3_REGION=ap-southeast-1
QUIRE_S3_BUCKET=your-quire-bucket
QUIRE_S3_FORCE_PATH_STYLE=false
```

**Tencent COS · Guangzhou**

```dotenv
QUIRE_S3_ENDPOINT=https://cos.ap-guangzhou.myqcloud.com
QUIRE_S3_REGION=ap-guangzhou
QUIRE_S3_BUCKET=your-quire-bucket-1250000000
QUIRE_S3_FORCE_PATH_STYLE=false
```

**Cloudflare R2**

```dotenv
QUIRE_S3_ENDPOINT=https://YOUR_ACCOUNT_ID.r2.cloudflarestorage.com
QUIRE_S3_REGION=auto
QUIRE_S3_BUCKET=quire-blobs
QUIRE_S3_FORCE_PATH_STYLE=true
```

[Aliyun OSS and the AWS SDK](https://www.alibabacloud.com/help/en/oss/developer-reference/use-aws-sdks-to-access-oss) · [Tencent COS and the AWS SDK](https://intl.cloud.tencent.com/document/product/436/32537?lang=en) · [R2 S3 endpoints](https://developers.cloudflare.com/r2/api/s3/api/)

### Use Caddy for automatic HTTPS

Point your DNS record to the host and allow inbound TCP ports 80 and 443. When Caddy runs on the Docker host, set the following in Quire's `.env`. Replace the example domain.

```dotenv
QUIRE_BIND_ADDRESS=127.0.0.1
QUIRE_PUBLIC_URL=https://quire.example.com
```

Add this site to your host's Caddyfile. Run `docker compose up -d` and reload Caddy. Caddy obtains and renews the certificate and proxies WebSocket connections. [Caddyfile example](Caddyfile.example) · [Automatic HTTPS](https://caddyserver.com/docs/automatic-https)

```caddy
quire.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

[Source builds and tests](CONTRIBUTING.md) · [Product and sync protocol](docs/ARCHITECTURE.md) · [Report a security issue](SECURITY.md)

## Client protocol

In private mode, bootstrapping with the key and no workspace name attaches a device to the default workspace. A supplied workspace name creates a new workspace. Public mode always creates a fresh workspace.

Send device credentials as `Authorization: Bearer <token>`. Only the blob download and WebSocket endpoints accept the token in the query. `GET /api/devices` returns a `devices` array. `DELETE /api/devices/:deviceId` returns HTTP 204 and disconnects that device's sockets.

A push contains a stable `clientOpId` and up to 100 ordered mutations in a JSON body of up to 512 KiB. Send a complete entity on upsert and an entity with its `id` on delete. Set `baseVersion` to zero for a new entity. The server owns versions, sequence numbers and timestamps. An item must reference a live stack, so create the stack before assigning its members in a batch. A full snapshot includes tombstones. A device retries a pending push with the same operation ID and uses the returned sequence for catchup. Stale deletes return HTTP 409. A conflicting item edit creates a separate item and the response includes that item in `conflicts`.

The operation log is retained by default. A client requesting an unavailable interval receives a full HTTP snapshot or a WebSocket `resync_required`. Blob uploads accept raw bytes or a multipart file, with a default 25 MiB file limit. Downloads stream the original bytes and declare private immutable caching.
