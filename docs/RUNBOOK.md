# Runbook

Operator procedures for the ship gate and the Pages deploy. The gate itself is described in `AGENTS.md` (Ship gate).

## A ship stopped

- `SHIP BLOCKED` before `DESIGN_PUSHED`: nothing was pushed. Fix the named check and run `sh scripts/ship/ship.sh "<message>"` again. `eslint is not installed` means `npm ci` has not been run; `design checkout not found` means set `DESIGN_DIR`.
- Stopped after `DESIGN_PUSHED <sha>`: design is on `main` but zellous is not pinned to it, so the live site is unchanged. Re-run the ship (it finds the design tree clean and carries on from the wait for jsdelivr), or undo the design change with the `git -C <design> revert <sha> && git push` line the ship printed.
- `COLD <url>`: jsdelivr has not served the new SHA after about 4 minutes. Open the URL; when it answers 200 re-run the ship. A purge is `https://purge.jsdelivr.net/gh/AnEntrypoint/<repo>@<sha>/<path>`.
- `origin main is not <sha>`: another push landed between the commit and the check. Fetch, look at the diff, re-apply, ship again. Never force-push.

## A bad pin reached production

1. `git revert <the pin commit>` (the commit `pin.mjs` made; it holds the page, the importmap integrity map, `site/theme.mjs` and the docs that quote the SHA) and push. The `check` job and the deploy run as for any push.
2. Confirm: `curl -s https://anentrypoint.github.io/zellous/nostr-chat/ | grep -o 'wireweave@[0-9a-f]\{40\}\|design@[0-9a-f]\{40\}' | sort -u`.
3. `node scripts/ship/live.mjs` boots the deployed page and must print `LIVE {"ready":true ...`.

## The deploy is stuck or failed

- The workflow is `.github/workflows/gh-pages.yml`: job `check` (pin consistency, vendor manifest, undefined-name lint at the pinned design and wireweave SHAs), then `build-and-deploy`. A red `check` blocks the deploy by design.
- A failed deploy retries in the run and then re-dispatches once (`attempt=2`). By hand: `gh workflow run gh-pages.yml --ref main -f attempt=2`.
- `simulate` (`retry`, `redispatch`) is only for rehearsing the retry path; leave it `none`.
- A newer push cancels a running deploy (`concurrency: pages`); the newest run wins.

## Relays or jsdelivr are down

- jsdelivr down: the app cannot boot (wireweave and the design kit load from it at the pinned SHAs); nothing in this repo fixes that. The ship waits up to 4 minutes per file and then stops with `COLD`.
- A public relay down: the app keeps working on the others; `scripts/ship/relay-probe.mjs` reads (never publishes) what each relay accepts.
- Never run a witness against the public room: use a throwaway server or the local `EphemeralRelay`.

## Disk and browser leftovers

- Each `scripts/ship/voice-room.mjs` run leaves Chromium profiles of about 100 MB in `OUT_DIR` or the temp directory: `rm -rf <dir>/voice-room-*` between batches. A full disk makes every later run exit at once.
- Orphaned `ms-playwright` Chromium processes: stop only those (match `*ms-playwright*` on the command line).
- `git checkout -- <file>` restores a file truncated by a full disk.
