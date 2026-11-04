# Sourced by the host scripts: starts OrbStack and the local Supabase when needed, and writes
# .env.sandbox with the local Supabase addresses rewritten for a container.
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
