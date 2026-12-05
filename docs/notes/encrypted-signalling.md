# Encrypted signalling for shares: a design note

Status: proposed 2026-12-05, nothing built. It changes what wireweave publishes, so it waits for the dispatcher. Host side: sharesies `docs/notes/encrypted-signalling-host.md` (a36d29e).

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

### Migration and downgrade (decision 2: the window)
- Seal to a peer whose presence says `seals` or that has sent a box; otherwise send plain, as today. Plain signals are accepted from peers that have shown neither.
- Once a peer has shown either, nothing plain is sent to it or taken from it for the life of that session. Presence is signed: a relay can withhold it, which delays the connection, and never produces a plain signal to a peer already seen sealing.
- Proposed window: plain accepted until 2027-03-31, then refused by a release that says so. Who loses then: a sharesies without sealing (2.0.14 and earlier) and a Zellous page cached from before the build cannot connect to a new peer.

### N. Program name and containment (decision 3)
- Pair answer, one reader: the host seals `label` and `sandbox` to the user in the code. It cannot learn from a code that the page can open them (released hosts refuse a changed code), so, as sharesies proposes, the page publishes a record signed by the user under the pair id saying it opens sealed answers. Withheld, the answer is as today. The pairing MAC and the six words stay over the clear values, computed after opening, so they do not change.
- Delegation: `label` empty, and `sealed: {<pubkey>: box}` carrying it for the sharer and up to 8 listed admins, boxed from the sharer to each (the sharer's own signer: `nip44.encrypt`, one prompt per reader on a remote signer, once per share).
- Who loses something: every other member sees "a terminal" on the channel's card before joining, and the name only after joining (the host adds `label` to the `WATCHERS` frame: sharesies' side). An older Zellous page shows "a program". Because that is a loss, the confirm dialog gets one switch, off: "Show the program's name on the channel card (anyone reading the relays sees it too)".
- Recommended alternative if the switch is unwanted: keep the delegation as it is and seal only the pair answer. The name then stays public.

### Left in clear (state it in the privacy text)
Two keys exchange signals, when, how many, their size; the relay sees each connection's address; the delegation's server, channel, owner, admins and offered scopes (so an offer of typing is visible, though not whether the program is contained); grants name who may watch or type; the room name can be computed from the host key. Hiding grants is a change to the permission records, not part of this.

### V. Voice (decision 4: not in this step)
Voice signals carry the same addresses, in clear. They are signed by the person's own key: sealing them means one signer call per signal each way, a prompt or a round trip with NIP-07 or NIP-46, and the Discord bridge (pinned to an older wireweave) has to learn it too. Recommend a separate note after shares are done, measured with a remote signer. File stores and the web forward use `DataSession` between session keys and get S with the same code once named.

## Cost
- Measured on this host in headless Chromium: key agreement 4.5 ms (once per new peer and side), seal plus open of 1200 bytes 0.6 ms. About 8 ms a side per connection against 450 to 600 ms to join.
- Content grows 1.7 times: the 15 signals of the three joins go from 5456 to 9420 bytes, about 1.3 KB per join per relay.
- Time to connect after the build: to be measured against the numbers above.

## Threat model
- A relay or anyone reading it: loses addresses, connection passwords, fingerprints and (with N) program name and containment. Keeps the metadata listed above.
- A relay that withholds or reorders: can delay or deny a connection, as today; cannot force plain once sealing was seen. In the first moments of a session with a peer it has never seen, withholding presence only withholds the connection.
- A stranger writing to the room: costs at most nothing to a guest (only the host's key is opened) and 5 ms per admitted-looking new sender to a host, bounded by its admission rule.
- A stolen session key opens that session's signals: it already is that end.
- Not covered: the peer itself learns addresses (that is the direct connection; a relay-only mode is a different step).

## Red checks
| Id | Check |
| --- | --- |
| ES1 | A recording relay holds no address of either end in any record of a share with a guest |
| ES2 | With the switch off it holds no program name and no containment report |
| ES3 | A guest on wireweave 61fda06 connects and types to a sealing host; a sealing guest does the same with sharesies 2.0.14 |
| ES4 | A stranger's sealed, broken and plain signals create no peer; 1000 of them do not delay an admitted guest beyond a stated bound |
| ES5 | After a peer showed sealing, a plain signal under its key is ignored and nothing plain goes to it, also with its presence withheld |
| ES6 | A box made for another key opens nowhere and creates nothing |
| ES7 | Sharer and listed admin see the program name on the card; another member sees it after joining; an older page shows "a program" |

## Order of work
wireweave `seal` option and vectors (ES4 to ES6); the two Zellous guests; sharesies host; pair answer; delegation and switch; ES1 to ES3 against the released host; privacy text.
