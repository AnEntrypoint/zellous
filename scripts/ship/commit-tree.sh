#!/usr/bin/env bash
# What a witness window reads is committed and on origin before it starts: tracked changes in the three checkouts are
# committed (after lint here and the tests in wireweave) and pushed, and the commits are named for the window's log.
# A new file under a code directory is not guessed at: git add it first.
[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
set -euo pipefail
WHY=${1:?usage: commit-tree.sh "<commit message for what is uncommitted>"}
HERE=$(cd "$(dirname "$0")" && pwd)
ZELLOUS=$(cd "$HERE/../.." && pwd)
DESIGN=${DESIGN_DIR:-$ZELLOUS/../design}
WIREWEAVE=${WIREWEAVE_DIR:-$ZELLOUS/../wireweave}
mkdir -p "$ZELLOUS/.ship"
block() { echo "WINDOW BLOCKED: $*"; exit 1; }
for dir in "$WIREWEAVE" "$DESIGN" "$ZELLOUS"; do
  name=$(basename "$dir")
  [ "$(git -C "$dir" rev-parse --abbrev-ref HEAD)" = main ] || block "$name is not on main"
  stray=$(git -C "$dir" ls-files --others --exclude-standard -- scripts docs src test css site)
  [ -z "$stray" ] || block "new files in $name that git add has not named: $(echo $stray)"
  if [ -n "$(git -C "$dir" status --porcelain --untracked-files=no)" ]; then
    case "$dir" in
      "$WIREWEAVE") (cd "$dir" && env -u NPM_CONFIG_PREFIX timeout 600 npm test) > "$ZELLOUS/.ship/commit-tree-wireweave.log" 2>&1 || block "wireweave tests fail (.ship/commit-tree-wireweave.log)" ;;
      "$ZELLOUS") (cd "$dir" && WIREWEAVE_DIR="$WIREWEAVE" sh "$HERE/lint.sh") > "$ZELLOUS/.ship/commit-tree-lint.log" 2>&1 || block "lint fails (.ship/commit-tree-lint.log)" ;;
    esac
    git -C "$dir" add -u
    git -C "$dir" commit -q -m "$WHY"
  fi
  # The post-commit hook pushes at the same moment, so one of the two pushes may lose: origin is what decides.
  pushed=0
  for try in 1 2 3; do
    timeout 90 git -C "$dir" push -q origin HEAD:main 2>/dev/null || true
    [ "$(timeout 60 git -C "$dir" ls-remote origin refs/heads/main | cut -f1)" != "$(git -C "$dir" rev-parse HEAD)" ] || { pushed=1; break; }
    sleep 5
  done
  [ $pushed = 1 ] || block "origin of $name is not at its HEAD after three pushes"
  echo "WINDOW_COMMIT $name $(git -C "$dir" rev-parse HEAD)"
done
