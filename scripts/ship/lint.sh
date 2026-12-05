set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ZELLOUS=$(cd "$HERE/../.." && pwd)
DESIGN=${DESIGN_DIR:-$ZELLOUS/../design}
WIREWEAVE=${WIREWEAVE_DIR:-$ZELLOUS/../wireweave}
ESLINT="$ZELLOUS/node_modules/.bin/eslint"
[ -x "$ESLINT" ] || { echo "eslint is not installed: run npm ci in $ZELLOUS"; exit 1; }
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/design" "$T/zjs" "$T/ww"
cp -r "$DESIGN/src/." "$T/design/"
cp -r "$ZELLOUS/docs/js/." "$T/zjs/"
cp -r "$WIREWEAVE/src/." "$T/ww/"
cd "$T"
rc=0
"$ESLINT" -c "$HERE/eslint.config.mjs" -f json -o "$T/report.json" design zjs ww >"$T/eslint.log" 2>&1 || rc=$?
if [ "$rc" -gt 1 ] || [ ! -s "$T/report.json" ]; then echo "eslint failed with exit $rc:"; head -20 "$T/eslint.log"; exit 1; fi
OUT=$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));for(const f of r)for(const m of f.messages)if(m.fatal||m.ruleId==="no-undef"||m.ruleId==="no-global-assign"||m.ruleId===null)console.log(f.filePath.replace(process.argv[2]+"/","")+":"+m.line+" "+m.message)' "$T/report.json" "$T")
if [ -n "$OUT" ]; then echo "LINT FAILED:"; echo "$OUT"; exit 1; fi
WIREWEAVE_DIR="$WIREWEAVE" node "$HERE/red-text.mjs" || { echo "LINT FAILED: a red check looks for text that is gone"; exit 1; }
WIREWEAVE_DIR="$WIREWEAVE" node "$HERE/pin-exports.mjs" || { echo "LINT FAILED: the page takes a name the pinned library does not export; pin the library in the same commit"; exit 1; }
echo LINT_OK
