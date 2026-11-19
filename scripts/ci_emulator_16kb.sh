#!/usr/bin/env bash
# Install and exercise a debug APK on a disposable, already booted 16 KB emulator.
set -euo pipefail
: "${ANDROID_SERIAL:?set ANDROID_SERIAL to a disposable emulator}"
[[ "$ANDROID_SERIAL" =~ ^emulator-[0-9]+$ ]] || { echo 'Expected a disposable emulator serial' >&2; exit 1; }
APK=${APK:-android/app/build/outputs/apk/debug/app-debug.apk}
REPORT_DIR=${REPORT_DIR:-build/emulator-16kb}
adb() { command adb -s "$ANDROID_SERIAL" "$@"; }

mkdir -p "$REPORT_DIR"
page_size=$(adb shell getconf PAGE_SIZE | tr -d '\r')
printf '%s\n' "$page_size" | tee "$REPORT_DIR/kernel-page-size.txt"
[[ "$page_size" == 16384 ]] || { echo "Expected a 16384-byte kernel page size, got '$page_size'" >&2; exit 1; }
python3 scripts/check_16kb.py "$APK" --json "$REPORT_DIR/apk-static.json"

pkg=com.xscript.app
adb install -r "$APK"
adb shell pm grant "$pkg" android.permission.POST_NOTIFICATIONS
adb shell am start -W -n "$pkg/com.xscript.app.LauncherActivity"
port=$(adb forward tcp:0 tcp:9860 | tr -d '\r')
[[ "$port" =~ ^[0-9]+$ ]] || { echo 'Failed to allocate an ADB forward' >&2; exit 1; }
trap 'adb forward --remove "tcp:$port"' EXIT
base="http://127.0.0.1:$port"
for _ in $(seq 1 60); do
  if curl -fsS --noproxy '*' --max-time 2 "$base/status" >/dev/null 2>&1; then
    python3 scripts/device_native_e2e.py "$base" --json "$REPORT_DIR/runtime.json"
    exit 0
  fi
  sleep 1
done
echo 'Device HTTP service did not start' >&2
exit 1
