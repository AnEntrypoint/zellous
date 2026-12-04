[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
set -euo pipefail
MSG=${1:?usage: ship.sh "<message citing ledger N>"}
HERE=$(cd "$(dirname "$0")" && pwd)
ZELLOUS=$(cd "$HERE/../.." && pwd)
DESIGN=${DESIGN_DIR:-$ZELLOUS/../design}
SHIP_GIT_NAME=${SHIP_GIT_NAME:-$(git config user.name || true)}
SHIP_GIT_EMAIL=${SHIP_GIT_EMAIL:-$(git config user.email || true)}
[ -n "$SHIP_GIT_NAME" ] && [ -n "$SHIP_GIT_EMAIL" ] || { echo "SHIP BLOCKED: set SHIP_GIT_NAME and SHIP_GIT_EMAIL or git config user.name and user.email"; exit 1; }
SHIP_ADD_ZELLOUS=${SHIP_ADD_ZELLOUS:-}
SHIP_ADD_DESIGN=${SHIP_ADD_DESIGN:-}
G="git -c user.name=$SHIP_GIT_NAME -c user.email=$SHIP_GIT_EMAIL"
G_ARGS="-c user.name=$SHIP_GIT_NAME -c user.email=$SHIP_GIT_EMAIL"
T0=$(date +%s)
TLAST=$T0
stamp() { local now; now=$(date +%s); echo "TIMING $1 $((now - TLAST)) s (total $((now - T0)) s)"; TLAST=$now; }
refuse_unexpected_untracked() {
  local dir=$1 allowed=$2 f stray=""
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    case " $allowed " in *" $f "*) ;; *) stray="$stray $f" ;; esac
  done < <(git -C "$dir" ls-files --others --exclude-standard)
  [ -z "$stray" ] || { echo "SHIP BLOCKED: untracked files in $dir not named in SHIP_ADD_*:$stray"; exit 1; }
}
stage_named() {
  local dir=$1 allowed=$2
  git -C "$dir" add -u
  [ -z "$allowed" ] || git -C "$dir" add -- $allowed
}
[ -d "$DESIGN/.git" ] || { echo "SHIP BLOCKED: design checkout not found at $DESIGN (set DESIGN_DIR)"; exit 1; }
WW_PIN=$(grep -o 'wireweave@[0-9a-f]\{40\}' "$ZELLOUS/docs/nostr-chat/index.html" | sed -n 1p | cut -d@ -f2)
[ -n "$WW_PIN" ] || { echo "SHIP BLOCKED: no 40 character wireweave pin in docs/nostr-chat/index.html"; exit 1; }
CURL="curl -s --max-time 20"
TO="timeout 60"
refuse_unexpected_untracked "$ZELLOUS" "$SHIP_ADD_ZELLOUS"
refuse_unexpected_untracked "$DESIGN" "$SHIP_ADD_DESIGN"
(cd "$ZELLOUS" && node "$HERE/pin-check.mjs") || { echo "SHIP BLOCKED: wireweave or design pin differs between files"; exit 1; }
bash "$HERE/lint.sh" || { echo "SHIP BLOCKED: undefined names"; exit 1; }
if [ "${SHIP_LOCAL_WITNESS:-1}" = 1 ]; then
  GATE=${GATE_TICKET:-$ZELLOUS/../hyperagent/scripts/gate-ticket.cjs}
  KEY=$(DESIGN_DIR="$DESIGN" bash "$HERE/witness.sh" --key)
  if [ -f "$GATE" ]; then
    DESIGN_DIR="$DESIGN" GATE_TREE="$KEY" GATE_EXPECT_MB=${GATE_EXPECT_MB:-3000} node "$GATE" run zellous-witness -- bash "$HERE/witness.sh" || { echo "SHIP BLOCKED: a witness leg failed (logs in $ZELLOUS/.ship/witness)"; exit 1; }
  else
    DESIGN_DIR="$DESIGN" bash "$HERE/witness.sh" || { echo "SHIP BLOCKED: a witness leg failed (logs in $ZELLOUS/.ship/witness)"; exit 1; }
  fi
  [ "$(DESIGN_DIR="$DESIGN" bash "$HERE/witness.sh" --key)" = "$KEY" ] || { echo "SHIP BLOCKED: files the witnesses read changed while they ran; commit or put them aside and ship again"; exit 1; }
  stamp local-witnesses
fi
(cd "$ZELLOUS" && node "$HERE/vendor-manifest.mjs") || { echo "SHIP BLOCKED: docs/vendor differs from scripts/ship/vendor.sha256"; exit 1; }
stamp static-gates
if [ "${SHIP_PUSH:-1}" = 0 ]; then
  if [ -n "$(git -C "$DESIGN" status --short)" ]; then stage_named "$DESIGN" "$SHIP_ADD_DESIGN"; git -C "$DESIGN" $G_ARGS commit -q -m "$MSG"; fi
  stage_named "$ZELLOUS" "$SHIP_ADD_ZELLOUS"
  if ! git -C "$ZELLOUS" diff --cached --quiet; then git -C "$ZELLOUS" $G_ARGS commit -q -m "$MSG"; fi
  echo "COMMITTED (not pushed; the next ship without SHIP_PUSH=0 pushes every commit in one go)"
  exit 0
fi
cd "$DESIGN"
if [ -n "$(git status --short)" ]; then stage_named "$DESIGN" "$SHIP_ADD_DESIGN"; $G commit -q -m "$MSG"; fi
git push origin HEAD:main
FULL=$(git rev-parse HEAD)
PREV_DESIGN=$(git rev-parse HEAD~1 2>/dev/null || echo unknown)
echo "DESIGN_PUSHED $FULL (previous $PREV_DESIGN); if a later step fails zellous still pins the old design, to roll back: git -C $DESIGN revert $FULL && git -C $DESIGN push origin HEAD:main"
trap 'echo "SHIP FAILED after design $FULL was pushed; zellous is not yet pinned to it (rollback: git -C $DESIGN revert $FULL)"' ERR
cd "$ZELLOUS"
WW=$WW_PIN
wait200() { for i in $(seq 1 40); do c=$($CURL -o /dev/null -w '%{http_code}' "$1" || true); [ "$c" = 200 ] && return 0; sleep 6; done; echo "COLD $1 $c"; return 1; }
wait200 https://cdn.jsdelivr.net/gh/AnEntrypoint/design@$FULL/dist/247420.js
wait200 https://cdn.jsdelivr.net/gh/AnEntrypoint/design@$FULL/dist/247420.css
wait200 https://cdn.jsdelivr.net/gh/AnEntrypoint/wireweave@$WW/src/index.js
echo GUARD_OK
stamp design-push-and-jsdelivr-wait
node "$HERE/pin.mjs" "$FULL"
stamp pin
stage_named "$ZELLOUS" "$SHIP_ADD_ZELLOUS"
if ! git diff --cached --quiet; then $G commit -q -m "$MSG"; fi
git push origin main
PUSHED=$(git rev-parse HEAD)
[ "$($TO git ls-remote origin main | cut -f1)" = "$PUSHED" ] || { echo "SHIP BLOCKED: origin main is not $PUSHED after the push"; exit 1; }
echo "PUSHED $PUSHED"
stamp push
WANT_WW=$(grep -o 'wireweave@[0-9a-f]\{40\}' docs/nostr-chat/index.html | sed -n 1p | cut -d@ -f2)
case "${SHIP_WATCH:-detached}" in
  none) echo "WATCH_NOT_STARTED run: bash scripts/ship/watch.sh $PUSHED $FULL $WANT_WW" ;;
  foreground) bash "$HERE/watch.sh" "$PUSHED" "$FULL" "$WANT_WW" ;;
  *) RES=$(bash "$HERE/watch.sh" --detach "$PUSHED" "$FULL" "$WANT_WW"); echo "WATCH_STARTED result file: $RES" ;;
esac
