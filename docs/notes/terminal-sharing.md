# Terminal sharing (P0 design note)

Status: **approved in the review of 2026-12-03. Built on the Zellous side: flow 1 (browser pairing, signed delegation, End share) in `docs/js/features/terminal-share.js` over wireweave `capabilities/pairing.js` (witness `scripts/ship/term-pair.mjs`, `term-pair-stranger`); grants and removal (`features/terminal-access.js`), the share bar and the viewer (`modules/terminal-shares/`, design `modules/terminal/`) over wireweave `terminal-guest.js` and `capabilities/guest.js`, which replace the old seed viewer (witness `scripts/ship/term-view.mjs`: `term-impostor`, `term-viewer-input`, `term-escape`, `term-escape-query`, `term-revoke`); ask to type, the sharer's view of who is watching ("Who is watching" joins their own share with a view grant they give themselves) and "Read only" (witness `term-watchers`, `term-nag`). The remaining `term-*` checks are in `scripts/ship/term-guard.mjs` (`term-card`, `term-consent`, `term-consent-bind`, `term-replay`, `term-chrome`, `term-flood`, `term-rejoin`). Both need the sharesies keyboard fix of 4b23d50 or later.** Spec: `zellous-platform.md` architecture 3 to 5, stage P3. The host side threat model is sharesies `docs/notes/host-security.md` (A1 to A17, built and red checked there). This note is the Zellous (guest and granting) side. Events, handshake, timing and relay failure: [capabilities and grants](capabilities-and-grants.md).

## Today's viewer (must be replaced, not extended)

- It accepts any peer that names itself `host` (wireweave `modules/sharesies.js` `_isHost`).
- It parses only a bare hex seed. sharesies 2.0.0 invites are `<seed>.<host key>` and require a proof, so the current viewer cannot join a 2.0.0 share, and the host command Zellous prints starts a share the Zellous viewer cannot open. Until P3 the module should say so, or learn the 2.0.0 invite and proof and pin the host key.
- It keeps no consent, role, watcher list or expiry.

## Flows (every step a click from the first screen)

1. **Share:** channel menu "Share a terminal". Zellous creates a one-time pairing code and shows `sharesies --pair <code> <app>` with a copy button. The user runs it on their own machine; the CLI names the identity in the code and asks for a local confirmation, then answers. Zellous accepts only an answer bound to its own code, shows app label, scopes, expiry, the server admins who may grant view, who will be able to see that the share exists and the program's name (public on relays), and the six word fingerprint that the terminal also shows. Confirm and sign. Protocol: "Pairing" in the capabilities note.
2. **Grant view:** pick the server, a role or people; expiry.
3. **Join:** a share card in the channel, shown only for a valid delegation; it names the sharer from the signature. One signer prompt per session.
4. **Ask to type:** the viewer presses "Ask to type". The sharer gets a request in Zellous, then confirms at the host terminal for that person. Both are needed.
5. **While live:** a bar above the terminal lists who is watching and who can type, your own role and time left. The sharer has "make read only", "kick", "stop sharing"; any admin has "kick" and "end share".

## Host to guest additions

Frames AUTH 5, ROLE 6 and NOTICE 7 exist in sharesies 2.0.0. Zellous asks for one more, `WATCHERS 8`: JSON `{ watchers: [{ pubkey, scope }], you: { scope, until }, state: 'full'|'reduced', reason }`, sent on every change. Names are resolved by the guest from pubkeys, never taken from the host.

## Guest rules

- Connect only to the host key in the verified delegation; ignore every other peer and frame source.
- No input leaves without a live input grant; the host drops it anyway.
- The terminal renders with no clipboard, link, title or query handling: the same filter as the host (`terminal-filter.js`, shared as a package) runs again in the guest, and the terminal widget's link and clipboard features stay off.
- The frame around the terminal is Zellous chrome the terminal cannot draw over: sharer's name, "remote screen" label, role.
- A new viewer sees the current screen, including what was typed before they joined; the share dialog says so.
- Guests never resize unless they hold input.
- Bridged Discord channels never carry share cards or terminal content.

## Revocation and failure as the user sees them

Kick or revoke: the terminal closes within 5 s with who did it. The viewer also reads the relays itself: once it has seen its access and then sees it gone, it closes its own screen without waiting for the host (`term-view.mjs`, `term-revoke-guest`, with the host process frozen: 218 ms; without it the screen stays live past 12 s). Ban, timeout, demotion: the same. Reduced health: "Moderation data is stale, you are read only". Closed: dropped, no automatic rejoin until a good read. Host gone: "Share ended"; nothing queued is sent on reconnect, input typed while disconnected is discarded.

## Forwarded web apps in the app (2026-12-04)

The same pairing dialog signs a `sharesies --pair <code> --forward <port>` share; once the program answers, the dialog is titled for a web app, names the port once and offers full use in place of typing. The channel gets a bar with Who is there, Access and End share. Access gives read only, or full use to one named person (confirmed at the computer). Who is there joins the share only to read the host's watcher list; a named admin may do the same, and remove people. Nobody can open the app from Zellous until the share domain is chosen, and the bar says so. Witness: `scripts/ship/forward-share.mjs` (`--red`).

## Sandbox rule (dispatcher, 2026-12-03)

The host reports `sandbox: {active, kind, witnessed, shell, dangerConfirmed}` in its pairing answer and in every `WATCHERS` frame. `shell` is a list of program names (python3, vim and node say false, though typing into them can be as bad as into a shell), so the page's allowance never rests on it; a program that is not contained is watch only until its sharer used `--danger-shell`, and the warning says that whoever types acts as the sharer and that the host machine runs what they type. Corrected on 2026-12-04, after firejail let a guest out of every sharesies release from 2.0.0 to 2.0.12 (docker socket, sockets in `/tmp`, a leftover process keeping the share open): Zellous offers typing (`capabilities.mayType`) only when the report is (a) contained: `active`, `witnessed`, kind `bwrap` or `docker`, which sharesies 2.0.13 and later say on Linux; or (b) danger confirmed: not `active` and `dangerConfirmed`, which the host sets only when its sharer accepted running without a sandbox at that computer, on any system and for any program. Under (b) the dialog calls it dangerous and the typist sees, from the moment of joining, that this person's computer runs what they type without a sandbox. Everything else gets view only with why and how to change it: firejail, an unwitnessed sandbox (an older host, or any sandbox off Linux), no sandbox without the confirmation, no report. A viewer's page applies the same rule to the `WATCHERS` report, whatever the grant says. The report carries no version: an older host without a sandbox whose sharer confirmed the danger falls under (b). A typing grant signed on a firejail share before the rule stays on the relays until its sharer ends the share; a modified client would still be let in by the old host.

## Threat model

Who: the sharer's host machine (trusted to enforce, may be careless); viewers; input holders, who **act as the sharer on the host** unless it is sandboxed; server admins; members without access; relays; a stranger who phishes a pairing string; the program on screen, which controls what viewers see.
Left over: viewers can copy or record anything shown; an input grant is as powerful as the host sandbox allows; screen content can imitate prompts and ask a viewer to type a secret; the existence and timing of a share and its grants are public.

## Abuse cases and red checks

Browser checks use a real PTY (sharesies from a pinned commit), the local relay, and start at the first screen. Each removes the safeguard and must fail.

| # | Abuse | What stops it | What is left | Red check |
| --- | --- | --- | --- | --- |
| T1 | A stranger starts a CLI with the victim's public key and talks the victim into signing it, so the stranger's machine appears as the victim's share and collects others' keystrokes | The pairing runs from the browser: there is no field to paste a host's string into, and only a CLI that holds this browser's secret nonce can produce an answer it will show. Fingerprint as a second check | Someone who obtains the code inside its 5 minutes (screen share, shoulder) can answer; two answers burn the code, and a lone thief's answer shows a fingerprint that is not on the user's terminal | `term-pair-stranger`: a CLI that never saw the nonce, with the victim's public key, publishes answers (no MAC, wrong MAC, copied pair id); remove the MAC check and a delegation can be signed for it |
| T1b | The reverse: a stranger sends the victim **their** code and the victim runs it, so the victim's machine becomes the stranger's share | The CLI shows whose browser the code belongs to (npub and published name), says what that person will control, answers nothing without a local confirmation; input still needs a prompt at this terminal and a shell still needs the danger flag | A user who runs a stranger's command and confirms has no protection, as with any command | `term-pair-reverse` (host side): remove the confirmation; the CLI answers unattended |
| T2 | A peer calls itself host and serves a fake terminal | host key pinned from the delegation | none known | `term-impostor`: today's `_isHost`; the impostor's text shows |
| T3 | A viewer types | host drops it; guest does not send | none | `term-viewer-input` with a modified guest: bytes reach the PTY |
| T4 | Escape sequences write the clipboard, disguise links or answer queries | filter on both ends, widget features off | look-alike drawing | `term-escape` |
| T5 | A viewer is invisible to the sharer | watcher list from the host; a connection with no entry cannot receive | a viewer screen sharing onward | `term-watchers` |
| T6 | A nickname imitates a trusted person at the consent prompt | prompt shows npub, role and nickname, at the host too (no join date: nothing signs one) | careless approval | `term-consent` |
| T7 | Consent for one person used by another | prompt and grant bound to pubkey; handshake binds the connection | a shared identity key | `term-consent-bind` |
| T8 | Repeated "ask to type" nags the sharer into yes | one pending request per person, 3 per share per hour, mute requests | persistence across accounts, bounded by who can view | `term-nag` |
| T9 | Access survives kick, ban, timeout, demotion or admin end | engine and ranked blocks | up to 5 s of output | `term-revoke`: output keeps arriving after 5 s |
| T10 | A banned viewer rejoins with a new connection or old grant | handshake names the person | another identity needs a new grant; a server-wide view grant admits any member, said in the dialog | `term-rejoin` |
| T11 | Stale input replayed after reconnect | input never queued | none | `term-replay` |
| T12 | The screen asks the viewer for a password or nsec | "remote screen" chrome; Zellous never asks for a key inside a share | a deceived viewer | `term-chrome`: terminal output can cover the label |
| T13 | Share cards used as spam or lures | cards only for a valid delegation from a holder of `cap-host`; one live share per person per channel | an admin can spam, and be removed | `term-card` |
| T14 | Output flood freezes the guest | at most 1 MiB waits to be drawn, the rest is skipped and the panel says so; the host also drops a guest more than 16 MiB behind; close button stays responsive | slow rendering | `term-flood` |

Done for P3, as the spec says: read-only viewer cannot type and its frames never reach the PTY, a revoked viewer is dropped within seconds, a banned viewer cannot rejoin, resize is clamped, the shared app sees no inherited secrets; witnessed with a real PTY.

From the host side: bubblewrap and docker were witnessed on Linux and held; firejail did not and was withdrawn in 2.0.13 (sharesies `docs/notes/sandbox-witness.md`).
