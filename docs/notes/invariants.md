# Non-obvious caveats and code invariants

Moved out of AGENTS.md unchanged. Read the part that matches the code you are about to change.

## Non-obvious technical caveats

**Failures are reported, not swallowed.** `docs/js/failure.js` `reportFailure(what, error)` logs through `console.warn` with the reason; `adapter/call.js` uses it before the toast, and the bridge uses it for `setSinkId`, autoplay and bloop failures. wireweave logs voice signalling failures through `_dbg` (`offer-fail`, `rollback-fail`, `answer-apply-fail`, `renegotiate-fail`) and the relay pool emits `relay-message-error` for a message it could not handle (`bridge/network.js` reports it).
- The remaining `catch {}` in wireweave `voice.js` guard teardown calls (`close`, `stop`, `disconnect`) on objects that may already be closed, where the failure has no consequence to report.

**Voice settings have one name each.** The snapshot and signal names are `rnnoiseEnabled`, `autoGainEnabled`, `forceTurnEnabled`, `voiceBitrate`, `masterVolume`, `vadThreshold`, and they are also the `localStorage` keys. The SDK's patch keys (`rnnoise`, `autoGain`, `forceTurn`, `bitrate`, `volume`) map through `PATCH_SIGNALS` in `docs/js/adapter/voice.js`. `docs/js/state.js` copies the old keys `rnnoise`, `autoGain` and `forceRelay` to the new ones once and removes them. A patch calls `setAudioConstraints` only when it carries `inputId`, `rnnoise` or `autoGain`.

**App readiness is an event.** `docs/nostr-chat/index.html` dispatches `zellous:app-ready` on `document` right after `window.appReady = true`; `bridge/network.js` re-arms the relay grace from it instead of polling. The online flag of room members expires on one timer set to the next member's expiry (`bridge/chat.js`), not on a periodic render.

**Uploads go through Blossom for every file type.** `chat.sendImage()` routes any file through `window.nostrMedia.sendMedia()` (wireweave `src/media.js`): a direct browser `PUT` to a public Blossom server with NIP-98-style kind:24242 auth. The returned URL is embedded in a kind:42 message. Blossom has no type restriction; the 20MB cap is enforced in `media.js` and surfaced as a toast. `ui-actions.js`'s `handleFileSelect` and `files.js`'s paste and drag-drop handlers all use this path.

**gm's `browser` verb: if it CDP-times-out silently, read the launch log first.** The launch code is `AnEntrypoint/agentplug`'s `crates/agentplug-host/src/browser.rs` (not in this checkout), compiled into `~/.gm-tools/agentplug-runner`. `launch_chrome()` captures Chrome's output to `browser-chrome-profile-<session>/chrome-launch.log` and retries once with `--no-sandbox` on a sandbox denial. To reproduce from source, clone `AnEntrypoint/gm` (its `agentplug` submodule is the real source), `cargo build --release -p agentplug-runner`, and dispatch `browser` directly.

**The `browser` verb takes a `viewport=WxH\n` prefix** for device-viewport checks (a real CDP device-metrics override with touch emulation). Stack the prefixes in this order: `timeout=`, then `viewport=`, then `url=`, then the script body; out of order corrupts the parse. `@scale` (`375x667@2`) sets the device scale factor; a trailing `!desktop` disables mobile and touch emulation. The script body must `return` its value from inside an `(async()=>{...})()` wrapper.

**Enforcement points.** Bans, timeouts and personal mutes are enforced in wireweave's `chat.js` (send and both subscriptions) and `mutes.js` (NIP-51 kind:10000). A personal mute filters only the viewer's own view; an admin ban is server-wide. Chat deletions (NIP-09 kind:5) are honoured only when signed by the author, the owner or an admin, which is exactly who the client offers Delete to (moderators are not offered it and `chat.deleteMessage` refuses them); the signer's role is judged when read, so demoting an admin brings their removals back and promoting a member makes removals they signed earlier count; every `e` tag counts, and each page of history asks for the deletions of the ids on it (wireweave `src/deletions.js`), so a removal is never lost behind newer ones. Witness: `node scripts/ship/deletions.mjs`.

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
- `docs/js/bridge/auth.js`, wireweave `src/auth.js`: an optional passphrase stores the key only as `zn_sk_enc` (NIP-49 `ncryptsec1…`, vendored `nostr-tools/nip49`, injected as `nip49`) next to `zn_pk`; a protected key loads locked (`isLocked()`, `privkey` null, `sign` throws `KEY_LOCKED`, the bridge opens the unlock dialog `channelManager.showUnlockModal`). `protect` also encrypts every stored `zn_identities` entry with the same passphrase (`enc` replaces `sk`), `unprotect` reverses it, `_persist` of a new key clears `zn_sk_enc`. Passphrase protection is opt-in and not the default: the first-run gate mints a key without asking anything.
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

- **The service worker (`docs/nostr-chat/sw.js`) is network-first for this origin** and cache-first only for jsdelivr files named by a full commit or an exact version, so a deploy is never masked by the offline copy. It exists for installing and for starting with the network off; do not make same-origin files cache-first.
- **The chat renders a window of the newest 300 rows** (design `community-app/messages.js`). Code that needs an older row in the DOM dispatches a bubbling `ds-show-message` event with `{ id }` first.

## First visit and identity (2026-12-13)

No key is made on a visit with no identity until the person chooses one. The sign-in modal opens in its first-visit mode (`authFirstVisit`, Import key first). Making a key opens the welcome steps; closing the choice leaves the app signed out and makes nothing. An import runs a sync pull before any push, so a fresh browser cannot overwrite the key's synced settings or membership with defaults. Joined servers are part of the self-encrypted sync (`joined`): merged on import, and a server left on one device is not carried back from the relays.
