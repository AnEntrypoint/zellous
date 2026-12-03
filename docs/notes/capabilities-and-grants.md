# Capabilities and grants (P0 design note)

Status: **proposal for the dispatcher's review. No code exists, and none of the red checks below exists.** Spec: `zellous-platform.md` architecture 2 to 4 and 7, stage P2. Answers sharesies `docs/notes/zellous-host-contract.md`. Permissions come from the [policy engine](policy-engine.md).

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

## Resolving a grant

1. Verify the chain: delegation signed by the sharer, `host` and `session` match, not expired or revoked, sharer holds `cap-host` now.
2. Take the newest event **per (author, d)**. Two authors' events never replace each other.
3. A grant event with `revoked:true`, or an admin revoke, is a **block** with its author's rank. It defeats every grant for that grantee whose author does not outrank it, whatever the timestamps, until its author or someone higher lifts it. A kicked guest is not let back by a newer grant from the person who was overruled.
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

## Audit

Host events (`share-start`, `grant-used`, `join`, `leave` with counts, `input-enabled`, `denied`, `revoke`, `panic`, `share-end`) and moderation actions: kind 4400 (regular, append only; number to be confirmed unused before code), tags `s` and `r` only, content NIP-44 encrypted separately to the server owner, the sharer and each holder of view-audit (at most 32). **Members cannot read them.** Never terminal output, input, request bodies or query strings. `denied` is limited to 6 a minute per subject. Left public: that a session had activity, when, and from which host key. Grants themselves are public events, so who was granted access is visible to anyone reading the relays; the share dialog says so.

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

Not asked in the contract and required: the browser and the CLI both show a six word fingerprint of the pairing string before the user signs (see terminal sharing T1).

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
