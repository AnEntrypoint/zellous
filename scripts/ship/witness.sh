#!/usr/bin/env bash
[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
set -uo pipefail
ZELLOUS=${ZELLOUS_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}
cd "$ZELLOUS"
DESIGN=${DESIGN_DIR:-$ZELLOUS/../design}
WIREWEAVE=${WIREWEAVE_DIR:-$ZELLOUS/../wireweave}
if [ "${1:-}" = --key ]; then
  {
    find docs/js docs/css docs/vendor scripts site package.json package-lock.json -type f -print0 | sort -z | xargs -0 sha256sum
    sed -E 's/[0-9a-f]{40}//g; s/sha(256|384)-[A-Za-z0-9+\/=]+//g' docs/nostr-chat/index.html | sha256sum
    sha256sum "$DESIGN/dist/247420.js" "$DESIGN/dist/247420.css" | awk '{print $1}'
    find "$WIREWEAVE/src" -type f -print0 | sort -z | xargs -0 sha256sum | awk '{print $1}'
  } | sha256sum | cut -c1-16
  exit 0
fi
export CHROME_EXE=${CHROME_EXE:-/usr/bin/chromium}
OUT=${WITNESS_OUT:-$ZELLOUS/.ship/witness}
mkdir -p "$OUT"
rm -f "$OUT"/*.log "$OUT"/*.status
LEG_TIMEOUT=${WITNESS_LEG_TIMEOUT:-600}
JOBS=${WITNESS_JOBS:-2}
run() {
  local name=$1; shift
  local t0=$(date +%s)
  if timeout "$LEG_TIMEOUT" bash -c "$*" > "$OUT/$name.log" 2>&1; then echo ok > "$OUT/$name.status"; echo "LEG ok   $name $(( $(date +%s) - t0 ))s"
  else echo "fail $?" > "$OUT/$name.status"; echo "LEG FAIL $name $(( $(date +%s) - t0 ))s"; grep -E "FAIL|Error" "$OUT/$name.log" | head -8 | cut -c1-240; fi
}
T0=$(date +%s)
run kinds "node scripts/ship/kinds.mjs"
run csp "node scripts/ship/csp-live.mjs"
run roundtrip "node scripts/ship/roundtrip.mjs"
run isolation "node scripts/ship/isolation.mjs"
run dialogs "node scripts/ship/dialogs.mjs"
run redraw-ui "REDRAW_PART=ui node scripts/ship/redraw.mjs"
run redraw-voice "REDRAW_PART=voice node scripts/ship/redraw.mjs"
for vp in desktop mobile; do
  for i in 1 2 3 4 5 6; do
    while [ "$(jobs -rp | wc -l)" -ge "$JOBS" ]; do wait -n; done
    run "sweep-$vp-$i" "SWEEP_VP=$vp SWEEP_SHARD=$i/6 node scripts/ship/sweep.mjs" &
  done
done
wait
TOTAL=$(ls "$OUT"/*.status | wc -l)
BAD=$(grep -L '^ok$' "$OUT"/*.status | wc -l)
echo "WITNESS legs=$TOTAL failed=$BAD elapsed=$(( $(date +%s) - T0 ))s"
[ "$TOTAL" = 19 ] && [ "$BAD" = 0 ]
