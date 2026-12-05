# Encrypted signalling for shares: a design note

Status: approved 2026-12-05 with two changes (no cutoff date; the name sealed to everyone entitled to the card). Signals and the pair answer are built and live (zellous 5c49fb9, wireweave 0ac6e06); the delegation's program name stays in clear (decided 2026-12-05, B in N). Host side: sharesies `docs/notes/encrypted-signalling-host.md`; hosts seal from sharesies 2.0.16 (2.0.15 and older do not), and `term-sealed` reads a whole share with a sealing host back from the relays.

## What relays hold today

One terminal share, one guest given viewing access, three joins, read back from one local relay (zellous 8e3e27f, wireweave 61fda06, sharesies 487fe32):

| Record | Count | Content, bytes (all) | Clear and sensitive |
| --- | --- | --- | --- |
| `zellous-pair` (host's answer) | 1 | 391 | program name, containment report |
| `zellous-delegation` (the sharer) | 1 | 529 | program name; server, channel, admins, offered scopes |
| `zellous-grant` | 1 | 335 | who may watch or type |
| `wireweave-data` presence | 7 | 807 | that a host and a guest key are in a room, `host` or `guest` |
| offer | 3 | 1728 | connection password and fingerprint |
| answer | 3 | 1697 | the same |
| candidate (`ice`) | 9 | 2031 | every address of both ends, local ones included |

The delegation carries no containment report (measured field list); the sharesies table says it does. sharesies main now sends `dht` empty in a paired terminal share: wireweave only needs it to be a string and Zellous reads it nowhere. Joining took 447, 605 and 491 ms from the click to a live screen.

## Proposal

### S. Signals (decision 1: build)
- Seal the whole signal (`type`, `data`, `since`, `peerSince`) with NIP-44 between the two signalling keys that already exist: the host's session key and the guest key made for that join. Content becomes `{"v":1,"enc":"nip44","box":"…"}`. No new key material; login, signers and stored keys are not touched.
- The `d` tag stops naming the kind: its last part becomes the first 16 hex digits of SHA-256(conversation key, slot), slot being `offer`, `answer` or `ice:<time>`, so offers still replace each other.
- `DataSession` takes an optional `seal` (`admits(peer)`, `seal(peer, text)`, `open(peer, text)`). Without it nothing changes. Opening happens only for a peer that is admitted (a guest admits the delegation's host only; a host what it admits today), before any peer object exists. A box that does not open creates nothing. Signals of one peer are opened in arrival order.
- Presence gains `"seals":1`. Older readers ignore the field and a content without `type`.

### Migration and downgrade (approved)
- No cutoff date: plain signals stay accepted, so sharesies 2.0.15 and older and cached pages keep working.
- Seal to a peer whose presence says `seals` or that has sent a box that opens; otherwise send plain.
- Per-peer downgrade guard: once a peer has shown either, nothing plain is sent to it, and a plain signal under its key is refused, for the life of that session. Presence is signed: a relay can withhold it, which delays the connection, and never produces a plain signal to a peer already seen sealing.

### The format, as built
- Presence content gains `"seals":1`.
- A sealed signal keeps kind 30078 and the tags `p` and `r`. Content `{"v":1,"enc":"nip44","box":…}`; the box is NIP-44 v2, under the conversation key of the two signalling keys, of the JSON `{type,data,since,peerSince}`.
- The `d` tag is `wireweave-data-rtc:<room>:<from>:<to>:<slot>`, slot being the first 16 hex digits of SHA-256(hex(conversation key) + ':' + name), name being `offer:sdp`, `answer:sdp` or `ice:<milliseconds>`.
- Only a peer the session admits is opened. API: `sessionSeal({nostrTools, secretKey, admits})`, the `seal` option of `DataSession` and of `SharesiesSession`.
- Pair: the user publishes kind 30078, `d` = `zellous-pair-opens:<pair id>`, with an expiration, content `{"v":1,"opens":"nip44"}`. A host that sees it may answer without `label` and `sandbox` in clear and with `sealed`, NIP-44 from its session key to the user, of `{label, sandbox}`. The pairing MAC and the six words stay over the clear values. An extension or remote signer is asked twice more: to sign the record and to decrypt.

### N. Program name and containment
- Pair answer: built, as above. It waits for a host that seals.
- Delegation: **B, decided 2026-12-05: the program name stays in clear.** The share dialog says so. The note's premise was wrong and so was the approval's "other members see 'a terminal' as today": today every member of the channel reads the program name on the share card, also one with no access (`term-view`: "sharing a terminal: bash … You have no access yet"). The delegation carries no containment report.
  - A, as approved: seal the name to the sharer, the listed admins and each grantee. A member without access loses the name until granted. A grant to a role or to the server is a group, so those need one box per member or a shared key.
  - B: leave the delegation's name clear. Nobody loses anything; the name stays public on relays. Chosen; it is a program name.

### Left in clear (state it in the privacy text)
The program's name in the delegation (for a web app also its port), so anyone reading the relays learns what is shared. Two keys exchange signals, when, how many, their size; the relay sees each connection's address; the delegation's server, channel, owner, admins and offered scopes (so an offer of typing is visible, though not whether the program is contained); grants name who may watch or type; the room name can be computed from the host key. Hiding grants is a change to the permission records, not part of this.

### V. Voice (decision 4: not in this step; built later, see `voice-signal-sealing.md`)
Voice signals carry the same addresses, in clear. They are signed by the person's own key: sealing them means one signer call per signal each way, a prompt or a round trip with NIP-07 or NIP-46, and the Discord bridge (pinned to an older wireweave) has to learn it too. Recommend a separate note after shares are done, measured with a remote signer. File stores and the web forward use `DataSession` between session keys and get S with the same code once named.

## Cost
- Measured on this host in headless Chromium: key agreement 4.5 ms (once per new peer and side), seal plus open of 1200 bytes 0.6 ms. About 8 ms a side per connection against 450 to 600 ms to join.
- Content grows 1.7 times: the 15 signals of the three joins go from 5456 to 9420 bytes, about 1.3 KB per join per relay.
- Measured after the build, two browsers over real WebRTC, 6 joins: median 62 ms plain and 88 ms sealed (library sessions, not a full share); 4 signals, 4397 against 5496 bytes.

## Threat model
- A relay or anyone reading it: loses addresses, connection passwords, fingerprints and the pair answer's program name and containment. Keeps the delegation's program name and the metadata listed above.
- A relay that withholds or reorders: can delay or deny a connection, as today; cannot force plain once sealing was seen. In the first moments of a session with a peer it has never seen, withholding presence only withholds the connection.
- A stranger writing to the room: costs at most nothing to a guest (only the host's key is opened) and 5 ms per admitted-looking new sender to a host, bounded by its admission rule.
- A stolen session key opens that session's signals: it already is that end.
- Not covered: the peer itself learns addresses (that is the direct connection; a relay-only mode is a different step).

## Red checks
| Id | Check | State |
| --- | --- | --- |
| ES1 | A recording relay holds no address of either end between sealing sessions | `seal-page` seal-clear, red twice; `term-sealed` term-sealed-signals against sharesies main |
| ES2 | It holds no program name in a sealed pair answer | wireweave `pair-sealed`; `term-sealed` term-sealed-answer against sharesies main |
| ES3 | A released library (wireweave 6aa5ffa) connects to a sealing session both ways; guests that seal work with sharesies as released | `seal-page` seal-old; `term-pair`, `term-view`, `term-contain`, `term-guard`, `term-admin-end`, `store-live`, `forward-share` |
| ES4 | A stranger's sealed, broken and plain signals create no peer | wireweave `data-seal` seal-stranger; the host's bound (40 not-yet-met senders at once, 10 a second) is witnessed in sharesies (`sig-strangers`) |
| ES5 | After a peer showed sealing, a plain signal under its key is refused and nothing plain goes to it | `data-seal` and `seal-page` seal-downgrade, red twice |
| ES6 | A box made for another key opens nowhere | `data-seal` seal-stranger |
| ES7 | The share dialog says the program's name is public, and the record holds it | `term-pair` term-pair-public, red twice |

## A mistake on the way
From 03:44Z to 04:22Z on 2026-12-05 the live page's **Share a terminal** failed for anyone whose signer can encrypt (a local key, or an extension with NIP-44): the page was pushed calling `pairOpensFor` before the pinned library had it. A hosted run that saw the pairing dialog not appear at 04:17Z falls in that window. After the pin, `term-view` passed against the deployed page. `lint` now fails when the page takes a name the pinned library does not export (`pin-exports.mjs`).

