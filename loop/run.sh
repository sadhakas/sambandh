#!/usr/bin/env bash
# Host entry point. Usage: PHASE=C1 loop/run.sh [max_iterations]
set -euo pipefail
cd "$(dirname "$0")/.."
source loop/sandbox-env.sh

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
