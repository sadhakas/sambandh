#!/usr/bin/env bash
# Build the debug Android APK (C4-01).
# Steps:
#   1. Build the web bundle into `web/dist/` with the native-build vars (VITE_NATIVE_VERSION,
#      and Supabase URL/anon key read from the environment).
#   2. Sync the bundle into the Capacitor `android/` project (`npx cap sync android`).
#   3. Run the Android debug assemble (`./gradlew assembleDebug`) and print the APK path.
#
# Requires: JDK (JAVA_HOME), Android SDK (ANDROID_HOME, see loop/Dockerfile.c4).
# No signing key, no google-services.json, no local.properties are expected.

set -euo pipefail
cd "$(dirname "$0")/.."

# The native build identifies itself to the server as a specific native version (§9.1). The owner
# bumps android/native-version.txt on each native release; the release workflow reads the same
# file, so a debug build reports the version the next release will carry.
: "${VITE_NATIVE_VERSION:=$(tr -d "[:space:]" < android/native-version.txt)}"
export VITE_NATIVE_VERSION

echo "==> Building web bundle (native mode, VITE_NATIVE_VERSION=$VITE_NATIVE_VERSION)"
npm --prefix web run build

echo "==> Syncing Capacitor into android/"
(cd web && npx cap sync android)

echo "==> Assembling debug APK"
# App Links answer for the website named in VITE_PUBLIC_URL, when the build has one.
export SAMBANDH_PUBLIC_URL="${SAMBANDH_PUBLIC_URL:-${VITE_PUBLIC_URL:-}}"
(cd android && ./gradlew --no-daemon assembleDebug)

APK=android/app/build/outputs/apk/debug/app-debug.apk
if [ ! -f "$APK" ]; then
  echo "APK missing at $APK" >&2
  exit 1
fi
echo "==> Debug APK: $APK ($(stat -c%s "$APK") bytes)"
