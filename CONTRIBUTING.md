# Contributing to Quire

Use Node 24.12 or later in the 24.x line. Install the pnpm version in `package.json`. From the repository root:

```sh
npm install --global pnpm@12.15.0
pnpm install --frozen-lockfile
pnpm -r typecheck
pnpm exec tsc -p tests/tsconfig.json
pnpm -r build
pnpm -r test
pnpm start
```

The Node server serves the app, API and WebSocket at `http://localhost:8787`. For frontend changes, run `pnpm --filter @quire/app dev` after building the shared package. For local Workers development, build the workspace and run:

```sh
pnpm --filter @quire/server-cloudflare exec wrangler d1 migrations apply DB --local
pnpm --filter @quire/server-cloudflare exec wrangler dev
```

## Verify browser behavior

With the workspace built and Chrome or Chromium installed, run the browser suites. Set `CHROME_BIN` for a nonstandard executable path. Each suite starts its own backend and pairs two browser profiles.

```sh
pnpm --filter @quire/app test:live
pnpm --filter @quire/app test:live cloudflare
node scripts/capture-screenshots.mjs
```

The screenshot script starts Node on loopback with temporary storage. It restores the starter stack into a paired workspace, then writes four 2× PNGs to `docs/screenshots/`.

## Work on the native apps

Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for the target platform. On macOS, Windows or Linux, run `pnpm --filter @quire/app exec tauri dev` from the root. To test the Rust queue and build the two Mac architectures:

```sh
cargo test --locked --manifest-path packages/app/src-tauri/Cargo.toml --lib
rustup target add aarch64-apple-darwin x86_64-apple-darwin
pnpm --filter @quire/app exec tauri build --ci --target universal-apple-darwin --bundles app,dmg
```

On Windows use the MSVC toolchain and WebView2. On Ubuntu install `libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf libxdo-dev`. Build the installers on the matching OS:

```sh
# Windows x64
pnpm --filter @quire/app exec tauri build --ci --bundles nsis,msi
# Linux x64, with FUSE 2 or AppImage extraction enabled
NO_STRIP=true APPIMAGE_EXTRACT_AND_RUN=1 pnpm --filter @quire/app exec tauri build --ci --bundles deb,appimage
```

Install a bundle, toggle the tray panel and open a fresh `quire://connect` link with the app both closed and running. A second launch should show one window. On Linux try the tray menu as well as the global shortcut.

For iPhone, select a full Xcode installation with the iPhoneOS SDK and install the Tauri iOS prerequisites. From the repository root:

```sh
rustup target add aarch64-apple-ios
pnpm --filter @quire/app exec tauri ios init --ci --skip-targets-install
node scripts/apply-ios-overlay.mjs
node --test scripts/apply-ios-overlay.test.mjs
cargo check --locked --manifest-path packages/app/src-tauri/Cargo.toml --target aarch64-apple-ios --lib
pnpm --filter @quire/app exec tauri ios build --ci --target aarch64 --no-sign --archive-only
```

The archive is in `packages/app/src-tauri/gen/apple/build/`. The release workflow copies its `Quire.app` into `Payload/`, zips it and verifies the executable and URL scheme. To run a self-signed build, open the generated workspace in Xcode and choose your team and iPhone. To test the Safari path, install the PWA from Safari and share a note, URL, photo and PDF with the shortcut in the README. After revoking the shortcut, expect HTTP 401 and check that the main notebook still syncs.

For Android, set `JAVA_HOME` to JDK 17 and `ANDROID_HOME` to your SDK. Put the Android command-line tools on your PATH. Accept the Android SDK licenses, then run:

```sh
sdkmanager 'platforms;android-36' 'platforms;android-37.0' 'build-tools;37.0.0' 'ndk;27.2.12479018'
export NDK_HOME="$ANDROID_HOME/ndk/27.2.12479018"
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
pnpm --filter @quire/app exec tauri android init --ci --skip-targets-install
node scripts/apply-android-overlay.mjs
pnpm --filter @quire/app exec tauri android build --ci --apk --target aarch64 armv7 x86_64
bash scripts/sign-android-release.sh
```

Edit Kotlin and the share manifest in `packages/app/src-tauri/android-overlay/`. The overlay copies them into the generated Gradle project. Tauri generates the pairing intent filter on the main activity. To check a device, share text, HTML, an image and multiple files from another app. Open Quire after a cold share and again with a running notebook. Each part should appear once. Check that declining a file picker on Mac restores blur-to-hide and that a fullscreen preview stays open.

## Send a change

Describe what a user can do after the change and which tests you ran. Include the backend and browser for sync changes. Add a screenshot when a visible control or layout changes. For protocol changes, check both server implementations against [the shared protocol](docs/ARCHITECTURE.md).

## Build a release

Pushing a `v*` tag builds macOS, Windows, Linux, Android, iOS, the static web app and the GHCR image. The Release workflow also accepts an existing tag when dispatched manually. It checks package digests before attaching the DMG, Mac app archive, NSIS and MSI installers, AppImage, Debian package, APK, unsigned IPA, static web ZIP and `SHA256SUMS.txt`. Tag the same version recorded in the Tauri manifest. For Android updates, increase the Android version code for each release.

Set all four GitHub Actions secrets to sign compatible Android updates with the same keystore:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Keystore encoded in base64 without line breaks |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Signing key alias |
| `ANDROID_KEY_PASSWORD` | Signing key password |

With all four unset, the build creates a temporary test key and labels the APK in its release notes. An incomplete set fails the signing step. Keep a backup of the release keystore outside the repository.
