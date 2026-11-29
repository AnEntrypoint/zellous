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
(cd "$ZELLOUS" && node "$HERE/kinds.mjs") || { echo "SHIP BLOCKED: a message kind failed to render locally"; exit 1; }
(cd "$ZELLOUS" && node "$HERE/isolation.mjs") || { echo "SHIP BLOCKED: server isolation failed"; exit 1; }
(cd "$ZELLOUS" && node "$HERE/redraw.mjs") || { echo "SHIP BLOCKED: redraw budget exceeded"; exit 1; }
(cd "$ZELLOUS" && node "$HERE/roundtrip.mjs") || { echo "SHIP BLOCKED: server round trip failed"; exit 1; }
(cd "$ZELLOUS" && node "$HERE/sweep.mjs") || { echo "SHIP BLOCKED: a cancel path failed"; exit 1; }
(cd "$ZELLOUS" && node "$HERE/vendor-manifest.mjs") || { echo "SHIP BLOCKED: docs/vendor differs from scripts/ship/vendor.sha256"; exit 1; }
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
node "$HERE/pin.mjs" "$FULL"
stage_named "$ZELLOUS" "$SHIP_ADD_ZELLOUS"
if ! git diff --cached --quiet; then $G commit -q -m "$MSG"; fi
git push origin main
PUSHED=$(git rev-parse HEAD)
[ "$($TO git ls-remote origin main | cut -f1)" = "$PUSHED" ] || { echo "SHIP BLOCKED: origin main is not $PUSHED after the push"; exit 1; }
echo "PUSHED $PUSHED"
WANT_WW=$(grep -o 'wireweave@[0-9a-f]\{40\}' docs/nostr-chat/index.html | sed -n 1p | cut -d@ -f2)
run_succeeded() { N=$($TO gh run list --workflow gh-pages.yml --commit "$PUSHED" --json conclusion --jq '[.[] | select(.conclusion == "success")] | length' 2>/dev/null); [ "${N:-0}" -ge 1 ]; }
deployed() { run_succeeded || return 1; P=$($CURL "https://anentrypoint.github.io/zellous/nostr-chat/?cb=$(date +%s%N)"); [ "$(echo "$P" | grep -o 'design@[0-9a-f]\{40\}' | sed -n 1p | cut -d@ -f2)" = "$FULL" ] && [ "$(echo "$P" | grep -o 'wireweave@[0-9a-f]\{40\}' | sed -n 1p | cut -d@ -f2)" = "$WANT_WW" ]; }
redispatch() { $TO gh workflow run gh-pages.yml --ref main -f attempt=2 >/dev/null 2>&1 && echo "re-dispatched attempt=2"; }
RUN_FAILED=0
poll() { for i in $(seq 1 $1); do deployed && echo "DEPLOYED $i (pages run for $PUSHED succeeded)" && return 0; if [ $((i % 4)) = 0 ] && [ "$RUN_FAILED" = 0 ]; then C=$($TO gh run list --limit 3 --json headSha,conclusion --jq "[.[] | select(.headSha == \"$PUSHED\" and .conclusion == \"failure\")] | length" 2>/dev/null); if [ "${C:-0}" -ge 1 ]; then echo "run for $PUSHED failed"; RUN_FAILED=1; redispatch; fi; fi; sleep 8; done; return 1; }
if ! poll 60; then
  echo "NOT DEPLOYED after 60 polls: $($TO gh run list --limit 1 --json status,conclusion,databaseId --jq '.[0] | "\(.status)/\(.conclusion)/\(.databaseId)"')"
  [ "$RUN_FAILED" = 0 ] && redispatch
  poll 60 || { echo "DEPLOY FAILED"; exit 1; }
fi
echo LIVE_PINS_MATCH design=$FULL wireweave=$WANT_WW
echo DESIGN=$FULL
node "$HERE/live.mjs" || { echo "LIVE CHECK FAILED"; exit 1; }
