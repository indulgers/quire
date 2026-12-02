#!/usr/bin/env bash
set -euo pipefail
umask 077
tools="$ANDROID_HOME/build-tools/37.0.0"
output=packages/app/src-tauri/gen/android/app/build/outputs/apk
unsigned=$(find "$output" -name '*-release-unsigned.apk')
[[ -f "$unsigned" ]] || { echo 'Expected one universal unsigned release APK' >&2; exit 1; }
mkdir -p assets
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
if [[ -n "${KEYSTORE_BASE64:-}${STORE_PASSWORD:-}${KEY_ALIAS:-}${KEY_PASSWORD:-}" ]]; then
  : "${KEYSTORE_BASE64:?}" "${STORE_PASSWORD:?}" "${KEY_ALIAS:?}" "${KEY_PASSWORD:?}"
  printf '%s' "$KEYSTORE_BASE64" | openssl base64 -d -A > "$temp/signing.jks"
  echo 'Android APK signed with the configured release key.' > assets/signing.txt
else
  export STORE_PASSWORD=android KEY_PASSWORD=android KEY_ALIAS=androiddebugkey
  keytool -genkeypair -noprompt -storetype JKS -keystore "$temp/signing.jks" -alias "$KEY_ALIAS" \
    -storepass:env STORE_PASSWORD -keypass:env KEY_PASSWORD -keyalg RSA -keysize 2048 -validity 3650 \
    -dname 'CN=Quire test build'
  echo 'Android test build signed with a temporary key. A later build needs a fresh install. Sync your notebook before uninstalling.' > assets/signing.txt
fi
"$tools/zipalign" -P 16 -f 4 "$unsigned" "$temp/aligned.apk"
"$tools/apksigner" sign --v4-signing-enabled false --ks "$temp/signing.jks" --ks-key-alias "$KEY_ALIAS" \
  --ks-pass env:STORE_PASSWORD --key-pass env:KEY_PASSWORD --out assets/Quire-Android.apk "$temp/aligned.apk"
"$tools/apksigner" verify --verbose assets/Quire-Android.apk
apkanalyzer manifest print assets/Quire-Android.apk > "$temp/manifest.xml"
python3 - "$temp/manifest.xml" <<'PYMANIFEST'
import sys
from xml.etree import ElementTree as ET
ns = "{http://schemas.android.com/apk/res/android}"
activities = ET.parse(sys.argv[1]).findall(".//activity")
handlers = {}
for activity in activities:
    for intent in activity.findall("intent-filter"):
        for action in intent.findall("action"):
            handlers.setdefault(action.get(ns + "name"), []).append((activity.get(ns + "name"), intent))
for action in ("SEND", "SEND_MULTIPLE", "VIEW"):
    targets = handlers["android.intent.action." + action]
    name, intent = targets[0]
    assert len(targets) == 1, targets
    if action == "VIEW":
        assert name.endswith(".MainActivity")
        assert any(d.get(ns + "scheme") == "quire" for d in intent.findall("data"))
        assert any(d.get(ns + "host") == "connect" for d in intent.findall("data"))
    else:
        assert name.endswith(".ShareIntakeActivity")
        assert {"text/*", "text/html", "image/*", "*/*"} <= {d.get(ns + "mimeType") for d in intent.findall("data")}
PYMANIFEST
for abi in arm64-v8a armeabi-v7a x86_64; do
  unzip -tq assets/Quire-Android.apk "lib/$abi/libquire_lib.so"
done
(cd assets && shasum -a 256 Quire-Android.apk > android.sha256)
