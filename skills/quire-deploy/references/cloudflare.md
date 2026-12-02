# Playbook: Cloudflare Workers Free Tier (Workers + D1 + R2 + Durable Objects)

Use this playbook for the simplest zero-server, zero-egress-fee personal cloud deployment.

## Free Tier Capacity Summary
- **R2 Standard Storage**: 10 GB-month/month, 1M Class A writes/month, 10M Class B reads/month, **$0 egress bandwidth**.
- **D1 SQLite**: 500 MB per database (5 GB account total), 5M rows read/day, 100k rows written/day.
- **Workers + SQLite Durable Objects**: 100k requests/day, 13,000 GB-s/day. Quire's `wrangler.toml` uses `new_sqlite_classes = ["WorkspaceHub"]` with WebSocket Hibernation, which runs on the **Workers Free plan**.
- **Requirement**: The user must enable R2 in the Cloudflare dashboard (requires a payment method on file; $0 within free limits).

## Option A: One-Click Dashboard Deploy (Zero CLI)
Direct the user to open:
`https://deploy.workers.cloudflare.com/?url=https://github.com/indulgers/quire`
1. Connect GitHub/GitLab and keep repository root.
2. Build command: `pnpm build`, deploy command: `pnpm run deploy`.
3. Keep bindings `DB`, `BLOBS`, `HUB`.
4. In **Settings -> Variables and Secrets**, add Secret `QUIRE_ACCESS_KEY` (generate a strong random value like `qr_...`), save & redeploy.

## Option B: Automated CLI Deploy (Agent-Driven)

Requires Node 24.12+ and `pnpm@12.15.0`.

```bash
git clone https://github.com/indulgers/quire.git
cd quire
pnpm install --frozen-lockfile
pnpm build

cf() { pnpm --filter @quire/server-cloudflare exec wrangler "$@" --config ../../wrangler.toml; }

# Opens browser for user OAuth (never ask for CF password/token in chat)
cf login

# Create resources (skip if already created; record database_id if prompted)
cf d1 create quire --no-update-config
cf r2 bucket create quire-blobs --no-update-config

# Apply D1 migrations and deploy Worker + static assets
pnpm run deploy

# Generate strong access key without printing to chat, upload as Worker secret, save locally (chmod 600)
umask 077
mkdir -p "$HOME/.config/quire"
ACCESS_KEY="qr_$(node -e 'console.log(require("node:crypto").randomBytes(18).toString("base64url"))')"
printf '%s' "$ACCESS_KEY" | cf secret put QUIRE_ACCESS_KEY
cat > "$HOME/.config/quire/cloudflare-instance.txt" <<EOF
URL=<https://quire.<subdomain>.workers.dev>
ACCESS_KEY=${ACCESS_KEY}
EOF
```

Then run `node skills/quire-deploy/scripts/verify-deployment.mjs --url "<URL>" --access-key-file "$HOME/.config/quire/cloudflare-instance.txt"`.

## Known Gotchas
- If `cf d1 create` returns a `database_id` and `wrangler deploy` asks for it explicitly, add `database_id = "<id>"` under `[[d1_databases]]` in root `wrangler.toml` locally (do not commit personal IDs back to public forks).
- Never disable `new_sqlite_classes = ["WorkspaceHub"]` — switching to non-SQLite Durable Objects requires the $5/mo Workers Paid plan.
