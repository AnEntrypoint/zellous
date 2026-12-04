#!/usr/bin/env bash
# A witness window: commit-tree.sh first, then the body runs detached through the gate ticket. The log opens with the
# commits it ran on and ends with PART_DONE <0 or 1>. In the body: run <name> <command...>, each limited to ${T:-420} s.
[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
set -uo pipefail
NAME=${1:?usage: window.sh <name> <body.sh> [log directory]}
BODY=$(realpath "${2:?usage: window.sh <name> <body.sh> [log directory]}")
HERE=$(cd "$(dirname "$0")" && pwd)
ZELLOUS=$(cd "$HERE/../.." && pwd)
OUT=$(mkdir -p "${3:-$ZELLOUS/.ship/window}" && cd "${3:-$ZELLOUS/.ship/window}" && pwd)
GATE=${GATE_TICKET:-$ZELLOUS/../hyperagent/scripts/gate-ticket.cjs}
[ -f "$GATE" ] || { echo "WINDOW BLOCKED: no gate ticket at $GATE"; exit 1; }
COMMITS=$(bash "$HERE/commit-tree.sh" "${WINDOW_MESSAGE:-work in progress before window $NAME}") || { echo "$COMMITS"; exit 1; }
LOG="$OUT/$NAME.log"
printf '%s\n' "$COMMITS" > "$LOG"
cat > "$OUT/$NAME.sh" <<RUNNER
cd "$ZELLOUS"
export WIREWEAVE_DIR="\${WIREWEAVE_DIR:-$ZELLOUS/../wireweave}" CHROME_EXE="\${CHROME_EXE:-/usr/bin/chromium}" OUT_DIR="\${OUT_DIR:-$OUT}" SHOT_DIR="\${SHOT_DIR:-$OUT}"
mkdir -p "$OUT/terminal-entry"
fail=0
run() { n=\$1; shift; timeout -s KILL "\${T:-420}" "\$@" > "$OUT/$NAME-\$n.log" 2>&1; rc=\$?; echo "\$n \$rc"; grep "^FAIL" "$OUT/$NAME-\$n.log" | cut -c1-300; tail -1 "$OUT/$NAME-\$n.log" | cut -c1-200; [ \$rc = 0 ] || fail=1; }
. "$BODY"
echo PART_DONE \$fail
RUNNER
# Every stream is redirected on the subshell itself, so the caller's pipe closes now and not when the window ends.
(cd "$(dirname "$GATE")/.." && exec setsid nohup node "$GATE" run "zellous-$NAME" -- bash "$OUT/$NAME.sh") >> "$LOG" 2>&1 < /dev/null &
disown
printf '%s\n' "$COMMITS"
echo "WINDOW_LOG $LOG"
