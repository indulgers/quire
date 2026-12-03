---
name: quire-deploy
description: Deploy and verify a self-hosted Quire real-time sync server (HTTP + WebSocket + Web/PWA + Blob Storage) on Cloudflare Workers (Free Tier), Google Cloud (Always Free e2-micro + GCS), or any Linux VPS / NAS (Aliyun ECS, Tencent Lighthouse, Hetzner, DigitalOcean, Vultr) with automatic HTTPS and optional S3/OSS/COS/R2/GCS object storage. Use when a user asks an AI agent to deploy, wire up, or troubleshoot Quire on their own cloud or server.
---

# Quire Deployment Skill

Deploy [Quire](https://github.com/indulgers/quire) so the user gets a working HTTPS URL, real-time WebSocket sync (`wss://`), persistent storage, and a 10-second QR pairing path for Mac, Android, and Web — with zero Google OAuth setup.

## Non-Negotiable Safety & Cost Guardrails

1. **Never ask for passwords or long-lived cloud keys in chat.** Use official interactive browser login (`wrangler login`, `gcloud auth login`) or existing SSH keys.
2. **Never print secrets to stdout or chat logs.** Write `QUIRE_ACCESS_KEY` and any S3/OSS/COS/GCS HMAC secrets directly into `chmod 600` files (`/opt/quire/.env` on the server, and `~/.config/quire/<provider>-instance.txt` locally for the URL + `ACCESS_KEY`), then delete any temporary secret files immediately.
3. **Disclose real billing traps BEFORE creating resources:**
   - **Cloudflare Free Tier**: 10 GB R2 ($0 egress), 500 MB D1/db, 100k req/day Workers + SQLite Durable Objects (`new_sqlite_classes`). Requires a payment method on file to enable R2 ($0 within free limits).
   - **Google Cloud Always Free**: Must use `us-west1` / `us-central1` / `us-east1`, `e2-micro`, `30GB pd-standard` (NOT `pd-balanced`/`pd-ssd`), and `STANDARD` network tier (NOT `PREMIUM`). Standard external IPv4 costs ~$3.6/mo and egress to mainland China is billed separately (~$0.20–$0.23/GB; 1 GB/mo North America free egress). Always suggest setting a Billing Budget Alert.
   - **Single-VM MinIO anti-pattern**: Do NOT install MinIO on the same single VM disk. Quire's `server-node` already has built-in `QUIRE_STORAGE_DRIVER=local`. Only configure `QUIRE_STORAGE_DRIVER=s3` when attaching an external object store (Aliyun OSS, Tencent COS, GCS, Cloudflare R2, AWS S3, or an existing remote MinIO).
4. **Always use prebuilt GHCR images on small VMs** (`ghcr.io/indulgers/quire:v0.2.0` or latest release tag). Never run `docker build` / `pnpm build` on a 1 GB RAM `e2-micro` or lightweight VPS, and always add a 1 GB swapfile on 1 GB RAM VMs.
5. **Never skip live verification.** Always run `scripts/verify-deployment.mjs` against the final `https://` URL before declaring success.

---

## Workflow

### Step 1: Discover Local Environment & Confirm Target

Check installed CLIs without modifying anything:

```bash
which gcloud wrangler ssh docker gh node 2>&1 || true
```

Confirm three choices with the user (use sensible defaults if already stated):
1. **Target platform**:
   - **Cloudflare Workers (Free Tier)** — zero VPS, zero domain needed, 10 GB R2 + $0 egress. Best default for most users.
   - **Google Cloud (`e2-micro` + GCS or 30 GB disk)** — great if user has GCP credits or wants a dedicated VM.
   - **Generic Linux VPS / NAS** (Aliyun ECS, Tencent Lighthouse, Hetzner, DigitalOcean, Vultr, etc.) — Docker + Caddy + local disk or Aliyun OSS / Tencent COS / R2 / S3.
2. **Domain for HTTPS**: Custom domain (A record -> server IP) OR zero-domain automatic HTTPS via `<ip-with-dashes>.sslip.io` (for VPS/GCP) or `*.workers.dev` (for Cloudflare).
3. **Attachment storage**:
   - Cloudflare -> R2 (built-in)
   - VPS / GCP -> `local` (simplest, uses VM disk) OR `s3` (Aliyun OSS / Tencent COS / GCS / R2 / AWS S3).

### Step 2: Follow the Matching Provider Playbook

Read ONLY the playbook matching the user's chosen platform:
- Cloudflare Workers + D1 + R2 + Durable Objects -> [references/cloudflare.md](references/cloudflare.md)
- Google Cloud (`e2-micro` + GCS S3 HMAC + Caddy) -> [references/gcp.md](references/gcp.md)
- Any Linux VPS / NAS + Docker + Caddy + OSS/COS/R2/S3 -> [references/vps-docker.md](references/vps-docker.md)

### Step 3: Run End-to-End Live Verification

Run the bundled verification script against the live HTTPS URL (it creates an isolated `smoke-<timestamp>` workspace so the user's default workspace stays clean):

```bash
node skills/quire-deploy/scripts/verify-deployment.mjs \
  --url "https://<your-domain>" \
  --access-key-file "$HOME/.config/quire/<provider>-instance.txt"
```

Verify all 7 checks pass:
1. `GET /api/health` returns `ok: true` with expected `engine` and `storage`.
2. `GET /` serves the Quire Web UI (`200`).
3. `POST /api/workspaces/bootstrap` authenticates with `QUIRE_ACCESS_KEY`.
4. `POST /api/pair/create` + `POST /api/pair/claim` pairs a second device and invalidates the single-use code.
5. `wss://<domain>/ws` connects cleanly through the TLS reverse proxy / edge worker.
6. Device A pushes a note -> Device B receives live `ops` over WebSocket without refresh (report measured RTT in ms).
7. `POST /api/blobs` + `GET /api/blobs/:id` verifies byte-for-byte attachment upload and download against the configured storage backend (then delete the temporary smoke blob if using external bucket tooling).

### Step 4: Deliver Clean Handoff

Report concisely:
1. Live HTTPS URL and path to the local `chmod 600` credentials file (`~/.config/quire/<provider>-instance.txt`).
2. Provisioned resources & exact cost/quota boundaries.
3. Live verification results (health, WSS RTT, blob round-trip).
4. Two-step pairing instructions:
   - First device (Web or [Mac DMG](https://github.com/indulgers/quire/releases/latest)): click **本地模式**, enter URL + `ACCESS_KEY`, leave workspace name blank to initialize the default private workspace.
   - Second device ([Android APK](https://github.com/indulgers/quire/releases/latest) or mobile browser): click **Live → 配对新设备** on the first device and scan the QR code (or enter the 6-character code).
