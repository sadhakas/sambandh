#!/usr/bin/env bash
# Runs the gate against the local Supabase in the native image (loop/Dockerfile). On Apple Silicon
# this is much faster than the x86-64 C4 image, which runs emulated and is only needed for Android.
# Usage: loop/check.sh [command...]   default: npm run check; e.g. loop/check.sh npm test
set -euo pipefail
cd "$(dirname "$0")/.."
source loop/sandbox-env.sh

IMAGE=sambandh-loop
docker build -q -f loop/Dockerfile -t "$IMAGE" loop/ >/dev/null

# The checkout's node_modules hold the C4 image's x86-64 binaries (Android build, demo), so this
# image keeps its own packages in volumes, and the browsers for the project's Playwright version.
VOLS=(-v sambandh-native-modules:/work/node_modules -v sambandh-native-web-modules:/work/web/node_modules
  -v sambandh-native-browsers:/ms-playwright)
docker run --rm -u root "${VOLS[@]}" "$IMAGE" chown node:node /work/node_modules /work/web/node_modules /ms-playwright

docker run --rm --add-host=host.docker.internal:host-gateway --env-file .env.sandbox \
  -v "$PWD":/work "${VOLS[@]}" "$IMAGE" bash loop/gate.sh "$@"
