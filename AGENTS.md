# AGENTS.md — Operating Guide for Coding Agents

`CLAUDE.md` only imports this file, so this file is the architecture and operations reference: the Repo shape and Quick path map sections give the layout, `README.md` the product description and `docs/notes/agents-history.md` the dated history.

## Repo shape

Static GH-Pages app under `docs/`. Protocol logic is **`wireweave`**, loaded from the `AnEntrypoint/wireweave` GitHub repo through jsdelivr's `/gh/` CDN and the injected importmap, **pinned to a commit SHA** (`docs/nostr-chat/index.html`).
- No vendored copy of wireweave or of the design kit, no submodule, no runtime npm or unpkg dependency; `package.json` lists exact-pinned `dependencies` (preact, `@preact/signals`, `@preact/signals-core`, htm, xstate, the versions vendored under `docs/vendor`; `npm ci` does not feed the app, `scripts/ship/vendor-manifest.mjs` guards the vendored copies) and exact-pinned devDependencies for the ship tooling (playwright, eslint, ws and the three `@nostr-relay` packages). Window globals are published by `docs/js/bridge/*.js`, run in order by `docs/js/wireweave-bridge.js`.
- No backend and no build for the app; `flatspace.config.mjs` and `site/` only build the marketing landing into `dist/`.

## What to edit

| Goal | Edit here |
|---|---|
| UI render / layout for the whole app | the `anentrypoint-design` repo's `mountCommunityApp` (see GUI ownership); only `docs/js/sdk-command-palette.js` survives as a subtree mount |
| zellous-side actions and state feeding the SDK | `docs/js/adapter/*.js` and `docs/js/nostr-adapter.js` (adapter contract), `docs/js/ui/ui-actions.js`, `docs/js/state.js`, `docs/css/base.css`, `modals.css`, `overlays.css` |
| Protocol behaviour (Nostr events, voice signalling) | the `AnEntrypoint/wireweave` repo: push to `main`, then bump the pinned SHA in zellous at both sites (see the pin section). A wireweave push alone changes nothing in zellous. |
| Expose or rename a window global | `docs/js/bridge/*.js` (each `install*` publishes its globals; `docs/js/wireweave-bridge.js` mirrors them under `window.__zellous`) |
| Add a vendored dep (not wireweave) | copy the package's built file into `docs/vendor` by hand (from its npm tarball, noting the version in `docs/vendor/README.txt` or the file name), then an importmap entry in the inline injector in `docs/nostr-chat/index.html`, then `node scripts/ship/vendor-manifest.mjs write` |
| Touch state | `docs/js/state.js` (single source of truth for signals) |
| Improve an SDK component | the `AnEntrypoint/design` repo: `src/components/*.js` and the cssPart (`community.css`, `editor-primitives.css`, `app-shell.css`, `community-app.css`); re-export from `src/components.js`; run `node scripts/build.mjs`; commit the rebuilt `dist/247420.{js,css}` and push to `main`. zellous loads the bundle at a pinned SHA, so the change reaches it only when `sh scripts/ship/ship.sh` bumps the pin (see Kit consumption). |
| Marketing landing | `docs/index.html` (live) and/or `site/` + `flatspace.config.mjs` (CI-built `dist/`) |

## wireweave is pinned to a commit on jsdelivr's `/gh/` CDN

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

## GUI ownership: the SDK owns the whole app

The chat and community GUI lives in `anentrypoint-design`. Its `src/community-app.js` exports `mountCommunityApp(root, adapter)`, which composes every surface (topbar, rail, chat body, member list, voice view, user panel, and all overlays) and wires them to an injected adapter. It is barrel-exported as `window.__sdk.C.mountCommunityApp` and styled by the `community-app.css` cssPart. The adapter fields are documented in the design repo's `AGENTS.md`; a reference kit with a mock adapter is at `ui_kits/community-app/` in that repo.

**zellous is a thin consumer.** `docs/js/nostr-adapter.js` builds the adapter `{get()->snapshot, subscribe(cb), actions, helpers}` from one builder per surface in `docs/js/adapter/` (`signals`, `call`, `theme`, `frame`, `rail`, `chat`, `dm`, `members`, `voice`, `settings`, `overlays`, `session`), then calls `mountCommunityApp(#app, adapter)`. The builders read `window.stateSignals` and the feature-module actions.
- `subscribe` registers a `window.__effect` (set in `docs/nostr-chat/index.html`) over the reactive signals. The overlay globals `__contextMenu`, `__emojiPicker` and `__commandPalette` are re-exposed from the returned `app.api`. Of the old subtree mounts only `docs/js/sdk-command-palette.js` remains, still listed in `index.html`'s `scripts[]`.

To add a surface: compose it in `mountCommunityApp` reading from the adapter, add the adapter field, and map it in the matching `docs/js/adapter/*.js` builder. The DM home is `docs/js/adapter/dm.js` (`dmConversations`); display-name editing goes through `setDisplayName` in `docs/js/bridge/auth.js`.

**Final cleanup deferred** (high blast radius; wait until every surface is migrated): deleting `docs/css/base.css`, `modals.css`, `overlays.css`, and switching from subtree mounts to a top-level `mount(#app)`. Until then these stylesheets co-exist with the SDK's `community.css`; the SDK's `cm-*` classes do not collide with zellous's names.

If you find yourself editing anything under `docs/vendor/`, stop: it is a third-party drop. Protocol behaviour changes belong in the `wireweave` sibling repo (`../wireweave`), consumed over CDN at the pinned SHA, not vendored.

## Verification (live runs only)

No hard-coded validations and no test files. Verify behaviour by running the real system and reading the observed output. Do not add test suites or assertion files. The ship gate under `scripts/ship/` and the `check` job of `.github/workflows/gh-pages.yml` (pin consistency, vendor manifest, undefined-name lint at the pinned design and wireweave SHAs, which deploy waits for) are the one sanctioned exception: tooling that runs the real system or checks pins and hashes, never a unit test of logic.

- One-off live browser checks use the gm `crawl` verb with `engine=cdp`; repeatable witnesses are the scripts under `scripts/ship/` (see Ship gate). The body is plain text: first line `engine=cdp`, then `url=<absolute URL>`, `wait=<ms>` (about 6000 for the app to boot), and `eval=<js>` (the value is returned). Example: `engine=cdp\nurl=https://anentrypoint.github.io/zellous/nostr-chat/\nwait=6000\neval=JSON.stringify({appReady: window.appReady})`.
- Parse-check a file with `node --check <file>`.
- Report what you observed, with the command and its output. Do not summarise a result you did not see.
- The legacy hidden auth modal in `docs/nostr-chat/index.html` still has a `.modal-btn.danger` "Logout" button (`#nostrLogoutBtn`), so selectors for the `ui.confirm` dialog must be scoped to `[role=alertdialog]`.
- Chat history loads with `limit: 50` and no `since`; the live subscription starts at `since: now`. A message published with a back-dated `created_at` is visible only after a reload, so account for that when probing anything time-based.
- Not witnessed by any agent; needs a human on real hardware: iOS Safari safe-area and zoom, the on-screen keyboard, landscape on a notched iPhone, fling-scroll, long-press and swipe on message actions, and the left-edge drawer swipe. Say so in any report about mobile behaviour.

Operator procedures (a stopped ship, a bad pin, a stuck deploy, relay or jsdelivr outages, disk cleanup) are in `docs/RUNBOOK.md`.

Deploy runs on every push to `main` (`.github/workflows/gh-pages.yml`). It is the only workflow; there is no CI validation job.

## Game-3 parity: where it stands (closing state, ledger entries 188 to 198)

The interface is a port of game-3 (`scripts/ui.js` in the sibling `game-3` checkout, `../game-3` or `GAME3_DIR`) minus Spawn and savi. Every surface listed in entry 198 was compared at 1440x900 and 390x844; the ledger holds each witness. To continue:
- Known and left on purpose: the Spawn 50 px chrome reservation, Spawn wording, Catch up and Catch me up, the language and zoom pickers, DM hover bars (extra over game-3), own-name colour #5865f2, the home-mode quick switcher listing only servers visited in the session, the radio being a synthesised loop (game-3's radio mp3 is a Spawn-hosted CDN asset, so it is a Spawn part).

## Account configuration (ledger entry 199)

The settings panes My Account, Profiles, Key & Security, Relays, Privacy, Data and Sync are `design/src/components/game3-account.js`, fed by `docs/js/adapter/account.js` (snapshot `account`, `avatars`, `profileMeta`; actions `account*`) over `docs/js/bridge/account.js` (`window.nostrAccount`, image resize, generated avatar, preference sync IO) over wireweave `src/account.js` (`ww.account`).
- Public fields go to kind 0, private ones to a NIP-44 self-encrypted kind 30078 (d `zellous-account:self`), relays to kind 10002. Avatars reach every surface through the registry in `game3-hue.js` (`game3SetAvatars`, set at the top of each render): pass the pubkey as the second argument of `game3AvatarBg` and `game3AvInitial`.
- NIP-46 (wireweave `src/remote-signer.js`, session in `zn_bunker`, vendored `nostr-tools/nip46` and `qrcode-generator`), DM read receipts (kind 7 rumor tagged zellous-read, off by default) and the nickname look-alike warning are built (entry 200); a nickname look-alike is warned about, not blocked. When witnessing, use the local relay: a call to `account.resetRelays()` in node reaches real public relays.

Beyond the local EphemeralRelay (ledger 262): the account kinds were run against a second relay implementation (`@nostr-relay/core`, sqlite) with a rejecting and a slow relay in front, and NIP-46 against a local bunker.
- What that found and fixed in wireweave: `publishAndWait` resolved false when any relay rejected before the accepting relay answered (a relay list or private-settings push reported failure while stored); a fresh server's channels and the Sync now pull never loaded on a relay that caps REQs at 20 because per-server subscriptions of every visited server stayed open (35 subscriptions after four servers, now one set) and collect REQs queued behind them; a hung or offline bunker made every signing request wait forever (`RemoteSigner.requestTimeoutMs`, 30 s).
- The app's relay list is damus, primal, nos.lol and snort.social (`docs/js/wireweave-bridge.js`), not wireweave's defaults; the witness maps those hosts. Still unwitnessed: public relays honouring kind 0, 10002 and 30078 writes (nothing is published to them), real signer apps (nsec.app, Amber), real hardware.

The bottom-left user panel (`design/src/components/game3-user.js`, `game3-usermenus.js`, wiring in `design/src/community-app/user-panel.js`) holds the avatar menu, inline rename, status menu with expiry presets, the account menu and the Set up your profile modal (entry 201). Stored identities live in `zn_identities`, setup state in `zellous-setup`. Tap targets: a clickable element directly above a small one steals touch taps, so every small control needs its own handler.

## Ship gate (`scripts/ship/`)

Tooling, not tests: `sh scripts/ship/ship.sh "<message>"` is the only way to push a design and zellous change together; the per-script reference (every flag, budget and measurement) is `docs/notes/ship-gate.md`, operator procedures are `docs/RUNBOOK.md`.
- Order: pin-check (`pin-check.mjs`, the same check the CI `check` job runs), `lint.sh`, `kinds.mjs`, `isolation.mjs`, `redraw.mjs`, `roundtrip.mjs`, `sweep.mjs`, `vendor-manifest.mjs`, push design, wait for jsdelivr to serve the design and wireweave SHAs, `pin.mjs` (pins and integrity), push zellous, poll the deployed page for the new SHA, then `live.mjs`. The script checks the design checkout and the wireweave pin first, prints `DESIGN_PUSHED <sha>` with a rollback command, gives every network call a timeout, refuses untracked files not named in `SHIP_ADD_ZELLOUS` or `SHIP_ADD_DESIGN`, takes the git identity from `SHIP_GIT_NAME` and `SHIP_GIT_EMAIL` (default `git config`) and never force-pushes.
- `lint.sh` runs `no-undef` and `no-global-assign` over all of `docs/js`, design `src` and wireweave `src` (`eslint.config.mjs`; `process` and `Buffer` only in the two Node-only files; classic `ui` and `legacy` scripts take `classicScriptGlobals`). `npm ci` first.
- Live witnesses run Chromium against the real page and a local `EphemeralRelay` and never touch a public relay: `kinds.mjs` (every message kind renders), `isolation.mjs` (servers never leak into each other), `redraw.mjs` (mutation budgets per surface, 200 real clicks while voice indicators flip), `roundtrip.mjs` (create, settings, rename, topic, delete), `sweep.mjs` (every cancel path of every dialog), `live.mjs` (the deployed page boots with integrity and no errors).
- Opt-in, not in `ship.sh`: `voice-room.mjs`, `thread-catchup.mjs`, `tombstone.mjs`, `parity.mjs`, `account-relays.mjs`, `account-bunker.mjs`, `relay-probe.mjs`.
- Shared pieces live in `rig.mjs` (launch options, dev server, WebSocket remap; new scripts import them instead of copying); `voice-room.mjs` and `thread-catchup.mjs` are each a `-rig.mjs` harness file plus the scenarios and mode dispatch, `eval-poll.mjs` (the only way a script awaits an in-page promise) and `wait-for.mjs`. `vendor-manifest.mjs` and `vendor.sha256` hash every file under `docs/vendor`; `pin.mjs` rewrites the design and wireweave pins and their integrity values.
- The CI `check` job in `.github/workflows/gh-pages.yml` (pin-check, vendor manifest, lint at the pinned SHAs) must pass before `build-and-deploy` runs. The workflow keeps `workflow_dispatch` inputs `attempt` (the self re-dispatch after two failed deploys, which is why `build-and-deploy` has `actions: write`) and `simulate` (rehearses the retry path; leave it `none`); workflow-level permissions are read-only and the deploy job adds `pages`, `id-token` and `actions` write.

## Modules (registry and contract)

A module is one named unit that may have three halves sharing an id: wireweave `src/modules/<id>.js` (protocol, `registerProtocol`), zellous `docs/js/modules/<id>/index.js` (behaviour, state, actions, `registerModule`) and design `src/modules/<id>/index.js` (components, design `registerModule`). Each repo has one `modules/index.js` listing its modules; adding one is its own directory plus one import line per repo.

Manifest: `{ id, kind, <kind>: {...}, setup(ctx) -> { snapshot, actions } }`. Ids are lowercase letters, digits and dashes and unique; a bad or duplicate manifest throws naming the module. design `package.json` lists `./src/modules/**/*.js` in `sideEffects` because registration happens on import.
- design `channelType`: `{ type, label, icon, railGroup, headerSub, searchGlyph, railIcon, welcomeGlyph, traits, body({ s, A, ch, views }) }`; omit `body` for the chat view. `surface`: `{ id, channelName, channelType, icon, placement: 'modal' | 'popover', title, head(ctx), rail: { order, row(ctx) }, body(ctx) }`; `placement` is what makes `openSurface(id)` render. `settingsPane`: `{ id, label, group, order, mount(ctx) }`. `messageKind`: `match(m)` plus `mount(ctx)` (replaces the row, first match) or `props(ctx)` (adds Game3Message props, every match). `popover` and `railSection`: `mount(ctx)`.
- zellous `channelType`: `{ type, label, searchGlyph, createOption, traits, onOpen(channel, ctx) }`; traits: `inRail`, `history`, `composer`, `split`, `defaultOpen`, `members`, `voice`, `threadParent`, `forumPosts`, `pageData`. A `service` module's `setup(ctx)` may create signals with `ctx.signal(name, initial)`; the adapter merges its `{ snapshot, actions }`.
- `ctx` is built in `docs/js/bridge/modules.js`: `ww`, `state`, `S`, `v`, `call`, `persistBool`, `trait`, `guard`, `toast(message, ms)`, `hooks.on/emit` (`surface:open:<name>`, `surface:close`), `ready`, `nameOf`, `currentChannel`, `goToChannel`, `avatarColors`, `serverColors` (game-3's eight server colours), `inspect` and lazy getters for `chat`, `dm`, `forum`, `voice`, `unread`, `pins`, `events`, `polls`, `selfRoles`, `presence`, `membership`, `account`, `servers`. Modules read no `window.X`; classic scripts use `window.zModules`.
- Rules: nothing outside the registry modules switches on a channel kind (`grep -rn "type === '\(text\|voice\|forum\|threaded\|announcement\|page\)'"` over design `src` and zellous `docs/js`, minus the modules directories, must print nothing); a module keeps its state in its own signals and its CSS with it.

Registered modules, zellous (25, from `window.zModules.moduleList()`):
- channelType: `type-text`, `type-announcement`, `type-voice`, `type-threaded`, `type-forum`, `type-page` (the built-in channel kinds); `hello-room` (documented toy, copy it to start).
- service: `prefs` (settings toggles, mute), `devpanel` (developer info, local reset), `presence` (own status), `soundboard`, `xp` (level, leaderboard), `surfaces` (open and close surfaces), `events`, `split`, `pins` (pins and announcements), `polls`, `selfroles` (rules and roles), `inbox` (unread, saved, mentions, search), `servers` (create, discover, invites, leave), `servers-discovery` (Discovery settings pane data, promote, remove, listings), `sharesies` (live terminal sessions), `voice-thread`, `voice-room` (voice rooms and push to talk), `voice-rooms` (rail occupants, shared soundboard plays and the synthesised lofi radio over wireweave `voice-rooms`: one batched `#d` REQ per server, kind 30078 d `zellous-voice|sound|radio:<roomId>`; talking rings and the mic-off icon reach outsiders only as the explicit mute flag in presence), `share-web` (page and screen sharing).

Registered modules, design (from `src/modules/index.js`):
- channelType: `type-*` x6 (builtin), `hello-room`, `voice-thread`.
- surface: `surface-events`, `surface-leaderboard`, `surface-discover` (listings, search, tags, Join), `servers-discovery` (settingsPane, owner and admin only, requirements checklist, Promote and Remove; kind 30078, d `zellous-discover:<serverId>`, t `zellous-discover`, valid only when signed by a current admin), `surface-roles`, `surface-inbox`, `surface-pins`, `surface-recap`, `surface-announcements` (modal or popover bodies), `surface-rules`, `surface-pick-roles`, `surface-announcements-icon` (bound to channel names).
- settingsPane: `settings-account` (account, profile, security, relays, privacy, data, sync) and `settings-app` (appearance, access, voice, notif, media, lang, keys, adv), one pane per tab.
- messageKind: `message-poll`, `message-invite`, `message-sticker`, `message-unfurl`, `sharesies-card`.
- popover: `sharesies-panel`, `sharesies-share`, `share-web-panel`; railSection: `sharesies-rail`, `share-web-rail`.

## Things that look broken but aren't

- **No `<script type="importmap">` in raw HTML.** It is injected at runtime by an early classic script in `docs/nostr-chat/index.html`. Static greps miss it; the importmap is real.
- **`docs/js/state.js` imports `@preact/signals`.** This works because `state.js` is loaded with `await import('../js/state.js')` from the bootstrap module script, by which time the importmap is injected.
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
- **Importmap edits must update *the inline injector script*** in `docs/nostr-chat/index.html`, not a literal `<script type="importmap">` (there isn't one).

## Non-obvious technical caveats

**Failures are reported, not swallowed.** `docs/js/failure.js` `reportFailure(what, error)` logs through `console.warn` with the reason; `adapter/call.js` uses it before the toast, and the bridge uses it for `setSinkId`, autoplay and bloop failures. wireweave logs voice signalling failures through `_dbg` (`offer-fail`, `rollback-fail`, `answer-apply-fail`, `renegotiate-fail`) and the relay pool emits `relay-message-error` for a message it could not handle (`bridge/network.js` reports it).
- The remaining `catch {}` in wireweave `voice.js` guard teardown calls (`close`, `stop`, `disconnect`) on objects that may already be closed, where the failure has no consequence to report.

**Voice settings have one name each.** The snapshot and signal names are `rnnoiseEnabled`, `autoGainEnabled`, `forceTurnEnabled`, `voiceBitrate`, `masterVolume`, `vadThreshold`, and they are also the `localStorage` keys. The SDK's patch keys (`rnnoise`, `autoGain`, `forceTurn`, `bitrate`, `volume`) map through `PATCH_SIGNALS` in `docs/js/adapter/voice.js`. `docs/js/state.js` copies the old keys `rnnoise`, `autoGain` and `forceRelay` to the new ones once and removes them. A patch calls `setAudioConstraints` only when it carries `inputId`, `rnnoise` or `autoGain`.

**App readiness is an event.** `docs/nostr-chat/index.html` dispatches `zellous:app-ready` on `document` right after `window.appReady = true`; `bridge/network.js` re-arms the relay grace from it instead of polling. The online flag of room members expires on one timer set to the next member's expiry (`bridge/chat.js`), not on a periodic render.

**Uploads go through Blossom for every file type.** `chat.sendImage()` routes any file through `window.nostrMedia.sendMedia()` (wireweave `src/media.js`): a direct browser `PUT` to a public Blossom server with NIP-98-style kind:24242 auth. The returned URL is embedded in a kind:42 message. Blossom has no type restriction; the 20MB cap is enforced in `media.js` and surfaced as a toast. `ui-actions.js`'s `handleFileSelect` and `files.js`'s paste and drag-drop handlers all use this path.

**gm's `browser` verb: if it CDP-times-out silently, read the launch log first.** The launch code is `AnEntrypoint/agentplug`'s `crates/agentplug-host/src/browser.rs` (not in this checkout), compiled into `~/.gm-tools/agentplug-runner`. `launch_chrome()` captures Chrome's output to `browser-chrome-profile-<session>/chrome-launch.log` and retries once with `--no-sandbox` on a sandbox denial. To reproduce from source, clone `AnEntrypoint/gm` (its `agentplug` submodule is the real source), `cargo build --release -p agentplug-runner`, and dispatch `browser` directly.

**The `browser` verb takes a `viewport=WxH\n` prefix** for device-viewport checks (a real CDP device-metrics override with touch emulation). Stack the prefixes in this order: `timeout=`, then `viewport=`, then `url=`, then the script body; out of order corrupts the parse. `@scale` (`375x667@2`) sets the device scale factor; a trailing `!desktop` disables mobile and touch emulation. The script body must `return` its value from inside an `(async()=>{...})()` wrapper.

**Enforcement points.** Bans, timeouts and personal mutes are enforced in wireweave's `chat.js` (send and both subscriptions) and `mutes.js` (NIP-51 kind:10000). A personal mute filters only the viewer's own view; an admin ban is server-wide. Chat deletions (NIP-09 kind:5) are honoured only for the original author or an owner, admin or moderator.

**Voice-state signals must be seeded on `'connected'`.** A reactive signal derived from wireweave CustomEvents must be seeded in the `'connected'` handler, not only on `'participants'`: a self-only join never fires the change event. `docs/js/bridge/voice.js` seeds `state.voiceParticipants` for this reason; `docs/js/adapter/voice.js` derives the SDK's `speaking`/`color` fields from wireweave's raw `isSpeaking` shape.

**The relay pool schedules REQs, honours CLOSED and does NIP-42.** wireweave `src/relay-pool.js` keeps per-relay REQ slots (cap 40 until a relay answers too many, then its own limit), parks lower-priority REQs behind chat and DM, backs off a relay that answers `rate-limited` and re-REQs after `auth-required` once it has signed the AUTH challenge. Filter only on single-letter tags (`#e`, `#p`, `#d`, `#s`): relays refuse the rest. Never open a REQ per channel or per author; batch. `chat.send` returns a message with `send: {state, ok, failed, total, failures}` from the relays' OK acks.

**Voice joins listen-only when there is no microphone.** `connect()` in wireweave `src/voice.js` catches the `getUserMedia()` failure and joins with a `recvonly` transceiver; the `media-warning` event becomes a toast in `docs/js/bridge/voice.js`.

**Voice settings apply on the next join.** Mode, device, RNNoise, AutoGain, ForceTURN and bitrate live in `state.js`; `docs/js/adapter/voice.js` passes them to `docs/js/bridge/voice.js` (`setAudioConstraints`, `setForceRelay`). No live renegotiation happens.

When wiring any adapter boolean the SDK's own render logic branches on (e.g. `mobileMenuOpen`, `memberListOpen`), verify the exact field name against the live `247420.js` bundle (`curl` + grep) rather than assuming a same-named zellous action drives the right signal — it's easy to have an action that only touches dead legacy DOM while the real signal stays unwired.

**Legacy overlays and inputs need a position rule.** `#fileInput.hidden-input` is still wired to a legacy controller. `overlays.css` gives it a visually-hidden 1px clip. Any always-present overlay or trigger added to `index.html` needs a `position` and hidden-by-default rule, or it sits in normal flow and inflates `document.body.scrollHeight`. Because `html,body { overflow:hidden }` is set, that inflation shows no scrollbar; verify with `document.body.scrollHeight <= window.innerHeight` in a browser witness.

**Legacy context menus need `.open`.** `docs/js/legacy/nostr-channels-ui.js`'s `_mkMenu(id, x, y, html, onAction)` must set `className = 'context-menu open'`; `modals.css` shows `.context-menu` only with `.open`. Check any new legacy overlay against its CSS default-hidden state the same way.

**Rail group create buttons.** `railPill` in the design repo's `src/community-app.js` renders flat rooms/voice/servers groups. A group's create button shows only when `adapter.get().canManage` and `adapter.actions.createChannel` exist; zellous wires `createChannel` to `channelManager.showCreateModal`. Drag and Alt+Arrow reorder run through the rail's `reorderChannel` adapter action (`docs/js/adapter/rail.js`).

**Off-canvas surfaces take `inert`, not `aria-hidden`.** The rail and the member list take `inert` while closed. webjsx assigns `el[key] = null` as an expando for keys not `in el`, so a nulled `aria-hidden` attribute stays in the DOM.

**The 640px drawer breakpoint is tracked in JS.** `docs/js/ui/ui-shell.js` uses `matchMedia`, because crossing the breakpoint changes no signal and so triggers no re-render on its own.

**Untrusted Nostr text is escaped before `innerHTML`.** Server names and colours (kind:34550 tags) and channel type labels are attacker-controlled. Route them through `escHtml()` in `legacy/servers-*.js` and `legacy/nostr-channels-ui.js`. Pages HTML goes through the SDK's DOMPurify-backed `sanitizeHtml()`; chat message text is inserted as text nodes.

**Overlay focus waits a task.** Move focus into a newly opened overlay with `setTimeout(fn, 0)`, not `queueMicrotask`: a microtask runs inside the triggering click, before the browser's focus-on-click settles, so focus can stay on the trigger and break Escape-to-close and the Tab trap. The design repo's overlays already follow this; keep new overlays on the same pattern.

**Disk-full destabilises the `browser` verb's chromium.** At 100% disk a `Write`/`Edit` can truncate a file to 0 bytes, and playwriter chromium can crash on long-busy operations. Recovery: (1) `git checkout -- <file>` for any truncated file; (2) close the browser session, stop only the orphaned `ms-playwright` chrome processes (match `*ms-playwright*` on the command line, never the user's personal Chrome), and `rm -rf .gm/browser-profile` if present (gitignored; recreated); (3) start a fresh session. Under disk pressure prefer short `waitForTimeout`-based witness bodies over long `waitForFunction` ones.

## Code invariants (from the comment sweep)

- `docs/js/bridge/chat.js`, `docs/js/bridge/forum.js`: `reactionsVersion` and `forumVersion` are listed in `SIGNALS` (`docs/js/adapter/signals.js`). `ui.render.all()` does not re-render the SDK, so a new reactive path must bump a listed signal.
- `docs/js/bridge/media.js`: call `window.chat.handleTextMessage`. The module-scope `chat` is `ww.chat` and lacks that method.
- `docs/js/bridge/network.js`, `docs/js/state.js`: `relayGrace` starts `true` to suppress the not-connected banner for 3s. The window is re-armed at `appReady`, since boot can take longer than 3s.
- Delete Server for everyone (wireweave `src/servers.js` `deleteForEveryone`, `scripts/ship/tombstone.mjs`): the owner signs a replaceable kind 34550 with tags `['d', dTag]`, `['name', name]`, `['deleted', '1']`, then best-effort kind 5s for their own kind 42 and kind 30078 (channels, roles, settings, selfroles, discover) events in it.
  - The server id is `pubkey:dTag`, so only the owner's pubkey can produce the tombstone for that id; an admin's tombstone names a different id and is inert. A tombstone is terminal: servers drop the id from the list and joins, `chat.send` and `sendTo` emit `send-blocked` reason `server-deleted`, `join` throws, Discover filters the listing and the invite card renders `deleted`.
  - Relays may keep old messages and the dialog says so.
  - Kind 5 support (NIP-09 retraction is a request: "relays SHOULD delete or stop publishing"; the tombstone does not depend on it).
    - NIP-11 `supported_nips` fetched by GET with `Accept: application/nostr+json` on 2026-11-25 (relay lists: wireweave `src/relay-pool.js`): listing 9 are `relay.damus.io` (strfry 1.1.0-158), `relay.primal.net` (strfry 1.1.3), `nos.lol` (strfry 1.1.3-3), `offchain.pub` (strfry 1.1.3), `relay.snort.social` (memlay 0.2.0, nips 1, 9, 11), `nostr.wine` (1, 2, 4, 9, 11, 40, 42, 50, 70).
    - Not reachable that day, so unknown: `relay.nostr.band`, `relay.current.fyi`, `relay.0xchat.com` (no response), `nostr-pub.wellorder.net` (HTTP 503). Documentation: strfry README lists NIPs 1, 2, 4, 9, 11, 28, 40, 42, 45, 70, 77; nostr-rs-relay and nostream READMEs list NIP-09; the NIP-09 text (nostr-protocol/nips `09.md`) says a relay MAY validate authorship and clients must not treat relays as authoritative.
    - Documented only, never witnessed: no deletion was published, so no relay was seen to actually drop an event. The dialog names the six listing relays and says any relay may keep old messages.
- `docs/js/bridge/servers.js`: `ZELLOUS_PUBLIC_SERVER_ID` is the fixed room every visitor joins. Its zero pubkey has no private key, so the room has no owner or admin. Do not replace it with a generated key: chat and voice scope by SHA-256(serverId + channel).
- `docs/js/bridge/voice.js`: `applyOutputSettings()` must re-run over existing peer `<audio>` elements, because `onAudioTrack` sets volume and sink only at creation.
- `docs/js/bridge/voice.js`: `pruneVoiceMedia()` is the only per-peer cleanup. wireweave emits no per-peer-left event, so it diffs `[data-voice-peer]` elements on each `participants` event; `disconnected` sweeps all.
- `docs/js/voice-constants.js`: `LEVEL_METER_CEILING` (0.35) is defined once and imported by `docs/js/bridge/voice.js` and `docs/js/adapter/voice.js`; `vadThreshold` (0-1) is scaled by it before `setMicSensitivity`. The speaking write interval, the join and leave bloop shape and the bitrate tiers live there too.
- `docs/js/bridge/auth.js`: both generate entry points go through `generateKeyWithConfirm`, which owns the discard confirmation and the backup prompt.
- `docs/js/legacy/moderation.js`: personal mute is offered regardless of `canManage`. Admin actions are hidden for `memberId === state.nostrPubkey`, since a self-ban or self-demote has no recovery path here.
- `docs/js/legacy/threads.js`: `openThread` is shared with ForumView. In a forum channel the id is a post id and routes to `selectForumPost`, never `switchChannel`.
- `docs/nostr-chat/index.html`, `docs/js/bridge/auth.js`: the first-run gate `if (!auth.init()) auth.generateKey()` mints a key without asking. wireweave `src/auth.js` stores it as plain hex under `zn_sk` in the injected storage.
- `docs/js/ui/ui-actions.js`: drag handling calls `preventDefault` only when `dataTransfer.types` includes `Files`, so text and link drags keep browser behaviour.
- `docs/js/adapter/rail.js`: `goHome` must reset `currentServerId`, channels and chat, not only `homeMode`, which just drives the SDK highlight.
- `docs/js/adapter/rail.js`: `reorderChannel` republishes the destination category's full sibling list. wireweave `src/channels.js` `reorder(catId, ids)` assigns `position` and `categoryId` from it.
- `docs/js/adapter/voice.js`: the `volume` patch key comes from the SDK's `VoiceSettingsModal` (`design/src/components/voice/settings-modal.js`). Drop it and the master slider does nothing.
- `docs/js/adapter/theme.js`, `docs/js/state.js`: call `sdk.applyTheme` (zellous `light` maps to `paper`) so the SDK's own `247420:theme` self-apply cannot win the last write. The `zellous-theme` key is shared with the marketing landing (`docs/index.html`).
- `docs/js/adapter/chat.js`: wireweave `src/media.js` `sendMedia` has no announcement-admin check. The `composerLock` guard in `attachFiles` is the only gate on attachments.
- `docs/js/ui/dialog.js`: `ui.dialog.attach(modal, { role, label, onClose, focus })` is the one helper for every zellous-side hand-rolled dialog (legacy modals, `ui.confirm` as `alertdialog`, the first-run notice, the toggled `#authModal`).
  - It sets role and `aria-modal`, names the dialog from its `.modal-title` or `h2` (or `label`), traps Tab and closes on Escape through one capture listener on the topmost visible dialog, focuses `focus` or the first control after `setTimeout(fn, 0)`, and restores focus to the opener when the modal is removed. A toggled modal that is hidden rather than removed calls `ui.dialog.release(modal)` on hide.
  - SDK overlays in design keep their own implementations.
- `docs/js/legacy/nostr-channels-ui.js`: rename and delete are shown to owners only, which depends on wireweave `src/channels.js` keeping its `owner only` rejection.
- `docs/js/legacy/nostr-channels-ui.js`: the key-backup modal reveals the nsec only after an explicit click. Never render it on open.
- `docs/nostr-chat/index.html`: do not call `sdk.installStyles()`. It would stack a second kit CSS copy over the linked `247420.css` (`site/theme.mjs` calls it at build time, a different context).
- `docs/nostr-chat/index.html`: `s.async = false` keeps order within a phase; the loader awaits `window.__wireweaveReady` first, because other modules monkey-patch the bridge managers at evaluation time.
- `docs/nostr-chat/index.html`: the `window.X = null` placeholders (`window.nostrVoice = null` and the siblings) break the no-new-`window.X` rule. They stay because removing them changes behaviour.

## Quick path map

```
docs/
  index.html                         marketing landing (live)
  nostr-chat/index.html              the app (live); holds the importmap injector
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
  msgpackr.min.js                    binary codec
site/                                flatspace inputs (theme + content)
flatspace.config.mjs                 build config (CI only)
dist/                                CI build artifact
scripts/dev-server.mjs               static dev server; dev:local repoints deps at sibling checkouts
```

**How `docs/` reaches production.** `.github/workflows/gh-pages.yml` runs `npx --yes flatspace@1.0.23 build` and uploads `./dist` as the Pages artifact; Pages serves `dist/`, not `docs/`. `site/theme.mjs`'s `assets` map copies `docs/nostr-chat`, `docs/vendor`, `docs/css`, `docs/js` and `docs/msgpackr.min.js` into `dist/` verbatim; flatspace renders only the landing page from `site/content/`. Edit `docs/`; `dist/nostr-chat/` is a copy made on every deploy.

## Kit consumption (SDK JS + CSS, live from jsdelivr)

There is no local SDK copy and no vendored kit CSS; do not reintroduce one. Both pages link the bundled stylesheet `https://cdn.jsdelivr.net/gh/AnEntrypoint/design@<sha>/dist/247420.css`, and the importmap maps `anentrypoint-design` to the same `@<sha>/dist/247420.js`; both are pinned to a design commit in `docs/nostr-chat/index.html`, so a design push reaches zellous only when that SHA is bumped.
- The landing (`docs/index.html` stylesheet link and `site/theme.mjs` `SDK_URL`) carries the same pin.
- `scripts/ship/pin.mjs <design sha> [wireweave sha]` rewrites every `design@` and `wireweave@` SHA in those three files and recomputes the sha384 integrity values from the files jsdelivr serves at those SHAs: `integrity` and `crossorigin="anonymous"` on the stylesheet links, `SDK_INTEGRITY` in `site/theme.mjs`, and the `integrity` map of the importmap injector (the design bundle plus the closure of relative imports of wireweave `src/index.js`, 60 files at the current pin).
- Chromium enforces the importmap `integrity` map for module fetches (witnessed: a wrong hash fails the import, the right hash loads); a browser without support ignores it. Not covered: files a worker loads (`lane-worker.js` imports), the Google Fonts stylesheet and jsdelivr-served prismjs.
- `scripts/dev-server.mjs` `localize` strips every `integrity` before it repoints at the sibling checkouts, because those checkouts differ from the pinned bytes. A wireweave bump is still done by hand at the two sites, then run `pin.mjs` for the integrity map. The unused `rippleui` stylesheet is deleted; the landing and the app load one UI kit.

- The GitHub repo is `AnEntrypoint/design`; its npm package is `anentrypoint-design`. Don't confuse the two when building URLs.
- The bundle holds colors_and_type, app-shell, community, editor-primitives and community-app, all scoped under `.ds-247420`, which `<html class="ds-247420">` matches. Only `247420.css` is linked; the source cssParts are bundle inputs. A class missing from the bundle renders unstyled with no error, so confirm it is in `dist/247420.css` after an SDK change.
- To propagate an SDK change: run `node scripts/build.mjs` in the design repo, commit the rebuilt `dist/247420.{js,css}` (both are tracked; the design `.gitignore` excludes only `dist/index.html` and `dist/.nojekyll`), and push to `main`. zellous picks it up on the next page load.
- Tradeoff: boot depends on `cdn.jsdelivr.net`. The SDK import is in try/catch: on failure it sets `window.__sdk = null`, calls `window.__boot?.fail(...)` and rethrows, so the boot screen shows a message.
- `package.json` declares no `anentrypoint-design` entry. Only `site/theme.mjs` (the build-time landing) imports the SDK in Node; the app pages load it in the browser.
- `gmsniff` (vendors a kit subset, makes zero external-origin runtime fetches, must run air-gapped) and `agentgui` (vendors the built kit for offline operation) stay excluded from CDN loads. Do not convert either.

Two `design` CI gates apply before pushing an SDK change. The RTL lint (`scripts/lint-rtl-physical-properties.mjs`, run from `scripts/lint-css.mjs`) compares the physical-declaration count with the frozen baseline in `scripts/lint-rtl.baseline.json` (321): write logical properties (`inset-inline-*`, `margin-inline-start`, `text-align: end`), not `left`/`right`; `env(safe-area-inset-left)` names stay physical.
- Adding or renaming a component prop makes `docs/component-props.md` stale: run `node scripts/generate-component-docs.mjs` (plus `generate-component-types.mjs`, `generate-component-manifest.mjs`, `gen-exports.mjs`) and commit the result with the change.

**SDK components reach consumers as `C.X` only via the barrel.** `src/components.js` does `import * as components`, so a new export must be re-exported there. A consumer that polls for `!sdk.C.Foo` (see `docs/js/sdk-command-palette.js`) stays dead with no error, not a crash.

**Dev servers must send MIME types.** Browsers refuse ES modules served without `text/javascript`. `scripts/dev-server.mjs` sets them.

**Design tokens only.** `docs/css/*.css` use design tokens (`--bg`, `--fg`, `--accent`, `--green`, ...) from the bundled `247420.css` and defers layout to the SDK. Don't hardcode colours or add layout overrides for SDK classes. Overrides that match SDK selectors lose on specificity (an ink-theme token block beats a plain `:root` rule), so check computed values in a browser witness.

**No inline styles, no `!important`.** `docs/js` and `docs/nostr-chat/index.html` carry no `style="..."` attribute and no `el.style.x =` write: static looks are classes in `docs/css/*.css`, show and hide is the `hidden` attribute or an `open` class, and a dynamic value (a swatch colour, a menu position, the boot progress) is a custom property set with `style.setProperty` and read by a class rule.
- `!important` survives only on the reduced-motion override in `overlays.css`. `@layer` cannot replace it: the SDK bundle is unlayered, and unlayered rules beat every layer, so layering `docs/css` would weaken it; raise specificity (`html.ds-247420 ...`) instead.

## Working discipline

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

## Voice rooms and voice threads

The full rules, failover and upload measurements, VAD acceptance bar and catch-up measurements are in `docs/notes/voice.md`; read it before changing wireweave `src/voice.js`, `src/hub-liveness.js`, `src/vad/` or the voice-thread modules. The rules in short:
- Rooms of three or more use one relay hub (non-hubs connect only to it). Election is agreement on the `hub` claims in presence, then `uplinkClass`, then pubkey; a stale claim is void before the claimed peer's latest `join`.
- A peer built with `stableRelay: true` is preferred as hub, is held for 12 s of silence and banned for 60 s when it never connected; `bridge: true` exempts the Discord bridge from push-to-talk yield; presence carries `['s', serverId]` and `speaking`.
- Bridged messages carry `zdb-bridge`, `zdb-name` and `zdb-avatar` (wireweave `chat.js` `_noteBridgeIdentity`, details in `docs/notes/voice.md`); the presence extension feeds the rail and Discover counts.
- Hub loss is detected by presence `leave`, hub silence, ICE `disconnected` for 3 s, or a closed connection; agreement after a loss takes about 5 s.
- Witnesses: `node scripts/ship/voice-room.mjs room3` (and `failover`, `latejoin`, `rejoin`, `scale` modes) and `scripts/ship/thread-catchup.mjs`, both opt-in; `redraw.mjs` in the ship gate covers the live voice indicators.
- The voice thread clip filter and catch-up are tuned against corpora kept outside the repo; the acceptance bar and every committed constant are in `docs/notes/voice.md`.

@.gm/next-step.md
