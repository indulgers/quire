# Phase 3 verification

Tested on December 2, 2026. The build used Node 24.22.1, pnpm 12.15.0, Chrome 158.0.8127.89, Rust 1.100.1 and JDK 17. The Rust and Android toolchains were provisioned for this run. The local release files are in the ignored `assets/` directory. No remote repository or public demo URL was configured. Release notes generate the Cloudflare template link from the repository that publishes the tag.

| Check | Observed result |
| --- | --- |
| Frozen install and TypeScript | `pnpm install --frozen-lockfile`, `pnpm -r typecheck` and `pnpm exec tsc -p tests/tsconfig.json` exited 0. |
| Production build | `pnpm -r build` built the frontend and Node backend and completed the local Wrangler deployment dry run. |
| Package tests | `pnpm -r test` passed 78 tests. Shared 39, Node 14, app 12 and Cloudflare 13. |
| Browser integration | `pnpm --filter @quire/app test:live` and `pnpm --filter @quire/app test:live cloudflare` each passed in two isolated Chrome sessions using the production frontend. The checks cover pairing, cross-origin sync, offline replay, H5 interaction, clipboard, file replacement and revocation. |
| Screenshots | `node scripts/capture-screenshots.mjs` produced and checked desktop light/dark at 2560×1680, mobile at 780×1688 and pairing at 2080×1520. The QR image decoded in the browser, the six-character code came from the running server and two real sessions appeared in the device list. The script checks viewport overflow, card and control positions and the fixed mobile composer. |
| Rust and capabilities | Cargo formatting, locked macOS compilation and the native queue unit test passed. The config validated against the installed Tauri CLI schema. Capabilities validated against the generated macOS and Android schemas. |
| Mac distribution | Tauri built the Universal app and DMG. Both slices passed individual lipo checks. The app and its unpacked tar archive passed strict codesign verification. The DMG passed hdiutil checksum verification. |
| Android distribution | Tauri generated the Gradle project and built a release APK with arm64-v8a, armeabi-v7a and x86_64. Both the temporary-key and supplied-keystore signing paths passed apksigner v2/v3 verification. The release signing script also checks the final manifest and the three native libraries. |
| Android intake | Two one-off Robolectric API 35 tests exercised the actual Kotlin intake activity with cold multi-text/URL and warm HTML plus a second text intent. They checked the private files, completion and notification. The app tests separately exercise launch links, cold/warm queue draining, HTML byte transfer and duplicate delivery after a notebook restart through the Tauri IPC mock. |
| Docker | A fresh arm64 Linux VM built the image from the Dockerfile and ran Docker Compose. Private bootstrap, a new pairing code, health, HTML and the bundled JavaScript all passed inside the container. The service and the VM were stopped after the check. |
| Release files | All three workflows passed actionlint. The static ZIP matched the built frontend byte for byte after extraction. All four distributable files passed verification against the local SHA256SUMS.txt. |

## Decisions checked against the product

- Native shares reuse the existing capture and sync path. The first replay test produced two notes after a restart. Recording an import receipt in the same IndexedDB transaction as the card reduced the result to one.
- The deep-link plugin added a VIEW filter to both activities when they shared the generated main manifest. Placing the share declaration in Gradle's debug/release manifests left exactly one handler for pairing and one for SEND/SEND_MULTIPLE in the compiled APK.
- The first universal bundle lacked a fully sealed app signature. The explicit ad-hoc signing identity produced an app accepted by strict codesign verification. It has no Apple notarization. The locally delivered Android APK uses a temporary signing key.
- At laptop height, the first screenshot showed only the top of the H5 illustration. Tighter desktop spacing brought the preview into view. The screenshot script now checks its visible height.

The Laziness Protocol kept one capture pipeline. Test Behavior, Not Implementation led to counting saved notebook cards after a restart. Fix Root Causes moved the Android share declaration out of the plugin-edited manifest. Prove It Works led to checking the handlers in the compiled APK and verifying the extracted Mac archive.

## Verification boundaries

The Mac app launched. The screen was locked, so the native UI driver could not deliver keyboard or tray input or observe focus changes. No Android hardware or emulator was available in the Device panel. The phone-sized screenshots show the real web interface in Chrome device emulation. Hardware share-sheet and file-provider behavior remains unverified. Hosted Actions, public Cloudflare deployment, real object-store accounts, certificate issuance and GHCR publication were not run.

## Files changed in this phase

Modified 18 existing files. Paths are relative to the repository root.

```text
.dockerignore
.env.example
.gitignore
README.md
docker-compose.yml
packages/app/package.json
packages/app/src/App.tsx
packages/app/src/components/Cards.tsx
packages/app/src/components/Composer.tsx
packages/app/src/components/ConnectModal.tsx
packages/app/src/components/Modal.tsx
packages/app/src/platform/bridge.ts
packages/app/src/store/db.ts
packages/app/src/styles.css
packages/app/src/sync/syncClient.ts
packages/app/test/sync.test.ts
packages/app/vite.config.ts
pnpm-lock.yaml
```

Added 38 files.

```text
.github/ISSUE_TEMPLATE/bug_report.md
.github/ISSUE_TEMPLATE/feature_request.md
.github/workflows/ci.yml
.github/workflows/docker.yml
.github/workflows/release.yml
.node-version
CONTRIBUTING.md
README.zh-CN.md
SECURITY.md
docs/PHASE3-VERIFICATION.md
docs/screenshots/desktop-dark.png
docs/screenshots/desktop-light.png
docs/screenshots/mobile-light.png
docs/screenshots/pair-modal.png
packages/app/src-tauri/Cargo.lock
packages/app/src-tauri/Cargo.toml
packages/app/src-tauri/android-overlay/AndroidManifest.xml
packages/app/src-tauri/android-overlay/MainActivity.kt
packages/app/src-tauri/android-overlay/ShareIntakeActivity.kt
packages/app/src-tauri/build.rs
packages/app/src-tauri/capabilities/default.json
packages/app/src-tauri/capabilities/desktop.json
packages/app/src-tauri/icons/128x128.png
packages/app/src-tauri/icons/128x128@2x.png
packages/app/src-tauri/icons/32x32.png
packages/app/src-tauri/icons/icon.icns
packages/app/src-tauri/icons/icon.png
packages/app/src-tauri/icons/tray-icon.png
packages/app/src-tauri/src/desktop.rs
packages/app/src-tauri/src/lib.rs
packages/app/src-tauri/src/main.rs
packages/app/src-tauri/src/shares.rs
packages/app/src-tauri/tauri.conf.json
packages/app/src/platform/tauri.ts
packages/app/test/native.test.ts
scripts/apply-android-overlay.mjs
scripts/capture-screenshots.mjs
scripts/sign-android-release.sh
```
