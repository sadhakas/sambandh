#!/usr/bin/env bash
# Runs inside the native container (loop/check.sh). Reinstalls this architecture's packages when a
# lockfile changed, then runs the given command, by default the gate.
set -euo pipefail
stamp=$(cat package-lock.json web/package-lock.json | sha256sum | cut -d' ' -f1)
if [ "$(cat node_modules/.lock-stamp 2>/dev/null)" != "$stamp" ]; then
  echo "installing packages for $(uname -m)..."
  find node_modules web/node_modules -mindepth 1 -maxdepth 1 -exec rm -rf {} +
  npm ci --no-audit --no-fund
  npm --prefix web ci --no-audit --no-fund
  echo "$stamp" > node_modules/.lock-stamp
fi
(cd web && npx playwright install chromium >/dev/null)
[ $# -gt 0 ] || set -- npm run check
exec "$@"
