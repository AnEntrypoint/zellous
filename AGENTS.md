# AGENTS.md — Operating Guide for Coding Agents

`CLAUDE.md` only imports this file, so this file is the architecture and operations reference: the Repo shape and Quick path map sections give the layout, `README.md` the product description and `docs/notes/agents-history.md` the dated history.

## Repo shape

Static GH-Pages app under `docs/`. Protocol logic is **`wireweave`**, loaded from the `AnEntrypoint/wireweave` GitHub repo through jsdelivr's `/gh/` CDN and the injected importmap, **pinned to a commit SHA** (`docs/nostr-chat/index.html`).
- No vendored copy of wireweave or of the design kit, no submodule, no runtime npm or unpkg dependency; `package.json` lists exact-pinned `dependencies` (preact, `@preact/signals`, `@preact/signals-core`, htm, xstate, the versions vendored under `docs/vendor`; `npm ci` does not feed the app, `scripts/ship/vendor-manifest.mjs` guards the vendored copies) and exact-pinned devDependencies for the ship tooling (playwright, eslint, ws and the three `@nostr-relay` packages). Window globals are published by `docs/js/bridge/*.js`, run in order by `docs/js/wireweave-bridge.js`.
- No backend, and no build to develop: `docs/` runs as it is. The deploy bundles the app into one file (How `docs/` reaches production).

## What to edit

| Goal | Edit here |
|---|---|
| UI render / layout for the whole app | the `anentrypoint-design` repo's `mountCommunityApp` (see GUI ownership); only `docs/js/sdk-command-palette.js` survives as a subtree mount |
| zellous-side actions and state feeding the SDK | `docs/js/adapter/*.js` and `docs/js/nostr-adapter.js` (adapter contract), `docs/js/ui/ui-actions.js`, `docs/js/state.js`, `docs/css/base.css`, `modals.css`, `overlays.css` |
| Protocol behaviour (Nostr events, voice signalling) | the `AnEntrypoint/wireweave` repo: push to `main`, then bump the pinned SHA in zellous at both sites (see the pin section). A wireweave push alone changes nothing in zellous. |
| Expose or rename a window global | `docs/js/bridge/*.js` (each `install*` publishes its globals; `docs/js/wireweave-bridge.js` mirrors them under `window.__zellous`) |
| Add a vendored dep (not wireweave) | copy the package's built file into `docs/vendor` by hand (from its npm tarball, noting the version in `docs/vendor/README.txt` or the file name), then an entry in the import map of `docs/nostr-chat/index.html` (then `pin.mjs`, which rewrites the policy hash), then `node scripts/ship/vendor-manifest.mjs write` |
| Touch state | `docs/js/state.js` (single source of truth for signals) |
| Improve an SDK component | the `AnEntrypoint/design` repo: `src/components/*.js` and the cssPart (`community.css`, `editor-primitives.css`, `app-shell.css`, `community-app.css`); re-export from `src/components.js`; run `node scripts/build.mjs`; commit the rebuilt `dist/247420.{js,css}` and push to `main`. zellous loads the bundle at a pinned SHA, so the change reaches it only when `sh scripts/ship/ship.sh` bumps the pin (see Kit consumption). |
| Embedding a server in another site | `docs/notes/embed.md` (`?embed=1`) |
| Marketing landing | `docs/index.html` (live) and/or `site/` + `flatspace.config.mjs` (CI-built `dist/`) |

## wireweave is pinned to a commit on jsdelivr's `/gh/` CDN

The import map in `docs/nostr-chat/index.html` maps `wireweave` to

`https://cdn.jsdelivr.net/gh/AnEntrypoint/wireweave@<sha>/src/index.js`

The entry is a commit SHA, never `@main` (a mixed-version tree broke boot). The app page `docs/nostr-chat/index.html` is the only place a pin is chosen: `node scripts/ship/pin.mjs <design sha> <wireweave sha>` rewrites it (with the importmap integrity map), the landing pins and the "Current pins" line in `README.md`; `scripts/dev-server.mjs` reads the page. `pin-check.mjs` fails when a file disagrees or holds its own copy. Never write a pin SHA into prose. The bump procedure, the tradeoffs and `dev:local` are in `docs/RUNBOOK.md`.

## GUI ownership: the SDK owns the whole app

The chat and community GUI is `mountCommunityApp` in the `anentrypoint-design` repo; zellous is a thin consumer: `docs/js/nostr-adapter.js` builds the adapter from one builder per surface in `docs/js/adapter/` and mounts it. Adapter fields, adding a surface and the kit consumption rules (CDN pin, integrity, design tokens, no inline styles) are in `docs/notes/kit-and-modules.md`.

## Verification (live runs only)

No hard-coded validations and no test files: verify by running the real system and reading the observed output, and report the command and its output. Parse-check with `node --check`. Live browser recipes (the gm `crawl` verb, chat history limits, what only real hardware can witness, mobile) are in `docs/RUNBOOK.md`.

## Account configuration, parity and the user panel

The account settings panes (`design/src/components/game3-account.js` over `docs/js/adapter/account.js`, `docs/js/bridge/account.js` and wireweave `src/account.js`) and the game-3 parity closing state are described in `docs/notes/kit-and-modules.md`; `parity.mjs` needs a game-3 checkout (`GAME3_DIR`), which this host does not have.

## Ship gate (`scripts/ship/`)

Tooling, not tests: Every commit is pushed to `main` at once by the post-commit hook (design and wireweave too), so verify after it with `bash scripts/ship/watch.sh HEAD` and fix a red forward; `sh scripts/ship/ship.sh "<message>"` runs the gates and a design and zellous change together; the per-script reference (every flag, budget and measurement) is `docs/notes/ship-gate.md`, operator procedures are `docs/RUNBOOK.md`.
- Order: pin-check (`pin-check.mjs`), `lint.sh`, the browser witnesses (`witness.sh`, 19 legs, through the hyperagent gate ticket, skipped by the gate when the same inputs already passed), `vendor-manifest.mjs`, push design (the script first checks the design checkout exists and the wireweave pin is a full SHA, prints `DESIGN_PUSHED <sha>` with a rollback command, and gives every network call a timeout), wait for jsdelivr to serve the design and wireweave SHAs, `pin.mjs` (pins and integrity), push zellous, then start `watch.sh` detached and return: the CI build and deploy, the deployed pins and `live.mjs` are verified in the background and written to `.ship/<sha7>.result`. CI runs no checks: every check runs on this host before the push (`SHIP_LOCAL_WITNESS=0` skips the browser witnesses and is only for a change they do not read, such as prose). Before any window the working tree of all three checkouts is committed and pushed (`commit-tree.sh`) and its commits named (`WINDOW_COMMIT`); every window other than a ship is started with `bash scripts/ship/window.sh <name> <body.sh>`, never by hand. The flow, options and how to read a result are in `docs/RUNBOOK.md`. The script refuses untracked files not named in `SHIP_ADD_ZELLOUS` or `SHIP_ADD_DESIGN`, takes the git identity from `SHIP_GIT_NAME` and `SHIP_GIT_EMAIL` (default `git config`) and never force-pushes.
- `lint.sh` runs `no-undef` and `no-global-assign` over all of `docs/js`, design `src` and wireweave `src` (`eslint.config.mjs`; `process` and `Buffer` only in the three Node-only files; classic `ui` and `legacy` scripts take `classicScriptGlobals`). `npm ci` first.
- Live witnesses run Chromium against the real page and a local `EphemeralRelay` and never touch a public relay: `kinds.mjs` (every message kind renders), `isolation.mjs` (servers never leak into each other), `redraw.mjs` (mutation budgets per surface, 200 real clicks while voice indicators flip), `roundtrip.mjs` (create, settings, rename, topic, delete), `sweep.mjs` (every cancel path of every dialog), `dialogs.mjs` (every server and channel menu dialog opened, closed and the creating ones submitted; any console error fails; `watch.sh` runs it against the deployed page), `live.mjs` (the deployed page boots with integrity and no errors).
- Opt-in, not in `ship.sh`: `voice-room.mjs`, `thread-catchup.mjs`, `tombstone.mjs`, `parity.mjs`, `account-relays.mjs`, `account-bunker.mjs`, `relay-probe.mjs`, `relay-down.mjs`, `key-protect.mjs`, `themes.mjs`.
- Shared pieces live in `rig.mjs` (launch options, dev server, WebSocket remap; new scripts import them instead of copying); `voice-room.mjs` and `thread-catchup.mjs` are each a `-rig.mjs` harness file plus the scenarios and mode dispatch, `eval-poll.mjs` (the only way a script awaits an in-page promise) and `wait-for.mjs`. `vendor-manifest.mjs` and `vendor.sha256` hash every file under `docs/vendor`; `pin.mjs` rewrites the design and wireweave pins and their integrity values.
- `scripts/ship/witness.sh` runs `kinds`, `roundtrip`, `isolation`, `redraw` (`REDRAW_PART=ui|voice`) and `sweep` (6 shards per viewport, `SWEEP_SHARD`), logs in `.ship/witness/`. `.github/workflows/gh-pages.yml` only builds and deploys (`build-and-deploy`); a `main-status` job opens or updates one `red-main` issue when that run on main fails and closes it when a run is green. The workflow keeps `workflow_dispatch` inputs `attempt` (the self re-dispatch after two failed deploys, which is why `build-and-deploy` has `actions: write`) and `simulate` (rehearses the retry path; leave it `none`); workflow-level permissions are read-only and the deploy job adds `pages`, `id-token` and `actions` write.

## Modules (registry and contract)

A module is one named unit with up to three halves sharing an id (wireweave `src/modules/<id>.js`, zellous `docs/js/modules/<id>/index.js`, design `src/modules/<id>/index.js`), registered with `registerModule` and listed in each repo's `modules/index.js`. Nothing outside the registry switches on a channel kind. The manifest shape, the `ctx` fields and the list of registered modules are in `docs/notes/kit-and-modules.md`.

## Things that look broken but aren't

- **The app page in `docs/` has no inline script but the import map** (the deployed page is generated from it by `bundle.mjs`, with a policy of hashes). Its content security policy allows scripts from the app origin, from `cdn.jsdelivr.net/gh/AnEntrypoint/` and the one inline import map by sha256; every other block lives in `docs/js/page/`, and an inline handler (`onclick=`, `onsubmit=`) does not run. Never edit the map by hand without `pin.mjs`: `scripts/ship/csp.mjs` writes the map and the hash together and `pin-check.mjs` fails when they differ.
- **`docs/js/state.js` imports `@preact/signals`.** This works because `state.js` is loaded with `await import('../js/state.js')` from `docs/js/page/main.js`, a module script that comes after the import map.
- **`site/theme.mjs` imports `anentrypoint-design` at build time** (its `installStyles()` call runs during the landing build) and embeds a browser importmap for it pinned to the same design SHA with `SDK_INTEGRITY` (both rewritten by `scripts/ship/pin.mjs`). Don't vendor it locally.
- **`dist/index.html` differs from `docs/index.html`.** `docs/` is the live GH-Pages source; `dist/` is the flatspace build artifact.
- **Repo-insight banners may flag `server.js`, SQL or hardcoded creds.** The summary indexer caches an old project shape. The tree has no server, SQL or embedded credentials; verify before "fixing".
- **No `wireweave` under `docs/vendor/`.** It is resolved live at the pinned SHA; a plain `git clone` boots with no submodule step.

- **`site/theme.mjs` landing table cells use a hardcoded `#BFBFBF`** for `.z-card-meta` and `.z-tech-k`: `--panel-text-3` (`--fg-3`) passes WCAG AA on the odd rows (4.5:1) but measured 3.02:1 on the even rows' `--panel-2`; `#BFBFBF` clears 4.5:1 on both.

- **`.gm/` is the gm tool's own state, and only part of it is tracked.** Tracked on purpose: `gm.db` (code, memory and git-history index), `memories/`, `disciplines/`, `prd.yml`, `next-step.md` (imported on the last line of this file) and the `.embed-generation.*` markers that belong to the database. Run-state that the tool regenerates is ignored (`mutables.yml`, `.gm-continue-count`, `long-gap-retry-state`, `scan-deps-stamp.json`, the instruction manifest and the config source cache; ledger 282). `.codeinsight` stays tracked with the index.

## Rules

- **No backend.** Don't introduce a Node server, an Express route, a database, or anything that needs a process running. Voice and chat go through public Nostr relays. Storage is `localStorage` plus relay-side events.
- **Modules dispose what they start.** Register `ctx.onDispose(fn)` for every effect, timer and listener; `registry.disposeModules` runs them on `pagehide`. Voice modules subscribe to signals and wireweave events and do not poll.
- **A subscription is not done at the first EOSE.** The pool calls `onEose` once per relay. A caller that finishes there gives up on data held by another relay; use `pool.eoseFromAll(done, timeoutMs)` (done when every connected relay has answered or after the timeout). The chat history load, forum lists and feedback lists finish early on purpose because later events still update them.
- **No new `window.X`.** Add a manager via wireweave, expose it through `docs/js/bridge/*.js`, mirror under `window.__zellous`; shared helpers go on `window.__zellous.helpers`, the overlay api on `window.__zellous.overlays`. Don't sprinkle `window.foo = ...` in random modules.
- **No comments unless a future reader genuinely needs the *why*.** Don't narrate what the code already says.
- **No fallback / demo / mock modes.** If a probe needs real Nostr, run real Nostr.
- **No test files, anywhere.** Verification is live execution against the real page, never a test suite.
- **No third-party script origin.** A library is vendored under `docs/vendor` (or is an AnEntrypoint repository at a pinned commit); the design loaders that point at npm CDNs are either configured to a vendored copy (marked, DOMPurify) or stay blocked by the policy. `scripts/ship/csp-live.mjs` is a ship gate leg.

## Non-obvious technical caveats and code invariants

Failures are reported, not swallowed (`reportFailure`); voice settings have one name each; app readiness is an event; uploads go through Blossom; the relay pool schedules REQs and honours CLOSED and NIP-42 (filter only on single-letter tags, never one REQ per channel); voice joins listen-only without a microphone; no inline styles and no `!important`; untrusted Nostr text is escaped before `innerHTML`; off-canvas surfaces take `inert`. Each of these and every per-file invariant (SIGNALS lists, `ZELLOUS_PUBLIC_SERVER_ID`, `ui.dialog.attach`, tombstones) is in `docs/notes/invariants.md`; read it before touching the file it names.

## Quick path map

```
docs/
  index.html                         marketing landing (live)
  nostr-chat/index.html              the app (live); holds the import map and the content security policy
  js/                                first-party UI + bridge + state
    wireweave-bridge.js              ←  runs the bridge/*.js install modules in order, mirrors __zellous
    state.js                         ←  ESM, signals, window.state/config
    nostr-adapter.js                 ←  entry: builds the adapter from adapter/*.js, calls mountCommunityApp
    adapter/                         ←  one builder per SDK surface (rail, chat, dm, members, voice, ...)
    modules/                         ←  zellous modules, one directory each, listed in modules/index.js
    bridge/                          ←  install* modules that publish window globals (boot-status, chat, voice, ...)
    ui/                              ←  classic scripts: render, dialog, actions, shell, voice, files, colors
    legacy/                          ←  classic scripts: hand-rolled modals and managers (channels, servers, threads, moderation)
    features/                        ←  ESM feature helpers imported by adapter, bridge and modules (polls, pins, xp, soundboard, ...)
    state/                           ←  ESM signal groups imported by state.js (media, prefs, legacy-keys)
  vendor/
    {preact,xstate,nostr-tools,…}    third-party
                                     (wireweave is NOT here -- pinned jsdelivr /gh/ URL in docs/nostr-chat/index.html)
  css/
    base.css modals.css overlays.css   token-only stylesheets, linked in that order
site/                                flatspace inputs (theme + content)
flatspace.config.mjs                 build config (CI only)
dist/                                CI build artifact
scripts/dev-server.mjs               static dev server; dev:local repoints deps at sibling checkouts
```

**How `docs/` reaches production.** `.github/workflows/gh-pages.yml` runs `npx flatspace build` and uploads `./dist` as the Pages artifact; Pages serves `dist/`, not `docs/`. `site/theme.mjs`'s `assets` map copies the `docs/` folders into `dist/`, then `scripts/ship/bundle.mjs dist` replaces `dist/nostr-chat/index.html` with the whole app in one file: scripts bundled and minified by esbuild from the commits the import map pins, styles inline, and what is loaded later (workers, worklets, terminal, word list, markdown) held in the page as text and opened as blob URLs. The one exception is the noise filter, two thirds of the weight: an `apart` asset, written beside the page under a content hash and fetched at low priority on `load`. The build fails on any `new URL(..., import.meta.url)` it does not hold, so a new file of that kind needs an entry in its `ASSETS`. The policy in the built page lists a hash for every inline script. `sw.js` stays a separate file. The same script inlines the design kit into the landing page `dist/index.html`, so it also loads in one request. To run a witness against the built page: `node scripts/ship/bundle.mjs <dir>` over a copy of `docs/`, then `ZELLOUS_SERVE=<dir>`.

## Kit consumption (SDK JS + CSS at a pinned commit)

The landing and the development page load `design@<sha>/dist/247420.{js,css}` at a pinned SHA with sha384 integrity; the deployed app builds the parts it uses from that commit's source into itself; `scripts/ship/pin.mjs` rewrites every design and wireweave SHA. There is no local SDK copy: change the design repo, rebuild `dist`, push, and `ship.sh` bumps the pin. The two design CI gates, the barrel rule for new components and the token-only CSS rules are in `docs/notes/kit-and-modules.md`.

## Working discipline

Write scripts as files (never long heredocs), launch browsers with a fixed profile directory under the scratchpad, never post to the public room from a witness (throwaway server or the local `EphemeralRelay`), append to `docs/PENDING_VALIDATION.md` only with a shell `cat >>` (never a paged read and write), and never force-push. Details are in `docs/RUNBOOK.md`.

## Witness rigs

- Every witness browser is headful, on the visible desktop.
- `natbox.mjs` is home routers in userspace: each public port is a UDP socket, and a datagram leaves by the sender's own public port only if the receiving router lets it in. Kinds: `cone` (one public port, lets in what it has sent to), `open` (lets anyone in), `steps` (a new port per destination, counting up), `random` (a new random port per destination). Each router has two STUN addresses of its own, which is how a sender is known. `behindRouter` runs in the page before it joins: its connections use that router's STUN addresses (a configured TURN server is kept) and no host address of the other side reaches them.
- `rig.mjs` answers every relay socket of a browser context from a relay on this host, so nothing is published elsewhere (`cut(n)` leaves only the first n addresses answering). A page with no identity opens the first-visit choice; the rig makes a key through it and skips the welcome steps.
- `presence-order.mjs` replays a restarted host through a slow relay over real data sessions (node-datachannel from the sharesies checkout): a goodbye of an earlier session arriving after the newer hello must not close it, for data and voice alike.
- `store-vectors.mjs` runs the file-store rules with real keys; with `SHARESIES_DIR` their pairing answer and grant reader are run against ours.
- `voice-firefox-rig.mjs` keeps its Firefox build in `PLAYWRIGHT_BROWSERS_PATH` or `~/.cache/zellous-browsers`, never the shared checkout's; Firefox's fake microphone is a 1000 Hz tone.

## Voice rooms and voice threads

Why some code here looks odd: a file store warns before the first connection because that is when the admin's machine learns an address. Whoever may give access to a forwarded app joins its share only to read who is connected, as there is no screen to watch.

The full rules, VAD acceptance bar and catch-up measurements are in `docs/notes/voice.md`; read it before changing wireweave `src/voice.js`, `src/mesh/`, `src/vad/` or the voice-thread modules. Routing is wireweave's (its `docs-routing.md`); data channel framing is `src/voice-segment-frames.js` and speaker activity `src/voice-activity.js`. The rules in short:
- Voice, camera, screen and data are a full mesh. A pair with no direct link is forwarded through another participant; TURN is only the last fallback. There is no relay-only mode, so everyone in a call can see the others' IP addresses, and the settings page says so.
- `peer-path` drives `docs/js/features/path-notice.js`: a large warning with `why` for `turn`, a quiet note for `forwarded`, for voice and for the terminal and file-store guests (their data session is `guest.data`; the guests do not re-emit the event).
- `bridge: true` exempts the Discord bridge from push-to-talk yield; presence carries `['s', serverId]` and `speaking`. The Discord bridge (`AnEntrypoint/zellous-discord`) pins its own wireweave and passes `stableRelay`; until it moves to a mesh wireweave, do not assume it can talk to this page.
- Bridged messages carry `zdb-bridge`, `zdb-name` and `zdb-avatar` (wireweave `chat.js` `_noteBridgeIdentity`, details in `docs/notes/voice.md`); the presence extension feeds the rail and Discover counts.
- Soundboard clips play through a wireweave clip bus after the PTT gate (schema, limits and witnesses in `docs/notes/voice.md`, the user guide in `docs/notes/soundboard.md`; witnesses `voice-room.mjs clip sbui sbplus sbsilence sbblob sbauth sbmobile radioui`, driver `radio-e2e.mjs`).
- Never transmit tones or any synthetic audio into the live bridged room (server id starting `988af764`, or containing `discord-<digits>`): its voice room is heard in Discord. `guardLive` in `scripts/ship/rig.mjs` makes `voice-room-rig.mjs`, `bridge-sender.mjs`, `clip-e2e.mjs` and `radio-e2e.mjs` exit 2 for a live or caller-supplied server id unless `LIVE_VOICE_OK=1`, which is set only after the owner says in the conversation that audio may play now. Use throwaway servers on the local relay or real participants. Details in `docs/RUNBOOK.md`.
- Witnesses: `node scripts/ship/voice-mesh.mjs` (the mesh, the TURN and forwarded notices) and `scripts/ship/thread-catchup.mjs`, both outside the ship gate; `redraw.mjs` in the ship gate covers the live voice indicators.
- The voice thread clip filter and catch-up are tuned against corpora kept outside the repo; the acceptance bar and every committed constant are in `docs/notes/voice.md`.

@.gm/next-step.md

- **A witness that stops a program under `script` resumes the whole tree.** `script` stops itself when its child is stopped, and continuing only the child leaves the terminal unread: later output never arrives, which reads as the program not having acted (`term-view.mjs`).
