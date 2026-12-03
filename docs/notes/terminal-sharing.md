# Terminal sharing (P0 design note)

Status: **proposal for the dispatcher's review. No code exists on the Zellous side, and none of the red checks below exists.** Spec: `zellous-platform.md` architecture 3 to 5, stage P3. The host side threat model is sharesies `docs/notes/host-security.md` (A1 to A17, built and red checked there). This note is the Zellous (guest and granting) side. Events, handshake, timing and relay failure: [capabilities and grants](capabilities-and-grants.md).

## Today's viewer (must be replaced, not extended)

- It accepts any peer that names itself `host` (wireweave `modules/sharesies.js` `_isHost`).
- It parses only a bare hex seed. sharesies 2.0.0 invites are `<seed>.<host key>` and require a proof, so the current viewer cannot join a 2.0.0 share, and the host command Zellous prints starts a share the Zellous viewer cannot open. Until P3 the module should say so, or learn the 2.0.0 invite and proof and pin the host key.
- It keeps no consent, role, watcher list or expiry.

## Flows (every step a click from the first screen)

1. **Share:** channel menu "Share a terminal". Zellous shows the host command with the user's public key. The CLI prints a pairing string; the user pastes it. Zellous shows app label, scopes, expiry, the server admins who may grant view, who will be able to see that the share exists, and the six word fingerprint which must match the terminal. Sign.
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

Kick or revoke: the terminal closes within 5 s with who did it. Ban, timeout, demotion: the same. Reduced health: "Moderation data is stale, you are read only". Closed: dropped, no automatic rejoin until a good read. Host gone: "Share ended"; nothing queued is sent on reconnect, input typed while disconnected is discarded.

## Threat model

Who: the sharer's host machine (trusted to enforce, may be careless); viewers; input holders, who **act as the sharer on the host** unless it is sandboxed; server admins; members without access; relays; a stranger who phishes a pairing string; the program on screen, which controls what viewers see.
Left over: viewers can copy or record anything shown; an input grant is as powerful as the host sandbox allows; screen content can imitate prompts and ask a viewer to type a secret; the existence and timing of a share and its grants are public.

## Abuse cases and red checks

Browser checks use a real PTY (sharesies from a pinned commit), the local relay, and start at the first screen. Each removes the safeguard and must fail.

| # | Abuse | What stops it | What is left | Red check |
| --- | --- | --- | --- | --- |
| T1 | A stranger sends a pairing string; signing it makes their machine appear as the victim's share and collect others' keystrokes | Plain warning, fingerprint compare, the CLI accepts only the owner key it was started with | A user who confirms without comparing | `term-pair`: the fingerprint step removed; signing works in one click |
| T2 | A peer calls itself host and serves a fake terminal | host key pinned from the delegation | none known | `term-impostor`: today's `_isHost`; the impostor's text shows |
| T3 | A viewer types | host drops it; guest does not send | none | `term-viewer-input` with a modified guest: bytes reach the PTY |
| T4 | Escape sequences write the clipboard, disguise links or answer queries | filter on both ends, widget features off | look-alike drawing | `term-escape` |
| T5 | A viewer is invisible to the sharer | watcher list from the host; a connection with no entry cannot receive | a viewer screen sharing onward | `term-watchers` |
| T6 | A nickname imitates a trusted person at the consent prompt | prompt shows npub, role and join date beside the name, at the host too | careless approval | `term-consent` |
| T7 | Consent for one person used by another | prompt and grant bound to pubkey; handshake binds the connection | a shared identity key | `term-consent-bind` |
| T8 | Repeated "ask to type" nags the sharer into yes | one pending request per person, 3 per share per hour, mute requests | persistence across accounts, bounded by who can view | `term-nag` |
| T9 | Access survives kick, ban, timeout, demotion or admin end | engine and ranked blocks | up to 5 s of output | `term-revoke`: output keeps arriving after 5 s |
| T10 | A banned viewer rejoins with a new connection or old grant | handshake names the person | another identity needs a new grant; a server-wide view grant admits any member, said in the dialog | `term-rejoin` |
| T11 | Stale input replayed after reconnect | input never queued | none | `term-replay` |
| T12 | The screen asks the viewer for a password or nsec | "remote screen" chrome; Zellous never asks for a key inside a share | a deceived viewer | `term-chrome`: terminal output can cover the label |
| T13 | Share cards used as spam or lures | cards only for a valid delegation from a holder of `cap-host`; one live share per person per channel | an admin can spam, and be removed | `term-card` |
| T14 | Output flood freezes the guest | guest buffer cap, frames dropped with a notice, close button stays responsive | slow rendering | `term-flood` |

Done for P3, as the spec says: read-only viewer cannot type and its frames never reach the PTY, a revoked viewer is dropped within seconds, a banned viewer cannot rejoin, resize is clamped, the shared app sees no inherited secrets; witnessed with a real PTY.

Open from the host side: its three sandbox tools have not been witnessed against the real tools. I would not offer input on a shell in the Zellous UI until one has.
