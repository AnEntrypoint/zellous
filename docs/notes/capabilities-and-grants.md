# Capabilities and grants (P0 design note)

Status: **approved for building (P2) in the review of 2026-12-03, with the pairing, kind 4400 and script integrity amendments. Grant resolution is built: wireweave `src/capabilities/` (`decide`, `needsPrompt`, `delegationState`, `filters`, `health`, `auditReaders`, vectors beside it), shared with the sharesies host. `decide` takes an already parsed delegation: the caller must have verified its chain. Of the Zellous UI half, browser pairing is built (`capabilities/pairing.js`, witness `term-pair.mjs`); granting, joining and the live view are not.** Spec: `zellous-platform.md` architecture 2 to 4 and 7, stage P2. Answers sharesies `docs/notes/zellous-host-contract.md`. Permissions come from the [policy engine](policy-engine.md).

## Capability

Something one member runs and others use: `terminal`, `forward`, later files, boards, bots. A first party manifest registered beside the module registry:

```
{ id, scopes: [{ id, risk, roleTargets, serverTargets, prompt }], permissions, caps, audit: [types], warning }
```

## Keys

| Key | Made by | Signs | Never |
| --- | --- | --- | --- |
| Identity key | the user | delegations, grants, revocations | leaves the browser or signer |
| Host session key | the host program, in memory | challenge replies, watcher lists, host audit | grants |
| Guest session key | the guest's browser, in memory | handshake answers | chat, roles, grants |

The policy engine accepts a delegated key only for the purpose its delegation names.

## Pairing

The browser starts it, so nothing a stranger sends can end up in the user's signature.

1. The browser draws a 16 byte secret nonce and shows a pairing code (bech32 `zpair1…`): version, nonce, the user's public key, expiry (5 minutes) and one to three relay addresses. It is copied or typed into the user's **own** CLI: `sharesies --pair <code>`. The nonce stays in memory; a reload or cancel ends the pairing.
2. The CLI shows the identity in the code (npub and published name) and what it will control, and asks for a local confirmation. Then it makes its session key and publishes a kind 30078 answer signed with it: d `zellous-pair:<pair id>` where pair id is a hash of the nonce, NIP-40 expiry equal to the code's, content host, dht, session, cap, label, scopes and `mac = HMAC-SHA256(nonce, canonical(those fields, the user's key, expiry))`. The nonce is never published.
3. The browser considers only answers whose MAC verifies. After the first it waits 3 s; a second valid answer from a different key burns the code and says that someone else has it.
4. The browser shows the answer and the six word fingerprint (derived from the MAC input, also printed by the CLI). On confirm it signs the delegation, with the pair id in it, for that key only. The code is then dead, used or not.
5. The CLI accepts only a delegation signed by the key in the code, naming its session key and pair id.

This replaces the pairing string of the sharesies contract.

## Events

Kind 30078, d tags in the `zellous-` namespace, and always the single letter tags `s` (server) and `r` (session) so relays can filter. NIP-40 `expiration` on delegations and grants.

| Object | Author | d tag | Content |
| --- | --- | --- | --- |
| Host delegation | sharer | `zellous-delegation:<session>` | v, host, dht, session, cap, server, channel, scopes, admins, relays, label, exp (at most 24 h), revoked |
| Grant | sharer; for view or read also a named admin | `zellous-grant:<session>:<grantee>` | v, cap, scope, target (one of user, role, server), host, exp (at most 15 min), nonce, revoked, forward also port |
| Admin revoke or kick | any server admin | `zellous-revoke:<session>:<grantee or *>` | kind of action, revoked (false lifts) |
| Guest delegation | guest identity | `zellous-guest:<session>:<guest key>` | exp (at most 12 h), revoked |

`<grantee>` is a pubkey, `role.<id>` or `server`.

## Who may grant what

- Starting a share needs `cap-host:<capability>` in that channel (default: owner and admins).
- View or read: the sharer, or a server admin listed in the delegation's `admins` who is still an admin now. To a user, a role or the server, with no per person prompt.
- Input or full: the sharer only, to a named person only, never a role or the server, and the host prompts for that person before their first use.
- Any server admin can revoke or kick any share in the server, including the server owner's. The owner can lift it.

## Wire formats fixed by the host (normative, dispatcher 2026-12-03)

| Thing | Form |
| --- | --- |
| Pairing code | bech32, prefix `zpair`: version byte 1, 16 byte nonce, 32 byte user key, expiry (u32 big endian, seconds), relay count (1 to 3), then length prefixed URLs |
| MAC input | `JSON.stringify(["zellous-pair",1,host,dht,session,cap,label,scopes,port or null,user,expiry])`; `mac` is its HMAC-SHA256 under the nonce, hex |
| Pair id | SHA-256 of the nonce, hex |
| Fingerprint | the first six 11 bit groups of SHA-256 of the MAC input, as BIP-39 English words |
| Pairing answer | kind 30078 by the session key, tags `d`, `r`, `p` (user), `expiration`; content `{v,host,dht,session,cap,label,scopes,port?,mac}`; no `s` tag. It also carries `sandbox` outside the MAC input |
| Delegation content | the answer's `host,dht,session,cap,port` unchanged, plus `server,channel,scopes,admins,relays,label,pair,exp,revoked` |
| WebRTC | the host session key is also the signalling key; the room is `roomForHost(host)` |
| Frames | `CHALLENGE 9` host to guest `{nonce,session}`; `AUTH 5` guest to host `{delegation,answer}` within 5 s of connecting, so the guest delegation is signed before connecting; `WATCHERS 8`; `FORWARD 10` |
| Ask to type | kind 30078 by the viewer's identity, tags `d` (`zellous-ask:<session>`), `t` `zellous-ask`, `r` session, `p` sharer, `expiration`; content `{exp}` at most 5 minutes ahead. The sharer's client shows it only for a person who may view and may not yet type, one per person, at most 3 per person per share per hour, with mute; allowing publishes the input grant and the host still prompts. wireweave `capabilities/ask.js` |
| Audit content | kind 4400, `{"zellous":"audit","v":1,"to":{"<reader>":"<NIP-44 ciphertext>"}}`; plaintext `{zellous,v,type,at,...}`; readers include the built-in admin role (it holds view-audit) |

Forwarding message encoding is the host's and is recorded in [web forwarding](web-forwarding.md).

## Resolving a grant

1. Verify the chain: delegation signed by the sharer, `host` and `session` match, not expired or revoked, sharer holds `cap-host` now.
2. Take the newest event **per (author, d)**. Two authors' events never replace each other.
3. An admin revoke or kick (`zellous-revoke`) defeats every grant for that grantee, the server owner's included, whatever the timestamps, until an admin of equal or higher rank lifts it (so the owner can lift it). A grant with `revoked:true` from the sharer defeats every grant: a named admin never overrides the sharer's own revocation. A `revoked:true` grant from a named admin defeats grants whose author does not outrank that admin.
4. The subject must pass `decide` now: not banned, timed out or (for input) muted in that channel.
5. `until` is the earliest of grant, delegation and guest delegation expiry.

Revocation events carry no expiry shorter than the delegation they act on, so a relay cannot expire the block before the grant.

## Handshake

1. Once per session the guest's identity signs a guest delegation (one signer prompt).
2. The guest connects with its signalling key; the host sends `challenge { nonce, session }`.
3. The guest returns the delegation and a kind 22242 event signed by the guest session key: tags `challenge`, `p` host, `r` session; content the signalling pubkey of this connection; `created_at` within 60 s. Never published.
4. The host verifies, resolves the strongest live grant, calls `decide`, and for input prompts.

## Revocation timing

| Change | Effect at the host |
| --- | --- |
| Host panic, kick, local revoke | immediate, needs no relay |
| Revoke, ban, timeout, demotion, delegation revoke | within 5 s of the host seeing it; sessions re-evaluate on every event and every 5 s |
| Grant expiry | at the deadline, also checked on every input message |
| Revocation withheld from the host by relays | bounded by the 15 min grant expiry for grants; bans and demotions have no expiry and rest on the relay quorum |

The granting browser renews live grants every 5 minutes while it is open. Closing it ends access within 15 minutes; this is deliberate.

## Relay failure

`health` is the same pure function on both sides. A good read is an end-of-results answer from `floor(n/2)+1` of the delegation's `relays` to the policy filters, probed every 20 s.

| Last good read | Host and guest UI |
| --- | --- |
| under 60 s ago | full |
| 60 to 120 s | input and full fall to view and read; banner says why |
| over 120 s | every guest dropped |

A hostile relay can withhold or replay, not forge. Replayed older grants lose to newer ones from the same author and to any block.

Shared with the bridge (dispatcher, 2026-12-03): the bridge imports `decide`, `filters` and `health` from the pinned wireweave and reimplements none of them; `health` is built with this stage. The default policy relays are relay.primal.net, nostr.sathoarder.com, x.kojira.io and relay.nostr.net ([relay note](relays.md)). The bridge role carries no capability bit, and the bridge switch order is in the [policy engine note](policy-engine.md).

## Audit

Host events (`share-start`, `grant-used`, `join`, `leave` with counts, `input-enabled`, `denied`, `revoke`, `panic`, `share-end`) and moderation actions: kind 4400 (regular, append only; see "Kind 4400"), tags `s` and `r` only, content NIP-44 encrypted separately to the server owner, the sharer and each holder of view-audit (at most 32). **Members cannot read them.** Never terminal output, input, request bodies or query strings. `denied` is limited to 6 a minute per subject. Left public: that a session had activity, when, and from which host key. Grants themselves are public events, so who was granted access is visible to anyone reading the relays; the share dialog says so.

## Kind 4400

Checked 2026-12-03 and found unused:
- word search for `4400` in the sources of wireweave, zellous (`docs/js`, `scripts`), zellous-discord, sharesies and design: no hit;
- the kind table in the `nostr-protocol/nips` README and `schema.yaml` of `nostr-protocol/registry-of-kinds`: no entry (nearest registered: 4454, 4455, 4550);
- a read-only request `{kinds:[4400], limit:100}` with a throwaway connection: relay.primal.net, relay.nostr.net, nostr.sathoarder.com, purplerelay.com and relay.nostrcheck.me answered end of results with no event; relay.snort.social and relay.damus.io returned 503 and nos.lol timed out.

This cannot show that nobody uses it privately; readers therefore require the `zellous` content version and a trusted author, and the check is repeated when the code is written.

## Script integrity

Both session keys live in memory, so the stated risk is script injection into the app page. Two requirements, built before any share ships. Both are in the app page: `scripts/ship/csp.mjs` writes the policy, `scripts/ship/csp-live.mjs` (ship gate, with `--red` and the pinned CDN form `CSP_CDN=1` in the daily run) witnesses `cap-csp` and `cap-thirdparty`.

- **No third-party script origin.** Every script byte comes from the app's own origin or from an AnEntrypoint repository pinned by commit on jsdelivr with sha384 integrity. The libraries under `docs/vendor` are third-party code served as hashed first-party copies (`vendor.sha256`); that stays the rule.
- **A Content-Security-Policy that blocks inline script**, as a meta tag (GitHub Pages sets no headers): `script-src 'self' https://cdn.jsdelivr.net/gh/AnEntrypoint/` plus a hash for the import map only, which is the one inline script left; the other blocks of the page are files in `docs/js/page/`. No `unsafe-inline`, no `unsafe-eval`; `object-src 'none'`; `base-uri 'self'`. `pin.mjs` rewrites the hash with each pin. Measured: `wasm-unsafe-eval` is required (without it the noise suppression processor never registers); `worker-src 'self' blob:` is required by the audio lane worker, which wireweave starts from a blob that imports a pinned file; the voice worklets are now pinned files, because a blob worklet would have needed `blob:` in `script-src`; msgpackr, whose `new Function` probe was the only violation, was loaded and used by nothing and is removed. The design kit's loaders for Prism, Mermaid and KaTeX point at npm CDNs and are blocked; no Zellous surface calls them.
- Left: a meta policy cannot set `frame-ancestors`; a path restriction is weaker after a redirect; a compromise of an AnEntrypoint repository or of a vendored library before it was hashed is not stopped by either rule.

## Third party capabilities (design only until approved)

An iframe with an opaque origin, or a worker, talking to a proxy over one MessagePort. The proxy exposes only the calls its grant's scopes list, rate limited; never the module `ctx`, signing, storage, the relay pool or other channels. Installing needs manage-server and shows the scopes. Anything needing a signature goes through a first party confirm that shows the exact event.

## Where I differ from the sharesies contract

| Contract | This note | Why |
| --- | --- | --- |
| `d=delegation|<session>`, `grant|<server>|<channel>|<grantee>` | `zellous-` namespaces keyed by session; `s` and `r` tags | Two shares in one channel would replace each other's grants; relays cannot filter inside `d` |
| Newest `created_at` per `d` wins | Newest per (author, d), then ranked blocks | Otherwise a named admin's newer grant overrides the sharer's revocation |
| A revoke wins over any older grant | A block wins until lifted by equal or higher rank | Otherwise re-granting one second later undoes an admin kick |
| `d=revoke|<server>|<session>|<grantee>` | same fields, session keyed | consistency |
| `decide({events, server, channel, subject, cap, scope, now})` | adds `session`, injected `verify`, returns `needsPrompt`; `filters` and `health` exported with it | the host should not reimplement subscriptions or quorum |
| Quorum of the server's relays | the delegation carries the list (3 to 8), taken from the server rules | the server has no relay list today |
| Audit readability open | owner, sharer, view-audit holders only, encrypted | join and leave records name people |

Agreed unchanged: the delegation chain from a public owner key typed into the CLI, the 24 h and 12 h and 15 min bounds, the challenge handshake, 5 s re-evaluation, 60 s and 120 s degradation, no terminal content in audit.

Changed after review: the pairing runs from the browser to the CLI (see "Pairing"); the contract's CLI-printed pairing string and the paste step are gone. The six word fingerprint stays as a second check.

## Abuse cases and red checks

Vector checks in `scripts/ship/policy-vectors.mjs`, browser checks on the local relay with a fault proxy; each removes the safeguard and must fail.

| # | Abuse | What stops it | What is left | Red check |
| --- | --- | --- | --- | --- |
| C1 | Grant forged or signed by a key without the right | chain verification | a stolen identity key | `cap-chain` |
| C2 | A grant for one session, host or capability replayed on another | session, host, cap bound in content and tags | none known | `cap-replay` |
| C3 | Overruled granter re-grants | ranked blocks | the same person using a second member key still needs a grant from someone allowed | `cap-block`: newest-wins only; the kicked guest returns |
| C4 | Input granted to a role or by an admin | scope rules | none | `cap-input-target` |
| C5 | Named admin demoted after delegation | rights judged now | up to 5 s | `cap-demoted` |
| C6 | Withheld revocation | quorum, 15 min expiry | a consistent hostile majority, for 15 min | `cap-withhold`: single relay read; access continues |
| C7 | Relays unreachable, host keeps serving | health degradation | 60 s of input on old data | `cap-health` |
| C8 | Handshake answer replayed from another connection | nonce and signalling key binding | none known | `cap-challenge` |
| C9 | Guest session key stolen from the browser | memory only, session bound, 12 h, revocable | script injection in Zellous can use it while the page is open | `cap-guestkey`: the key appears in storage |
| C10 | Delegated key used to post chat | purpose check | other Nostr apps ignore the purpose, but the key is not the user's | `cap-purpose` |
| C11 | Audit readable by anyone, or carrying content | encryption, field allow list | metadata | `cap-audit`: plaintext or terminal bytes found on the relay |
| C12 | Flood of denied attempts buries the log or the relays | rate limit | noise within it | `cap-audit-rate` |
| C13 | Capability without `cap-host` appears as a share | delegation check in guest UI | none | `cap-host` (UI) |
| C14 | Third party code reaches signing or storage | proxy and opaque origin | not built | `cap-proxy`, when built |
| C15 | Injected inline script reads a session key | CSP | script from an allowed origin | `cap-csp`: an injected inline `<script>` and an `onerror` attribute run once the policy is removed |
| C16 | The page loads script from somewhere else | own origin or pinned org commit only | see Script integrity | `cap-thirdparty`: a browser boot from the first screen lists every script response; add one foreign origin or drop one integrity entry and it fails |
