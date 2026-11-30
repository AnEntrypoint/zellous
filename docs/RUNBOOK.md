# Runbook

## Shipping: push now, verify in the background

`sh scripts/ship/ship.sh "<message citing ledger N>"` runs the static gates (pin consistency, lint, vendor manifest: about 5 s), pushes design when it changed, waits for jsdelivr to serve the pinned SHAs, rewrites the pins, pushes zellous and then **starts `scripts/ship/watch.sh` detached and returns**. The browser witnesses (`kinds`, `isolation`, `redraw`, `roundtrip`, `sweep`) are not run locally any more: the `witness` job of `.github/workflows/gh-pages.yml` runs them before the deploy, so a failing witness blocks the deploy and is read from the watch result.

- **The result file** is `.ship/<sha7>.result` (gitignored; `SHIP_RESULTS` moves it). `watch.sh` appends timestamped lines (CI run states, then the deployed page pins, then the `live.mjs` boot check) and ends with `RESULT OK`, `RESULT SUPERSEDED` (a newer push cancelled this run; that push's own watch verifies the newer head; exit 0) or `RESULT FAIL` (exit 1) with the failed jobs, failed steps and the tail of the failed log. Read it with `cat .ship/<sha7>.result`; the process runs `setsid nohup` and survives the terminal.
- **Start the next change immediately.** The watch reads only the pushed SHA and the deployed page, never the working tree.
- **Batch independent changes.** `SHIP_PUSH=0 sh scripts/ship/ship.sh "<message>"` runs the static gates and commits (design and zellous) without pushing or pinning; commit as many independent changes as you like that way, then one plain `sh scripts/ship/ship.sh "<message>"` pushes every commit together and starts a single CI run and watch. Changes that depend on each other's verified result belong in separate pushes.
- **Options.** `SHIP_WATCH=none` pushes and prints the `watch.sh` command instead of starting it (run it yourself as a background task); `SHIP_WATCH=foreground` waits like the old flow; `SHIP_LOCAL_WITNESS=1` runs the five browser witnesses locally before pushing (about 7 minutes: kinds 13 s, isolation 87 s, redraw 89 s, roundtrip 3 s, sweep 219 s).
- **Red-main alert.** The last job of the workflow, `main-status`, runs on every run for `main`: when any of `check`, `witness` (every leg) or `build-and-deploy` failed it opens one issue labelled `red-main` ("main is red at <sha7>" with the failed jobs and the run URL) or, when one is already open, adds a comment; when the next run is green it comments and closes it. Cancelled or skipped runs (a newer push superseded them) change nothing. Rehearse it with `gh workflow run gh-pages.yml --ref main -f simulate=red` (the `check` job fails on purpose, nothing deploys), then run the workflow again with the default input to close the issue.
- **CI shape.** `check` (about 20 s) and the `witness` matrix run in parallel: `kinds and roundtrip`, `isolation`, `redraw` in two parts (`REDRAW_PART=ui` and `voice`) and the sweep in 6 shards per viewport (`SWEEP_VP` and `SWEEP_SHARD=<k>/6`, surfaces dealt round robin by index), then `build-and-deploy`. To run one shard locally: `SWEEP_VP=desktop SWEEP_SHARD=2/6 node scripts/ship/sweep.mjs`.
- **Rehearsing a red run.** Push a deliberately broken commit to a branch named `rehearsal/<name>` (`git push origin <local>:rehearsal/<name>`): the workflow runs there with its own concurrency group, nothing deploys, and `main-status` opens a `red-rehearsal` issue. Follow it with `SHIP_BRANCH=rehearsal/<name> bash scripts/ship/watch.sh <sha> x x`, then delete the branch (`git push origin --delete rehearsal/<name>`) and close the issue. Never push to `main` to rehearse.
- **Reading a FAIL.** The failed job name says which gate: `check` (pins, vendor manifest, lint), `witness` (the step name is the script), `build-and-deploy`. Fix forward in a new change and ship again, or revert; `main` carries the failed commit but the Pages site still serves the last good deploy, because deploy `needs` check and witness.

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
- Never run a witness against the public room: use a throwaway server or the local `EphemeralRelay`. The live bridged server (id starting `988af764`, or containing `discord-<digits>`; more via `LIVE_SERVER_IDS=prefix,prefix`) carries fake-mic tones into Discord. `guardLive` in `scripts/ship/rig.mjs` refuses (exit 2) every join of such an id in `voice-room-rig.mjs joinServer`, and every caller-supplied server id in `bridge-sender.mjs`, `clip-e2e.mjs` and `radio-e2e.mjs` (they cannot prove it is throwaway), unless `LIVE_VOICE_OK=1` is set, which is only for after the owner has been told in the conversation. `bridge-sender.mjs` with no `BRIDGE_SERVER_ID` now makes a throwaway server on the local relay. Scratch scripts outside the repo are not guarded: copy the guard or do not name the live id.

## Disk and browser leftovers

- `scripts/ship/voice-room.mjs clip` and `sbui` need `CHROME_EXE` (this host has no Playwright browser: `/usr/bin/chromium`); the ship watcher's `live.mjs` needs it too, so export it before `ship.sh`. `WITNESS_BASE=https://anentrypoint.github.io/zellous/nostr-chat/` points the same scenario at the deployed page (real relays and Blossom, throwaway server).
- `scripts/ship/radio-e2e.mjs` drives a probe server's radio from a headless admin client (on with url, name and volume, volume change, off, on again, off, then a member who is refused and whose forged event must be ignored) and prints timestamped `RADIO_E2E at=... step=... eventId=...` lines for the bridge side to match. Inputs: `E2E_RELAY`, `E2E_SERVER_ID`, `E2E_STREAM_URL`, `OWNER_KEY_FILE` (a file holding the owner key as 64 hex characters, read locally and never printed), optional `E2E_CHANNEL` (default the first voice channel), `E2E_HOLD_MS`, `WITNESS_BASE` (a deployed page; needs a wss relay). `E2E_SELF_TEST=1` runs it against a local relay with no bridge; with no inputs it prints `RADIO_E2E_NOT_RUN` and exits 0.
- Each `scripts/ship/voice-room.mjs` run leaves Chromium profiles of about 100 MB in `OUT_DIR` or the temp directory: `rm -rf <dir>/voice-room-*` between batches. A full disk makes every later run exit at once.
- Orphaned `ms-playwright` Chromium processes: stop only those (match `*ms-playwright*` on the command line).
- `git checkout -- <file>` restores a file truncated by a full disk.

## Procedures moved out of AGENTS.md (unchanged text)

### wireweave is pinned to a commit on jsdelivr's `/gh/` CDN

The inline importmap injector in `docs/nostr-chat/index.html` maps the bare specifier `wireweave` to

`https://cdn.jsdelivr.net/gh/AnEntrypoint/wireweave@5cd114d30c4263d6345d7613ebb779590e640e76/src/index.js`

`docs/js/bridge/boot-status.js` does `await import('wireweave')` (its `loadProtocol()`, called from `docs/js/wireweave-bridge.js`), and the bridge calls `mod.createWireweave({...})`. `package.json` carries no `wireweave` entry.

**The entry is pinned to a commit SHA, not `@main`.** A mixed-version jsdelivr tree (wireweave `src/` files resolved from different commits) broke boot; the pin makes the loaded tree one fixed commit. A wireweave push does not change zellous until zellous bumps the pin.

The wireweave SHA lives at these sites, which must move together:
- `docs/nostr-chat/index.html`: the `wireweave:` entry of the injector's `imports` map (`scripts/ship/pin.mjs <design sha> <wireweave sha>` rewrites it, together with the importmap `integrity` map).
- `scripts/dev-server.mjs`: `CDN_WIREWEAVE`, which `npm run dev:local` rewrites to the sibling checkout. `pin.mjs` does not touch it; change it by hand.

**Bump procedure:**
1. Commit and push `AnEntrypoint/wireweave` to `main`; take the full 40-character SHA.
2. Replace the SHA at both sites (`pin.mjs` for the page, by hand for the dev server). Confirm with a codesearch literal for `wireweave@` that the SHA appears only at those sites and in the documentation that quotes it (`README.md`, this file).
3. Re-verify boot against the production CDN path (not `--local`) in a fresh browser session with an empty HTTP cache: `window.appReady===true`, zero console errors (Google Fonts failures excepted), `window.__boot` not in the failed state.
4. Commit the bump in zellous.

**Tradeoffs.** Boot depends on `cdn.jsdelivr.net` being reachable. If the protocol layer fails to load, `boot-status.js` calls `window.__boot?.fail(...)` and the bridge rethrows; wireweave is the whole protocol layer, so there is no degraded mode. To test an unpinned or local wireweave, run `npm run dev:local`, which repoints the importmap at the sibling `wireweave` checkout (`../wireweave`, or `WIREWEAVE_DIR`).

wireweave takes its dependencies by injection (`createWireweave({ nostrTools, xstate, storage, ... })`; `NostrAuth` throws `nostrTools required`), and every module under its `src/` imports only relative siblings. The CDN entry therefore emits no bare specifier; `nostr-tools` and `xstate` keep their local `../vendor/` entries.

### Verification (live runs only)

No hard-coded validations and no test files. Verify behaviour by running the real system and reading the observed output. Do not add test suites or assertion files. The ship gate under `scripts/ship/` and the `check` job of `.github/workflows/gh-pages.yml` (pin consistency, vendor manifest, undefined-name lint at the pinned design and wireweave SHAs, which deploy waits for) are the one sanctioned exception: tooling that runs the real system or checks pins and hashes, never a unit test of logic.

- One-off live browser checks use the gm `crawl` verb with `engine=cdp`; repeatable witnesses are the scripts under `scripts/ship/` (see Ship gate). The body is plain text: first line `engine=cdp`, then `url=<absolute URL>`, `wait=<ms>` (about 6000 for the app to boot), and `eval=<js>` (the value is returned). Example: `engine=cdp\nurl=https://anentrypoint.github.io/zellous/nostr-chat/\nwait=6000\neval=JSON.stringify({appReady: window.appReady})`.
- Parse-check a file with `node --check <file>`.
- Report what you observed, with the command and its output. Do not summarise a result you did not see.
- The legacy hidden auth modal in `docs/nostr-chat/index.html` still has a `.modal-btn.danger` "Logout" button (`#nostrLogoutBtn`), so selectors for the `ui.confirm` dialog must be scoped to `[role=alertdialog]`.
- Chat history loads with `limit: 50` and no `since`; the live subscription starts at `since: now`. A message published with a back-dated `created_at` is visible only after a reload, so account for that when probing anything time-based.
- Not witnessed by any agent; needs a human on real hardware: iOS Safari safe-area and zoom, the on-screen keyboard, landscape on a notched iPhone, fling-scroll, long-press and swipe on message actions, and the left-edge drawer swipe. Say so in any report about mobile behaviour.

Operator procedures (a stopped ship, a bad pin, a stuck deploy, relay or jsdelivr outages, disk cleanup) are in `docs/RUNBOOK.md`.

Deploy runs on every push to `main` (`.github/workflows/gh-pages.yml`). It is the only workflow; there is no CI validation job.

### Working discipline

- **Scripts are files, not heredocs.** Write a script with the gm `write_file` verb or Write, then run it in a separate short command. A long quoted heredoc that writes and runs a script in one call trips Claude Code's unparseable-command prompt and blocks the session. Scratch lives under the session scratchpad (the session scratchpad directory the harness names). Launch every browser with a fixed `--user-data-dir` under that scratchpad and reuse it; never scan `/config` with `find -name SingletonLock` (it saturated the CPU). `scripts/ship/*.mjs` use `chromium.launch`, which makes its own throwaway profile, so they need no scan.

- **Never post to the public room from a witness.** `ZELLOUS_PUBLIC_SERVER_ID` is a real shared room that strangers read.
  - Witnesses that send messages, polls, reactions, joins or typing use a throwaway server (`window.__zellous.servers.create(name)` in a fresh context, a second identity joins with `servers.join(serverId,{name})`), or the local relay: `scripts/dev-server.mjs` plus a wireweave `EphemeralRelay` with a page init script that rewrites every `wss://` WebSocket to `ws://127.0.0.1:<port>` (an https page cannot reach a local ws relay, so serve `docs/` over http for that).
  - Reading the public room (screenshots, computed styles) is fine; a DM between two throwaway keys is fine. Two earlier witnesses (a poll, its vote and a reaction) did post there and cannot be unposted.
- **Seeding history:** `chat.send` is limited to 5 per 10 s in the client, so seed long threads by signing kind 42 events (tag `['e', sha256(serverId+':'+channelId), '', 'root']`) and publishing them over one websocket to the local relay; history loads the newest 50 on open and the rest arrives by subscription.

- Never write `docs/PENDING_VALIDATION.md` from a paged read (gm `read_file` returns one page of a long file; writing it back truncated the ledger once). Append with a shell `cat >>`. `scripts/ship/prepush.sh` is the pre-push hook (install with `sh scripts/ship/install-hooks.sh`): it refuses a push where that file has fewer lines than the remote, and a push whose commit messages cite `ledger N` for an N with no `N. ` entry in the file.

- Under concurrent pushes to `design` or `zellous`, fetch, check the diff for disjoint changes and re-apply; don't force-push. Don't trust a `prd-resolve` success response alone under concurrent load; spot-check `.gm/prd.yml`.
- A fix round is evidence of progress, not convergence. Re-verify fixes with a reviewer that reads only the diffs.
- A "surely fine" mechanical deletion (a script tag and its module) still needs the live boot witness, not just a parse-check.

Dated audit narratives, fixed-bug notes and the learning-audit log are in `docs/notes/agents-history.md`.

## Running the opt-in witnesses that need another Node or a sibling checkout

- `account-relays.mjs` aborts on Node 24 (better-sqlite3 11.10.0 asserts in its Statement destructor at teardown, ledger 289). Use Node 22 in user space: `unset NPM_CONFIG_PREFIX; . $NVM_DIR/nvm.sh; nvm install 22` (remove with `nvm uninstall 22`), build the relay packages for it in a separate directory (`mkdir relay-impl; cp package.json package-lock.json relay-impl; cd relay-impl; PATH=<node22 bin>:$PATH npm ci --omit=optional`) and run `PATH=<node22 bin>:$PATH RELAY_IMPL_DIR=<relay-impl> CHROME_EXE=... node scripts/ship/account-relays.mjs`; it prints `ACCOUNT_RELAYS_OK`. The repo's own `node_modules` stays built for Node 24.
- `parity.mjs` needs game-3's `scripts/ui.js` and `scripts/lib/discord.js` in `GAME3_DIR` (or `../game-3`); without them it prints `PARITY_NOT_RUN` with the missing files and exits 0 (owner-held input, ledger 303). `thread-catchup.mjs` likewise prints `THREAD_CATCHUP_NOT_RUN` without a `SPEECH_DIR` of real speech wav clips. game-3 is the Spawn-hosted reference interface, not a repository of this organisation (see ledger 289); without a copy of its `scripts/ui.js` the witness cannot run.
