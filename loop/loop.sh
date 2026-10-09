#!/usr/bin/env bash
# Runs inside the sandbox container. One fresh Claude session per iteration.
set -u
PHASE="${PHASE:?set PHASE, e.g. C1}"
MAX_ITER="${MAX_ITER:-40}"
ITER_TIMEOUT="${ITER_TIMEOUT:-50m}"

for i in $(seq 1 "$MAX_ITER"); do
  before=$(git rev-parse HEAD)
  echo "=== iteration $i/$MAX_ITER $(date '+%F %T') ===" | tee -a loop.log
  out=$(timeout "$ITER_TIMEOUT" claude -p "$(sed "s/{{PHASE}}/$PHASE/g" PROMPT.md)" \
        --dangerously-skip-permissions 2>&1 | tee -a loop.log)
  echo "$out" | grep -q '^ALL_DONE' && { echo "all tasks done"; exit 0; }
  echo "$out" | grep -q '^BLOCKED' && { echo "blocked, see PROGRESS.md"; exit 2; }
  if [ "$(git rev-parse HEAD)" = "$before" ]; then
    echo "no commit this iteration, stopping" | tee -a loop.log
    exit 3
  fi
done
echo "iteration cap reached"
