#!/usr/bin/env bash
# Host entry point. Usage: loop/run.sh [max_iterations]
set -euo pipefail
cd "$(dirname "$0")/.."

command -v docker >/dev/null || { echo "docker not found: install OrbStack (brew install orbstack)"; exit 1; }
supabase status >/dev/null 2>&1 || { echo "Supabase not running: run 'supabase start' first"; exit 1; }

# Env for the container: local Supabase addresses rewritten to the host.
status=$(supabase status -o env)
get() { echo "$status" | grep "^$1=" | head -1 | cut -d= -f2- | tr -d '"'; }
rewrite() { sed 's#127\.0\.0\.1#host.docker.internal#g; s#localhost#host.docker.internal#g'; }
cat > .env.sandbox <<ENV
SUPABASE_URL=$(get API_URL | rewrite)
SUPABASE_ANON_KEY=$(get ANON_KEY)
SUPABASE_SERVICE_ROLE_KEY=$(get SERVICE_ROLE_KEY)
DATABASE_URL=$(get DB_URL | rewrite)
MAILPIT_URL=http://host.docker.internal:54324
ENV

# Subscription login (browser OAuth). Either:
#   a) export CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token` (run once on the host), or
#   b) leave it unset: the first run does `claude login` inside the container and keeps
#      the credentials in the docker volume below. Nothing is read from ~/.claude.
VOL=sambandh-claude-config
docker build -q -t sambandh-loop loop/

COMMON=(--rm --add-host=host.docker.internal:host-gateway
  -e GIT_AUTHOR_NAME=sambandh-loop -e GIT_AUTHOR_EMAIL=loop@localhost
  -e GIT_COMMITTER_NAME=sambandh-loop -e GIT_COMMITTER_EMAIL=loop@localhost
  -v "$VOL":/home/node/.claude -v "$PWD":/work)

if [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then
  AUTH=(-e CLAUDE_CODE_OAUTH_TOKEN)
else
  AUTH=()
  if ! docker run "${COMMON[@]}" sambandh-loop test -f /home/node/.claude/.credentials.json; then
    echo "No saved login. Opening 'claude login': follow the URL in your browser."
    docker run -it "${COMMON[@]}" sambandh-loop claude login
  fi
fi

docker run -it "${COMMON[@]}" "${AUTH[@]}" --env-file .env.sandbox \
  -e MAX_ITER="${1:-40}" sambandh-loop loop/loop.sh
