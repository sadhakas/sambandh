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

# Give the sandbox only the Claude login, not the rest of ~/.claude (hooks, memory, history).
mkdir -p .sandbox/claude-config
if [ -f "$HOME/.claude/.credentials.json" ]; then
  cp "$HOME/.claude/.credentials.json" .sandbox/claude-config/.credentials.json
elif [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then
  echo "No ~/.claude/.credentials.json (macOS keeps the login in Keychain)."
  echo "Run 'claude setup-token' once and export CLAUDE_CODE_OAUTH_TOKEN, then rerun."
  exit 1
fi
echo '{"hasCompletedOnboarding":true}' > .sandbox/claude-config/.claude.json

docker build -q -t sambandh-loop loop/
docker run --rm -it \
  --add-host=host.docker.internal:host-gateway \
  --env-file .env.sandbox \
  -e CLAUDE_CODE_OAUTH_TOKEN="${CLAUDE_CODE_OAUTH_TOKEN:-}" \
  -e MAX_ITER="${1:-40}" \
  -e GIT_AUTHOR_NAME="sambandh-loop" -e GIT_AUTHOR_EMAIL="loop@localhost" \
  -e GIT_COMMITTER_NAME="sambandh-loop" -e GIT_COMMITTER_EMAIL="loop@localhost" \
  -v "$PWD":/work \
  -v "$PWD/.sandbox/claude-config":/home/node/.claude \
  sambandh-loop loop/loop.sh
