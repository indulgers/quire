# Phase 1 verification

Verified locally with Node v24.22.1 and pnpm 12.15.0. A fresh copy of the source and lockfile passed `pnpm install`, `pnpm -r typecheck`, `pnpm -r build` and `pnpm -r test` in that order. The four command logs contained no warnings or errors. The test sources also passed strict TypeScript checking. `pnpm peers check` reported no issues.

| Test target | Passed | Runtime |
| --- | ---: | --- |
| Shared library | 39 | Vitest |
| Node | 13 | Node HTTP, WebSocket and on-disk SQLite |
| Cloudflare | 12 | Local workerd, Durable Objects, D1, R2 and assets |

Both servers passed the same 12 HTTP and WebSocket scenarios. For each engine, the client observed four live mutations within the 300 ms local threshold. The timer started before the HTTP push and stopped when the paired device received the WebSocket message. Three offline edits came back in sequence. The tests also cover concurrent edits, idempotent replay, rollback, expired and single-use codes, device revocation, workspace isolation, blob integrity, metadata URL restrictions and fallback after an operation-log gap. The additional Node test restarts the server against the same data directory and checks the bootstrap key, device token, entity and push receipt.

## Packaging checks

- A Wrangler dry run bundled the Worker, static assets and all four bindings from both configuration locations. Wrangler applied the migration to an empty local D1 database.
- The Node production-only package layout from the Dockerfile started successfully and served health, a nested SPA route and private workspace bootstrap. The Compose YAML was parsed and its port mapping verified. The host had no Docker runtime, so the container image and Compose service were not started.
- A local S3-compatible HTTP service accepted an authenticated Quire upload. A download through Quire reproduced the original bytes and SHA-256. The Cloudflare protocol suite independently exercised R2. External cloud object-store accounts and production Workers deployments were not used.
- The Node metadata transport reached a public HTTPS IP. This host's DNS proxy maps ordinary public domains to the reserved benchmark network, which Quire rejected. Redirect validation and HTML extraction were exercised with controlled responses.

## Files added

- [.dockerignore](../.dockerignore)
- [.env.example](../.env.example)
- [.gitignore](../.gitignore)
- [Caddyfile.example](../Caddyfile.example)
- [Dockerfile](../Dockerfile)
- [LICENSE](../LICENSE)
- [README.md](../README.md)
- [docker-compose.yml](../docker-compose.yml)
- [docs/PHASE1-VERIFICATION.md](../docs/PHASE1-VERIFICATION.md)
- [package.json](../package.json)
- [packages/app/index.html](../packages/app/index.html)
- [packages/app/package.json](../packages/app/package.json)
- [packages/server-cloudflare/migrations/0001_init.sql](../packages/server-cloudflare/migrations/0001_init.sql)
- [packages/server-cloudflare/package.json](../packages/server-cloudflare/package.json)
- [packages/server-cloudflare/src/index.ts](../packages/server-cloudflare/src/index.ts)
- [packages/server-cloudflare/test/protocol.test.ts](../packages/server-cloudflare/test/protocol.test.ts)
- [packages/server-cloudflare/tsconfig.json](../packages/server-cloudflare/tsconfig.json)
- [packages/server-cloudflare/wrangler.toml](../packages/server-cloudflare/wrangler.toml)
- [packages/server-node/package.json](../packages/server-node/package.json)
- [packages/server-node/src/database.ts](../packages/server-node/src/database.ts)
- [packages/server-node/src/main.ts](../packages/server-node/src/main.ts)
- [packages/server-node/src/metadata.ts](../packages/server-node/src/metadata.ts)
- [packages/server-node/src/server.ts](../packages/server-node/src/server.ts)
- [packages/server-node/src/storage.ts](../packages/server-node/src/storage.ts)
- [packages/server-node/test/protocol.test.ts](../packages/server-node/test/protocol.test.ts)
- [packages/server-node/test/restart.test.ts](../packages/server-node/test/restart.test.ts)
- [packages/server-node/tsconfig.json](../packages/server-node/tsconfig.json)
- [packages/shared/package.json](../packages/shared/package.json)
- [packages/shared/src/conflict.ts](../packages/shared/src/conflict.ts)
- [packages/shared/src/content.ts](../packages/shared/src/content.ts)
- [packages/shared/src/index.ts](../packages/shared/src/index.ts)
- [packages/shared/src/markdown.ts](../packages/shared/src/markdown.ts)
- [packages/shared/src/pairing.ts](../packages/shared/src/pairing.ts)
- [packages/shared/src/server/index.ts](../packages/shared/src/server/index.ts)
- [packages/shared/src/server/metadata.ts](../packages/shared/src/server/metadata.ts)
- [packages/shared/src/server/platform.ts](../packages/shared/src/server/platform.ts)
- [packages/shared/src/server/router.ts](../packages/shared/src/server/router.ts)
- [packages/shared/src/server/socket.ts](../packages/shared/src/server/socket.ts)
- [packages/shared/src/server/sync.ts](../packages/shared/src/server/sync.ts)
- [packages/shared/src/types.ts](../packages/shared/src/types.ts)
- [packages/shared/test/content.test.ts](../packages/shared/test/content.test.ts)
- [packages/shared/tsconfig.json](../packages/shared/tsconfig.json)
- [pnpm-lock.yaml](../pnpm-lock.yaml)
- [pnpm-workspace.yaml](../pnpm-workspace.yaml)
- [tests/protocol.ts](../tests/protocol.ts)
- [tests/tsconfig.json](../tests/tsconfig.json)
- [tsconfig.base.json](../tsconfig.base.json)
- [wrangler.toml](../wrangler.toml)
