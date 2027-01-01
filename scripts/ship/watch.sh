[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ZELLOUS=$(cd "$HERE/../.." && pwd)
DETACH=0
if [ "${1:-}" = --detach ]; then DETACH=1; shift; fi
SHA=$(git -C "$ZELLOUS" rev-parse "${1:?usage: watch.sh [--detach] <pushed sha> [design sha] [wireweave sha]}")
pinned() { git -C "$ZELLOUS" show "$SHA:docs/nostr-chat/index.html" | grep -o "$1@[0-9a-f]\{40\}" | sed -n 1p | cut -d@ -f2; }
DESIGN=${2:-$(pinned design)}
WW=${3:-$(pinned wireweave)}
BUILD=$(node "$HERE/build-id.mjs" "$SHA")
BRANCH=${SHIP_BRANCH:-main}
OUT_DIR=${SHIP_RESULTS:-$ZELLOUS/.ship}
mkdir -p "$OUT_DIR"
OUT="$OUT_DIR/${SHA:0:7}.result"
if [ "$DETACH" = 1 ]; then
  : > "$OUT"
  setsid nohup bash "$0" "$SHA" "$DESIGN" "$WW" > /dev/null 2>&1 < /dev/null &
  echo "$OUT"
  exit 0
fi
: > "$OUT"
START=$(date +%s)
log() { echo "$(date -u +%H:%M:%S) $*" >> "$OUT"; }
finish() {
  log "RESULT $1 elapsed=$(( $(date +%s) - START ))s"
  [ "$1" = OK ] || [ "$1" = SUPERSEDED ]
  exit $?
}
TO="timeout 60"
CURL="curl -s --max-time 20"
cd "$ZELLOUS"
log "watching $SHA design=${DESIGN:0:7} wireweave=${WW:0:7}"
RUN_OK=0
LAST_STATE=""
for i in $(seq 1 270); do
  RUNS=$($TO gh run list --workflow gh-pages.yml --limit 30 --json databaseId,status,conclusion,headSha --jq ".[]|select(.headSha==\"$SHA\")|[.databaseId,.status,(.conclusion//\"\")]|@tsv" 2>/dev/null)
  if [ -n "$RUNS" ]; then
    STATE=$(echo "$RUNS" | tr '\t\n' ' ')
    if [ "$STATE" != "$LAST_STATE" ]; then log "runs: $STATE"; LAST_STATE=$STATE; fi
    if echo "$RUNS" | awk -F'\t' '$3=="success"{f=1} END{exit !f}'; then RUN_OK=1; break; fi
    if ! echo "$RUNS" | awk -F'\t' '$2!="completed"{f=1} END{exit !f}'; then
      HEAD_NOW=$($TO git ls-remote origin "$BRANCH" | cut -f1)
      if [ "$HEAD_NOW" != "$SHA" ]; then log "a newer push (${HEAD_NOW:0:7}) superseded this one; its own watch verifies it"; finish SUPERSEDED; fi
      ID=$(echo "$RUNS" | head -1 | cut -f1)
      log "failed jobs and steps:"
      $TO gh run view "$ID" --json jobs --jq '.jobs[]|select(.conclusion!="success")|"  "+.name+": "+.conclusion+" steps failed: "+([.steps[]|select(.conclusion=="failure")|.name]|join(", "))' >> "$OUT" 2>&1
      FAILLOG=$($TO gh run view "$ID" --log-failed 2>&1)
      log "failure lines:"
      echo "$FAILLOG" | grep -E "FAIL|##\[error\]|LINT FAILED|is not defined|Error|error:" | cut -c1-240 | head -30 >> "$OUT"
      log "log tail:"
      echo "$FAILLOG" | tail -15 | cut -c1-240 >> "$OUT"
      finish FAIL
    fi
  fi
  sleep 8
done
[ "$RUN_OK" = 1 ] || { log "no successful pages run for $SHA after 36 minutes"; finish FAIL; }
log "CI build and deploy succeeded"
if [ "$BRANCH" != main ]; then log "branch $BRANCH: nothing is deployed from it, no pin or live check"; finish OK; fi
OK_PINS=0
for i in $(seq 1 40); do
  P=$($CURL "https://anentrypoint.github.io/zellous/nostr-chat/?cb=$(date +%s%N)")
  D=$(echo "$P" | grep -o 'content="design@[0-9a-f]\{40\}' | sed -n 1p | cut -d@ -f2)
  W=$(echo "$P" | grep -o ' wireweave@[0-9a-f]\{40\}' | sed -n 1p | cut -d@ -f2)
  if [ "$D" = "$DESIGN" ] && [ "$W" = "$WW" ] && echo "$P" | grep -q "name=\"zellous-build\" content=\"$BUILD\""; then OK_PINS=1; break; fi
  sleep 8
done
[ "$OK_PINS" = 1 ] || { log "deployed page is not this commit's (design ${D:-none} wireweave ${W:-none}, wanted build $BUILD)"; finish FAIL; }
log "LIVE_PINS_MATCH design=$DESIGN wireweave=$WW build=$BUILD"
if [ -z "${CHROME_EXE:-}" ] && [ -x /usr/bin/chromium ]; then export CHROME_EXE=/usr/bin/chromium; fi
live_ok() { echo "$LIVE" | grep -q '"ready":true' && echo "$LIVE" | grep -q '"errs":\[\]' && echo "$LIVE" | grep -q "\"build\":\"$BUILD\""; }
LIVE=$(timeout 150 node "$HERE/live.mjs" "$BUILD" 2>&1 | tail -3)
log "$LIVE"
if ! live_ok; then
  log "live check failed right after deploy (Pages edge still serving the old tree); retrying once in 60 s"
  sleep 60
  LIVE=$(timeout 150 node "$HERE/live.mjs" "$BUILD" 2>&1 | tail -3)
  log "$LIVE"
fi
live_ok || finish FAIL
dialogs() { DIALOGS=$(timeout 330 node "$HERE/dialogs.mjs" --deployed 2>&1); echo "$DIALOGS" | tail -1 | grep -q '^DIALOGS_OK'; }
if ! dialogs; then
  log "$(echo "$DIALOGS" | grep -E '^FAIL|DIALOGS' | head -8 | cut -c1-240)"
  log "dialog check failed; retrying once in 60 s"
  sleep 60
  dialogs || { log "$(echo "$DIALOGS" | grep -E '^FAIL|DIALOGS' | head -8 | cut -c1-240)"; finish FAIL; }
fi
log "$(echo "$DIALOGS" | tail -1)"
finish OK
