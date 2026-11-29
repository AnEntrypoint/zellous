F=docs/PENDING_VALIDATION.md
ARCHIVE=docs/notes/ledger-archive.md
ZERO=0000000000000000000000000000000000000000
fail=0
ledger_at() { { git show "$1:$F" 2>/dev/null; git show "$1:$ARCHIVE" 2>/dev/null; }; }
while read local_ref local_sha remote_ref remote_sha; do
  [ "$local_sha" = "$ZERO" ] && continue
  new=$(ledger_at "$local_sha")
  if [ "$remote_sha" != "$ZERO" ]; then
    oldn=$(ledger_at "$remote_sha" | wc -l)
    newn=$(ledger_at "$local_sha" | wc -l)
    if [ "$newn" -lt "$oldn" ]; then
      echo "pre-push: $F and $ARCHIVE together shrink from $oldn to $newn lines; refusing" >&2
      fail=1
    fi
    range="$remote_sha..$local_sha"
  else
    range="$local_sha"
  fi
  cited=$(git log --format=%B "$range" 2>/dev/null | grep -io 'ledger[^.]*' | grep -o '[0-9]\+' | sort -un)
  for n in $cited; do
    printf '%s\n' "$new" | grep -q "^$n\. " || { echo "pre-push: a commit cites ledger entry $n but neither $F nor $ARCHIVE has entry $n; refusing" >&2; fail=1; }
  done
done
exit $fail
