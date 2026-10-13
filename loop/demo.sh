#!/usr/bin/env bash
# Starts the web app for hand testing at http://localhost:5173 against the local Supabase.
# The container serves the files; your browser talks to Supabase directly at 127.0.0.1.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.orbstack/bin:$PATH"
supabase status >/dev/null 2>&1 || supabase start
# node_modules were installed by the x86-64 C4 image, so the dev server runs in it too.
docker build -q --platform linux/amd64 -f loop/Dockerfile.c4 -t sambandh-loop-c4 loop/ >/dev/null
KEYS=$(supabase status -o env)
VAPID=$(grep "^VAPID_PUBLIC_KEY=" supabase/functions/.env 2>/dev/null | cut -d= -f2- || true)
get() { echo "$KEYS" | grep "^$1=" | head -1 | cut -d= -f2- | tr -d '"'; }
docker rm -f sambandh-demo >/dev/null 2>&1 || true
docker run -d --platform linux/amd64 --name sambandh-demo --add-host=host.docker.internal:host-gateway \
  -p 5173:5173 -v "$PWD":/work -w /work \
  -e SUPABASE_URL=http://host.docker.internal:54321 \
  -e SUPABASE_ANON_KEY="$(get ANON_KEY)" -e SUPABASE_SERVICE_ROLE_KEY="$(get SERVICE_ROLE_KEY)" \
  -e VAPID_PUBLIC_KEY="$VAPID" -e VITE_SUPABASE_URL=http://127.0.0.1:54321 -e VITE_SUPABASE_ANON_KEY="$(get ANON_KEY)" \
  sambandh-loop-c4 sh -c 'node scripts/seed-demo.mjs && cd web && npm run dev -- --host 0.0.0.0 --port 5173' >/dev/null
echo "starting... open http://localhost:5173 (log: docker logs sambandh-demo)"
