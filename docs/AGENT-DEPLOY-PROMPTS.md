# Deploy Quire with Your AI Agent

Don't want to click through cloud consoles or write Docker/Caddy/Wrangler configs by hand?
Give any coding agent (**Claude Code, Codex, Antigravity, Cursor, Windsurf**, etc.) the bundled **`quire-deploy` Agent Skill** (`skills/quire-deploy/SKILL.md`) or copy-paste one of the prompts below.

---

## Option 1: Install the Standard Agent Skill

Copy `skills/quire-deploy` into your agent's skills directory (or install via a skills CLI if your client supports it):

```bash
# Universal / Codex / Antigravity / Claude Code
git clone --depth 1 https://github.com/indulgers/quire.git /tmp/quire-skill
mkdir -p ~/.agents/skills && cp -R /tmp/quire-skill/skills/quire-deploy ~/.agents/skills/
rm -rf /tmp/quire-skill
```

Then simply tell your agent:

> 用 `quire-deploy` skill 帮我部署一套属于我自己的 Quire 多端实时同步服务，并验证 WebSocket 和附件读写。

---

## Option 2: Direct Copy-Paste Prompts (No Skill Install Needed)

### 中文通用提示词（适用于 Cloudflare / Google Cloud / 阿里云 / 腾讯云 / 任意 Linux VPS）

```text
请帮我把开源项目 https://github.com/indulgers/quire 部署成我自己的跨端实时同步服务，并完成端到端验收。

执行要求：
1. 先拉取仓库并完整阅读 `skills/quire-deploy/SKILL.md` 及对应云厂商的 `references/*.md` 手册。
2. 先检查我本机已有的 CLI（`wrangler`、`gcloud`、`ssh`、`docker`），问我确认三个参数（如果我还没说明）：
   - 目标平台：【Cloudflare 免费额度 / Google Cloud Always Free / 阿里云・腾讯云・其他 Linux VPS】
   - 附件存储：【内置 R2 / 本地磁盘 local / 外部对象存储（GCS・阿里云 OSS・腾讯 COS・R2）】
   - 域名：【自有域名 / 免费自动 HTTPS（workers.dev 或 sslip.io）】
3. 严守安全与费用边界：
   - 登录云账号只走官方浏览器 OAuth（`wrangler login` / `gcloud auth login`）或本机 SSH 密钥，不要向我索要密码；
   - 创建云资源前先如实告知费用坑点（如 GCP 必须 `us-west1` + `e2-micro` + `30GB pd-standard` + `STANDARD` 网络，单台机器不要装 MinIO）；
   - 生成的 `QUIRE_ACCESS_KEY` 与对象存储密钥一律写入 `chmod 600` 的本机文件（`~/.config/quire/`）和服务器 `/opt/quire/.env`，不要打印在聊天记录里，并立刻清理临时密钥文件。
4. 小内存 VPS（<= 1.5 GB）必须先开 1 GB Swap，直接拉预构建镜像 `ghcr.io/indulgers/quire:v0.1.0` + `caddy:2-alpine` 自动 HTTPS，不要在 1 GB 机器上源码编译。
5. 部署完成后必须运行 `node skills/quire-deploy/scripts/verify-deployment.mjs` 对公网 HTTPS 地址完成 7 项实测（健康检查、网页、初始化、一次性 6 位配对码、公网 `wss://` 实时推送延迟、附件读写校验），清理测试对象后再把最终 HTTPS 入口、本地凭据路径和 Mac/Android 两步扫码配对说明交给我。
```

### English Universal Prompt (Cloudflare / GCP / Any Linux VPS)

```text
Deploy https://github.com/indulgers/quire as my private real-time cross-device sync server and verify it end-to-end.

Requirements:
1. Clone the repo and follow `skills/quire-deploy/SKILL.md` plus the matching playbook in `skills/quire-deploy/references/`.
2. Inspect my local CLIs (`wrangler`, `gcloud`, `ssh`, `docker`) first, then confirm my choices if not specified:
   - Platform: Cloudflare Workers Free Tier / Google Cloud Always Free (`e2-micro` + GCS or 30 GB disk) / Any Linux VPS (Docker + Caddy)
   - Blob storage: R2 / local disk (`local`) / S3-compatible bucket (GCS, Aliyun OSS, Tencent COS, R2, AWS S3)
   - Domain: custom domain or zero-domain HTTPS (`workers.dev` / `<ip-dashed>.sslip.io`)
3. Follow strict security and billing guardrails:
   - Never ask for passwords or long-lived cloud credentials in chat; use official browser login (`wrangler login`, `gcloud auth login`) or existing SSH keys.
   - Disclose billing traps before provisioning (e.g., GCP `pd-standard` + `STANDARD` network tier + egress rules; never install MinIO on the same single VM disk).
   - Never print `QUIRE_ACCESS_KEY` or S3/HMAC secrets in chat; store them in `chmod 600` files (`~/.config/quire/` and `/opt/quire/.env`) and delete temporary secret files immediately.
4. On <= 1.5 GB RAM VMs, create a 1 GB swapfile and pull the prebuilt `ghcr.io/indulgers/quire:v0.1.0` image with `caddy:2-alpine` (do not compile from source on 1 GB VMs).
5. Run `node skills/quire-deploy/scripts/verify-deployment.mjs` against the live HTTPS URL to verify health, Web UI, bootstrap auth, single-use pairing, live `wss://` push latency, and blob storage round-trip, clean up the temporary smoke blob, and hand over the live HTTPS URL, local credentials path, and 2-step QR pairing guide.
```

---

## Included Files in `skills/quire-deploy/`

- [SKILL.md](../skills/quire-deploy/SKILL.md) — Main Agent Skill workflow & safety/billing guardrails
- [references/cloudflare.md](../skills/quire-deploy/references/cloudflare.md) — Cloudflare Workers + D1 + R2 + SQLite Durable Objects playbook
- [references/gcp.md](../skills/quire-deploy/references/gcp.md) — Google Cloud Always Free `e2-micro` + GCS S3 HMAC + Caddy `sslip.io` playbook
- [references/vps-docker.md](../skills/quire-deploy/references/vps-docker.md) — Aliyun ECS, Tencent Lighthouse, Hetzner, DigitalOcean, NAS + Docker + Caddy + OSS/COS/R2/S3 playbook
- [scripts/verify-deployment.mjs](../skills/quire-deploy/scripts/verify-deployment.mjs) — Live 7-step HTTPS, WSS real-time sync, and blob storage verifier
