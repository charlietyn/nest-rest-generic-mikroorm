#!/usr/bin/env bash
# Compiles the contract's application against the built library, serves it on a real database and runs the
# contract runner against it. Usage: run.sh <postgres|mysql|mssql> [port] [arguments of run.mjs]
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
homologation=${HOMOLOGATION_DIR:-$root/../../.argens-homologation}
export HOMOLOGATION_DIR=$homologation
database=${1:-postgres}; port=${2:-18220}; shift $(( $# < 2 ? $# : 2 ))
results=${CONTRACT_RESULTS:-$homologation/contract/results/mikroorm-$database.json}
cd "$root"
[ -n "${CONTRACT_SKIP_BUILD:-}" ] || { npm run -s build; node_modules/.bin/tsc -p tests/contract/tsconfig.json; }
mkdir -p .contract; log=.contract/server-$database.log
node .contract/server.js "$database" "$port" > "$log" 2>&1 & server=$!
trap 'kill $server 2>/dev/null; wait $server 2>/dev/null || true' EXIT
for _ in $(seq 150); do
  grep -q '^ready' "$log" && break
  kill -0 $server 2>/dev/null || { cat "$log"; exit 2; }
  sleep 0.2
done
grep -q '^ready' "$log" || { cat "$log"; exit 2; }
status=0
node "$homologation/contract/run.mjs" --base-url "http://127.0.0.1:$port" \
  --reset-cmd "curl -sf http://127.0.0.1:$((port + 1))/" --target candidate --check --results "$results" "$@" || status=$?
curl -s "http://127.0.0.1:$((port + 1))/logs" > ".contract/logs-$database.txt" || true
exit $status
