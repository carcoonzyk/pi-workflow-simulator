#!/usr/bin/env bash
# Reproduces the B6 end-to-end evidence (pi-workflow-simulator#23).
#
# It writes only under /mnt/tmp (the project forbids /tmp) and under this directory:
#   raw/cli-<id>.log          command, stdout, stderr and the real exit code
#   reports/<id>/report.json  the report the CLI actually wrote, archived verbatim
#
# The child runs with an empty environment except PATH/HOME so agent discovery can
# only see the fixture catalog, never the developer's ~/.pi.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
EVIDENCE="$ROOT/docs/evidence/B"
WORK="${WORK:-/mnt/tmp/pws-b6-evidence}"
NODE="${NODE:-/usr/bin/node}"
BIN="$ROOT/bin/pi-workflow-simulator.mjs"

rm -rf "$WORK"
mkdir -p "$WORK/home" "$WORK/project/.pi/agents"
for name in worker reviewer oracle; do
  printf -- '---\nname: %s\ndescription: %s role for the B6 evidence run.\n---\n' "$name" "$name" \
    > "$WORK/project/.pi/agents/$name.md"
done

cases=(
  "exit-0 outcomes/ok-false.ts"
  "exit-1 outcomes/mismatch.ts"
  "exit-2 errors/invalid-entry-scenario.ts"
  "exit-3 unsupported/host.ts"
  "exit-4 errors/unknown-call.ts"
)

for entry in "${cases[@]}"; do
  # shellcheck disable=SC2086  # deliberate splitting: each row is "<id> <relative scenario file>"
  set -- $entry
  id="$1"; file="$2"
  env -i PATH=/usr/bin:/bin HOME="$WORK/home" "$NODE" "$BIN" \
    run "$ROOT/scenarios/e2e/$file" --cwd "$WORK/project" --json \
    > "$WORK/$id.json" 2> "$WORK/$id.err"
  code=$?
  {
    echo "# $id: $file"
    echo "\$ env -i PATH=/usr/bin:/bin HOME=$WORK/home $NODE $BIN run $ROOT/scenarios/e2e/$file --cwd $WORK/project --json"
    echo "# exit=$code"
    echo "--- stdout"
    cat "$WORK/$id.json"
    echo "--- stderr"
    cat "$WORK/$id.err"
  } > "$EVIDENCE/raw/cli-$id.log"
  report="$("$NODE" -e 'const fs=require("node:fs");try{const j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));process.stdout.write(j.artifacts?j.artifacts.reportPath:"")}catch{process.stdout.write("")}' "$WORK/$id.json")"
  if [ -n "$report" ]; then
    mkdir -p "$EVIDENCE/reports/$id"
    cp "$report" "$EVIDENCE/reports/$id/report.json"
    echo "report: $report" >> "$EVIDENCE/raw/cli-$id.log"
  fi
  echo "$id exit=$code"
done
