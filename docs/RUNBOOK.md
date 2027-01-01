# Runbook

## Shipping: push now, verify in the background

Since 2026-12-04 every commit in zellous, design and wireweave is pushed to `main` at once by the `post-commit` hook, so a commit is live. Push design and wireweave first (committing does), wait for jsdelivr to serve their SHAs, put `pin.mjs`'s rewrite in the same zellous commit as the code that needs them, and after the commit run `bash scripts/ship/watch.sh HEAD`: it waits for the CI run, for the deployed page to name this commit's pins and build folder, and runs `live.mjs`, which fails on any error in the console (relays that refuse a connection are listed apart). `ship.sh` still runs the gates in one go.

`sh scripts/ship/ship.sh "<message citing ledger N>"` runs the static gates (pin consistency, lint, vendor manifest) and the browser witnesses on this host (`scripts/ship/witness.sh`: `kinds`, `roundtrip`, `isolation`, `redraw` in two parts and the sweep in 12 shards, about 7 minutes with `WITNESS_JOBS=2`), pushes design when it changed, waits for jsdelivr to serve the pinned SHAs, rewrites the pins, pushes zellous and then **starts `scripts/ship/watch.sh` detached and returns**. A failing leg blocks the push; its log is `.ship/witness/<leg>.log`.

- **The result file** is `.ship/<sha7>.result` (gitignored; `SHIP_RESULTS` moves it). `watch.sh` appends timestamped lines (CI run states, then the deployed page pins, then the `live.mjs` boot check) and ends with `RESULT OK`, `RESULT SUPERSEDED` (a newer push cancelled this run; that push's own watch verifies the newer head; exit 0) or `RESULT FAIL` (exit 1) with the failed jobs, failed steps and the tail of the failed log. Read it with `cat .ship/<sha7>.result`; the process runs `setsid nohup` and survives the terminal.
- **Start the next change immediately.** The watch reads only the pushed SHA and the deployed page, never the working tree.
- **Commit before every window.** Both ways of starting one commit and push the working tree of the three checkouts first (`scripts/ship/commit-tree.sh`: lint here and the tests in wireweave before their commits, a new file under a code directory must be `git add`ed) and name the commits in their output as `WINDOW_COMMIT <repo> <sha>`: `sh scripts/ship/ship.sh "<message>"` for a ship, `bash scripts/ship/window.sh <name> <body.sh>` for any other window (detached through the gate ticket; the log starts with the commits and ends with `PART_DONE <0|1>`). Set `WINDOW_MESSAGE` to name the commit.
- **Options.** `SHIP_WATCH=none` pushes and prints the `watch.sh` command instead of starting it; `SHIP_WATCH=foreground` waits like the old flow. The witnesses run through the hyperagent gate ticket when `../hyperagent/scripts/gate-ticket.cjs` exists (`GATE_TICKET` moves it), which skips a window whose inputs (`witness.sh --key`: app sources, ship scripts, design dist, wireweave src) already passed. `SHIP_LOCAL_WITNESS=0` skips them and is only for a change they cannot read, such as prose.
- **Red-main alert.** The last job of the workflow, `main-status`, runs on every run for `main`: when `build-and-deploy` failed it opens one issue labelled `red-main` or, when one is already open, adds a comment; when the next run is green it comments and closes it. Cancelled or skipped runs change nothing.
- **CI shape.** One job builds the site and deploys Pages. CI runs no checks.
- **Reading a FAIL.** `SHIP BLOCKED` names the local gate that failed and nothing was pushed. `RESULT FAIL` in the watch result is the CI build or deploy, the deployed pins or the live boot check. To run one shard alone: `SWEEP_VP=desktop SWEEP_SHARD=2/6 node scripts/ship/sweep.mjs`.

Operator procedures for the ship gate and the Pages deploy. The gate itself is described in `AGENTS.md` (Ship gate).

## A ship stopped

- `SHIP BLOCKED` before `DESIGN_PUSHED`: nothing was pushed. Fix the named check and run `sh scripts/ship/ship.sh "<message>"` again. `eslint is not installed` means `npm ci` has not been run; `design checkout not found` means set `DESIGN_DIR`.
- Stopped after `DESIGN_PUSHED <sha>`: design is on `main` but zellous is not pinned to it, so the live site is unchanged. Re-run the ship (it finds the design tree clean and carries on from the wait for jsdelivr), or undo the design change with the `git -C <design> revert <sha> && git push` line the ship printed.
- `COLD <url>`: jsdelivr has not served the new SHA after about 4 minutes. Open the URL; when it answers 200 re-run the ship. A purge is `https://purge.jsdelivr.net/gh/AnEntrypoint/<repo>@<sha>/<path>`.
- `origin main is not <sha>`: another push landed between the commit and the check. Fetch, look at the diff, re-apply, ship again. Never force-push.

## A bad pin reached production

1. `git revert <the pin commit>` (the commit `pin.mjs` made; it holds the page, the importmap integrity map, the landing pins and the README pin line) and push. The `check` job and the deploy run as for any push.
2. Confirm: `curl -s https://anentrypoint.github.io/zellous/nostr-chat/ | grep -o 'wireweave@[0-9a-f]\{40\}\|design@[0-9a-f]\{40\}' | sort -u`.
3. `node scripts/ship/live.mjs` boots the deployed page and must print `LIVE {"ready":true ...`.

## The deploy is stuck or failed

- The workflow is `.github/workflows/gh-pages.yml`: job `check` (pin consistency, vendor manifest, undefined-name lint at the pinned design and wireweave SHAs), then `build-and-deploy`. A red `check` blocks the deploy by design.
- A failed deploy retries in the run and then re-dispatches once (`attempt=2`). By hand: `gh workflow run gh-pages.yml --ref main -f attempt=2`.
- `simulate` (`retry`, `redispatch`) is only for rehearsing the retry path; leave it `none`.
- A newer push cancels a running deploy (`concurrency: pages`); the newest run wins.

## Relays or jsdelivr are down

- jsdelivr down: the deployed app still boots (it carries wireweave and the design kit); development and the ship gate cannot. The ship waits up to 4 minutes per file and then stops with `COLD`.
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

The import map in `docs/nostr-chat/index.html` maps the bare specifier `wireweave` to

`https://cdn.jsdelivr.net/gh/AnEntrypoint/wireweave@5cd114d30c4263d6345d7613ebb779590e640e76/src/index.js`

`docs/js/bridge/boot-status.js` does `await import('wireweave')` (its `loadProtocol()`, called from `docs/js/wireweave-bridge.js`), and the bridge calls `mod.createWireweave({...})`. `package.json` carries no `wireweave` entry.

**The entry is pinned to a commit SHA, not `@main`.** A mixed-version jsdelivr tree (wireweave `src/` files resolved from different commits) broke boot; the pin makes the loaded tree one fixed commit. A wireweave push does not change zellous until zellous bumps the pin.

The wireweave pin is chosen in one place, the `wireweave:` entry of the import map's `imports` in `docs/nostr-chat/index.html`. `scripts/dev-server.mjs` reads it from there, and `pin.mjs` writes the "Current pins" line of `README.md`. No other file holds a copy; `pin-check.mjs` fails if one does.

**Bump procedure:**
1. Commit and push `AnEntrypoint/wireweave` to `main`; take the full 40-character SHA.
2. `node scripts/ship/pin.mjs <current design sha> <wireweave sha>`, then `node scripts/ship/pin-check.mjs`.
3. Re-verify boot against the production CDN path (not `--local`) in a fresh browser session with an empty HTTP cache: `window.appReady===true`, zero console errors (Google Fonts failures excepted), `window.__boot` not in the failed state.
4. Commit the bump in zellous.

**Tradeoffs.** Development boot depends on `cdn.jsdelivr.net` being reachable; the deployed page does not. If the protocol layer fails to load, `boot-status.js` calls `window.__boot?.fail(...)` and the bridge rethrows; wireweave is the whole protocol layer, so there is no degraded mode. To test an unpinned or local wireweave, run `npm run dev:local`, which repoints the importmap at the sibling `wireweave` checkout (`../wireweave`, or `WIREWEAVE_DIR`).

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

## The daily opt-in witness run

The user crontab (`/config/crontab`, block `zellous-opt-in-witnesses`) starts `node scripts/ship/scheduled.mjs` daily at 02:00 UTC and appends to `/config/logs/zellous-scheduled.log`. It witnesses the shared checkouts as they are at that moment; the first line of `.ship/scheduled/result.txt` names the heads.
- A red run writes `../hyperagent/specs/zellous-RED-opt-in-witnesses.md` (`ALERT_FILE`), which shows as a spec line in the hyperagent cycle output; a later full green run removes it. A filtered run never removes it.
- Rerun some jobs by name prefix: `node scripts/ship/scheduled.mjs voice-restart account-`.
- A second run while one is going prints `SCHEDULED_SKIPPED`. Scratch goes under `/config/tmp/zl-scheduled` and each job's directory is removed when it ends.
- The account jobs need Node 22 (`NODE22_BIN`) and the relay packages built for it (`RELAY_IMPL_DIR`, default `/config/.cache/zellous-relay-impl-node22`); see the next section.
- Not scheduled: `parity.mjs` (no game-3 copy), `thread-catchup.mjs` (needs a speech corpus), everything that talks to public relays or a live room, and the measurement labs.

## Running the opt-in witnesses that need another Node or a sibling checkout

- `account-relays.mjs` aborts on Node 24 (better-sqlite3 11.10.0 asserts in its Statement destructor at teardown, ledger 289). Use Node 22 in user space: `unset NPM_CONFIG_PREFIX; . $NVM_DIR/nvm.sh; nvm install 22` (remove with `nvm uninstall 22`), build the relay packages for it in a separate directory (`mkdir relay-impl; cp package.json package-lock.json relay-impl; cd relay-impl; PATH=<node22 bin>:$PATH npm ci --omit=optional`) and run `PATH=<node22 bin>:$PATH RELAY_IMPL_DIR=<relay-impl> CHROME_EXE=... node scripts/ship/account-relays.mjs`; it prints `ACCOUNT_RELAYS_OK`. The repo's own `node_modules` stays built for Node 24.
- `parity.mjs` needs game-3's `scripts/ui.js` and `scripts/lib/discord.js` in `GAME3_DIR` (or `../game-3`); without them it prints `PARITY_NOT_RUN` with the missing files and exits 0 (owner-held input, ledger 303). `thread-catchup.mjs` likewise prints `THREAD_CATCHUP_NOT_RUN` without a `SPEECH_DIR` of real speech wav clips. game-3 is the Spawn-hosted reference interface, not a repository of this organisation (see ledger 289); without a copy of its `scripts/ui.js` the witness cannot run.
