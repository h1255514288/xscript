#!/usr/bin/env bash
# Install and exercise a debug APK on an already booted test emulator (16 KB by default).
set -euo pipefail
: "${ANDROID_SERIAL:?set ANDROID_SERIAL to a disposable emulator}"
[[ "$ANDROID_SERIAL" =~ ^emulator-[0-9]+$ ]] || { echo 'Expected a disposable emulator serial' >&2; exit 1; }
EXPECTED_PAGE_SIZE=${EXPECTED_PAGE_SIZE:-16384}
case "$EXPECTED_PAGE_SIZE" in 4096|16384) ;; *) echo 'EXPECTED_PAGE_SIZE must be 4096 or 16384' >&2; exit 1;; esac
DEVICE_PORT=${DEVICE_PORT:-9860}
[[ "$DEVICE_PORT" =~ ^986[0-9]$ ]] || { echo 'Expected device HTTP port 9860–9869' >&2; exit 1; }
PKG=${PKG:-com.xscript.app}
[[ "$PKG" =~ ^com\.xscript\.app(\.[a-z][a-z0-9_]*)*$ ]] || { echo 'Expected an XScript debug application ID' >&2; exit 1; }
APK=${APK:-android/app/build/outputs/apk/debug/app-debug.apk}
REPORT_DIR=${REPORT_DIR:-build/emulator-16kb}
adb() { command adb -s "$ANDROID_SERIAL" "$@"; }

mkdir -p "$REPORT_DIR"
page_size=$(adb shell getconf PAGE_SIZE | tr -d '\r')
printf '%s\n' "$page_size" | tee "$REPORT_DIR/kernel-page-size.txt"
[[ "$page_size" == "$EXPECTED_PAGE_SIZE" ]] || { echo "Expected a $EXPECTED_PAGE_SIZE-byte kernel page size, got '$page_size'" >&2; exit 1; }
python3 scripts/check_16kb.py "$APK" --json "$REPORT_DIR/apk-static.json"
python3 - "$REPORT_DIR/apk-static.json" "$PKG" <<'PY'
import json
from pathlib import Path
import sys
package = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))["manifest"]["package"]
if package != sys.argv[2]:
    sys.exit(f"APK manifest package {package!r} does not match expected package {sys.argv[2]!r}")
PY

adb install -r "$APK"
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS
adb shell am start -W -n "$PKG/com.xscript.app.LauncherActivity" | tee "$REPORT_DIR/activity-start.txt"
port=$(adb forward tcp:0 "tcp:$DEVICE_PORT" | tr -d '\r')
[[ "$port" =~ ^[0-9]+$ ]] || { echo 'Failed to allocate an ADB forward' >&2; exit 1; }
trap 'adb forward --remove "tcp:$port"' EXIT
base="http://127.0.0.1:$port"
for _ in $(seq 1 60); do
  if curl -fsS --noproxy '*' --max-time 2 "$base/status" >/dev/null 2>&1; then
    python3 scripts/device_native_e2e.py "$base" --expect-page-size "$EXPECTED_PAGE_SIZE" --expect-app-id "$PKG" --json "$REPORT_DIR/runtime.json"
    exit 0
  fi
  sleep 1
done
echo 'Device HTTP service did not start' >&2
exit 1
