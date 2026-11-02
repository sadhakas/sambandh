#!/usr/bin/env bash
# Host entry point. Usage: PHASE=C1 loop/run.sh [max_iterations]
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.orbstack/bin:$PATH"

command -v orbctl >/dev/null || { echo "OrbStack not found: brew install orbstack"; exit 1; }
docker info >/dev/null 2>&1 || { echo "starting OrbStack..."; orbctl start; }
docker info >/dev/null 2>&1 || { echo "Docker engine not available"; exit 1; }
for i in $(seq 1 30); do   # containers may still be coming up after an OrbStack start
  supabase status >/dev/null 2>&1 && break
  [ "$i" = 3 ] && { echo "starting Supabase..."; supabase start >/dev/null 2>&1 || true; }
  sleep 4
done
supabase status >/dev/null 2>&1 || { echo "Supabase not ready"; exit 1; }

# Env for the container: local Supabase addresses rewritten to the host.
status=$(supabase status -o env)
get() { echo "$status" | grep "^$1=" | head -1 | cut -d= -f2- | tr -d '"'; }
rewrite() { sed 's#127\.0\.0\.1#host.docker.internal#g; s#localhost#host.docker.internal#g'; }
cat > .env.sandbox <<ENV
SUPABASE_URL=$(get API_URL | rewrite)
SUPABASE_ANON_KEY=$(get ANON_KEY)
SUPABASE_SERVICE_ROLE_KEY=$(get SERVICE_ROLE_KEY)
SUPABASE_SECRET_KEY=$(get SECRET_KEY)
DATABASE_URL=$(get DB_URL | rewrite)
MAILPIT_URL=http://host.docker.internal:54324
ENV

# Subscription login: the first run does `claude login` inside the container (browser OAuth)
# and keeps the credentials in the docker volume below. Nothing is read from ~/.claude.
PHASE="${PHASE:?set PHASE, e.g. C1}"
VOL=sambandh-claude-config
TTY=""; [ -t 0 ] && TTY=1   # interactive only when run from a real terminal

# C4 builds the Android app: separate x86-64 image with JDK and Android SDK, and a Gradle cache volume.
IMAGE=sambandh-loop; DOCKERFILE=loop/Dockerfile; PLATFORM=(); EXTRA=()
if [ "$PHASE" = "C4" ]; then
  IMAGE=sambandh-loop-c4; DOCKERFILE=loop/Dockerfile.c4; PLATFORM=(--platform linux/amd64)
  EXTRA=(-v sambandh-gradle:/home/node/.gradle)
  docker run --rm -u root ${PLATFORM[@]+"${PLATFORM[@]}"} -v sambandh-gradle:/g alpine chown -R 1000:1000 /g 2>/dev/null || true
fi
docker build -q ${PLATFORM[@]+"${PLATFORM[@]}"} -f "$DOCKERFILE" -t "$IMAGE" loop/

COMMON=(--rm ${PLATFORM[@]+"${PLATFORM[@]}"} --add-host=host.docker.internal:host-gateway
  -e GIT_AUTHOR_NAME=sambandh-loop -e GIT_AUTHOR_EMAIL=loop@localhost
  -e GIT_COMMITTER_NAME=sambandh-loop -e GIT_COMMITTER_EMAIL=loop@localhost
  -v "$VOL":/home/node/.claude -v "$PWD":/work ${EXTRA[@]+"${EXTRA[@]}"})

# Named volumes can be created root-owned; make sure the container user can write to it.
docker run --rm -u root -v "$VOL":/v "$IMAGE" chown -R node:node /v

if ! docker run "${COMMON[@]}" "$IMAGE" test -f /home/node/.claude/.credentials.json; then
  echo "No saved login. Opening 'claude login': follow the URL in your browser."
  docker run -it "${COMMON[@]}" "$IMAGE" claude login
fi

docker run ${TTY:+-it} "${COMMON[@]}" --env-file .env.sandbox \
  -e PHASE="$PHASE" -e MAX_ITER="${1:-40}" -e ITER_TIMEOUT="${ITER_TIMEOUT:-90m}" "$IMAGE" loop/loop.sh
