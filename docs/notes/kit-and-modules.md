# GUI ownership, kit consumption, modules, account configuration and parity

Moved out of AGENTS.md unchanged. The design kit and the module registry are the two places most changes land.

## GUI ownership: the SDK owns the whole app

The chat and community GUI lives in `anentrypoint-design`. Its `src/community-app.js` exports `mountCommunityApp(root, adapter)`, which composes every surface (topbar, rail, chat body, member list, voice view, user panel, and all overlays) and wires them to an injected adapter. It is barrel-exported as `window.__sdk.C.mountCommunityApp` and styled by the `community-app.css` cssPart. The adapter fields are documented in the design repo's `AGENTS.md`; a reference kit with a mock adapter is at `ui_kits/community-app/` in that repo.

**zellous is a thin consumer.** `docs/js/nostr-adapter.js` builds the adapter `{get()->snapshot, subscribe(cb), actions, helpers}` from one builder per surface in `docs/js/adapter/` (`signals`, `call`, `theme`, `frame`, `rail`, `chat`, `dm`, `members`, `voice`, `settings`, `overlays`, `session`), then calls `mountCommunityApp(#app, adapter)`. The builders read `window.stateSignals` and the feature-module actions.
- `subscribe` registers a `window.__effect` (set in `docs/nostr-chat/index.html`) over the reactive signals. The overlay globals `__contextMenu`, `__emojiPicker` and `__commandPalette` are re-exposed from the returned `app.api`. Of the old subtree mounts only `docs/js/sdk-command-palette.js` remains, still listed in `index.html`'s `scripts[]`.

To add a surface: compose it in `mountCommunityApp` reading from the adapter, add the adapter field, and map it in the matching `docs/js/adapter/*.js` builder. The DM home is `docs/js/adapter/dm.js` (`dmConversations`); display-name editing goes through `setDisplayName` in `docs/js/bridge/auth.js`.

**Final cleanup deferred** (high blast radius; wait until every surface is migrated): deleting `docs/css/base.css`, `modals.css`, `overlays.css`, and switching from subtree mounts to a top-level `mount(#app)`. Until then these stylesheets co-exist with the SDK's `community.css`; the SDK's `cm-*` classes do not collide with zellous's names.

If you find yourself editing anything under `docs/vendor/`, stop: it is a third-party drop. Protocol behaviour changes belong in the `wireweave` sibling repo (`../wireweave`), consumed over CDN at the pinned SHA, not vendored.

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

## Account configuration (ledger entry 199)

The settings panes My Account, Profiles, Key & Security, Relays, Privacy, Data and Sync are `design/src/components/game3-account.js`, fed by `docs/js/adapter/account.js` (snapshot `account`, `avatars`, `profileMeta`; actions `account*`) over `docs/js/bridge/account.js` (`window.nostrAccount`, image resize, generated avatar, preference sync IO) over wireweave `src/account.js` (`ww.account`).
- Public fields go to kind 0, private ones to a NIP-44 self-encrypted kind 30078 (d `zellous-account:self`), relays to kind 10002. Avatars reach every surface through the registry in `game3-hue.js` (`game3SetAvatars`, set at the top of each render): pass the pubkey as the second argument of `game3AvatarBg` and `game3AvInitial`.
- NIP-46 (wireweave `src/remote-signer.js`, session in `zn_bunker`, vendored `nostr-tools/nip46` and `qrcode-generator`), DM read receipts (kind 7 rumor tagged zellous-read, off by default) and the nickname look-alike warning are built (entry 200); a nickname look-alike is warned about, not blocked. When witnessing, use the local relay: a call to `account.resetRelays()` in node reaches real public relays.

Beyond the local EphemeralRelay (ledger 262): the account kinds were run against a second relay implementation (`@nostr-relay/core`, sqlite) with a rejecting and a slow relay in front, and NIP-46 against a local bunker.
- What that found and fixed in wireweave: `publishAndWait` resolved false when any relay rejected before the accepting relay answered (a relay list or private-settings push reported failure while stored); a fresh server's channels and the Sync now pull never loaded on a relay that caps REQs at 20 because per-server subscriptions of every visited server stayed open (35 subscriptions after four servers, now one set) and collect REQs queued behind them; a hung or offline bunker made every signing request wait forever (`RemoteSigner.requestTimeoutMs`, 30 s).
- The app's relay list is wireweave's default (`src/relay-pool.js`): primal, snort.social, nostr.net, nostr.sathoarder.com, purplerelay.com and relay.nostrcheck.me; primal allows 21 and sathoarder 22 subscriptions, so the pool schedules chat, forum, channel, policy and voice requests first and `scripts/ship/subs-cap.mjs` witnesses a 21 cap; damus.io (its WebSocket is down for every client) and nos.lol (blocks the bridge host) were dropped, and `scripts/ship/relay-down.mjs` and `account-relays.mjs` map the new hosts. Still unwitnessed: public relays honouring kind 0, 10002 and 30078 writes (nothing is published to them), real signer apps (nsec.app, Amber), real hardware.

The bottom-left user panel (`design/src/components/game3-user.js`, `game3-usermenus.js`, wiring in `design/src/community-app/user-panel.js`) holds the avatar menu, inline rename, status menu with expiry presets, the account menu and the Set up your profile modal (entry 201). Stored identities live in `zn_identities`, setup state in `zellous-setup`. Tap targets: a clickable element directly above a small one steals touch taps, so every small control needs its own handler.

## Game-3 parity: where it stands (closing state, ledger entries 188 to 198)

The interface is a port of game-3 (`scripts/ui.js` in the sibling `game-3` checkout, `../game-3` or `GAME3_DIR`) minus Spawn and savi. Every surface listed in entry 198 was compared at 1440x900 and 390x844; the ledger holds each witness. To continue:
- Known and left on purpose: the Spawn 50 px chrome reservation, Spawn wording, Catch up and Catch me up, the language and zoom pickers, DM hover bars (extra over game-3), own-name colour #5865f2, the home-mode quick switcher listing only servers visited in the session, the radio being a synthesised loop (game-3's radio mp3 is a Spawn-hosted CDN asset, so it is a Spawn part).
