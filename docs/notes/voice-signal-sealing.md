# Voice signals: what they show, and sealing them

Status: approved as written 2026-12-05 and built (`wireweave` `src/voice-seal.js`, `src/voice.js`). The Discord bridge reads it once it moves to this library.

## What relays hold today
| Record (kind 30078) | Signed by | In clear |
| --- | --- | --- |
| signal, `d` = `zellous-rtc:<room>:<from>:<to>:<type>:<sdp, milliseconds or stream id>`, tags `d`, `p`, `r`; types offer, answer, ice, relay, bye | the person | the connection offer and answer (password, fingerprint) and every candidate address, local ones included |
| presence, `d` = `zellous-voice:<room>` | the person | name, channel, mute, and `reflexive`: the person's public address |

Signals carry no expiration, and each batch of candidates has its own address, so relays keep them. Read on 2026-12-05, the bridged server's owner key (the bridge's key) holds **2,755** of them on 8 relays (primal 2,636, sathoarder 605, nostr.net 319, purplerelay 30, damus 17), dated 2026-11-25 to 2026-12-03, in 5 rooms: 2,528 candidate batches, 90 relay maps, 55 offers, 49 byes, 33 answers. They name that host's addresses to anyone who asks.

## A key for one stay in a room
- On joining, a client makes a key pair that lives until it leaves, and puts the public half in its presence: `"vk":"<hex>"`. Presence is already signed by the person, so the key is vouched for without asking a signer anything more.
- A signal to a peer whose presence has `vk` is sealed with NIP-44 v2 between the two stay keys: content `{"v":1,"enc":"nip44-stay","box":…}` of the JSON `{type,data,since}`. It stays signed by the person, with the same kind and the tags `d`, `p`, `r`. The `d` tail stops naming the type: 16 hex digits of SHA-256 over the conversation key and the old tail.
- No NIP-07 prompt and no NIP-46 round trip beyond today's: nothing is encrypted with the person's key. Login, signers and stored keys are not touched.
- **Downgrade guard, no cutoff:** plain stays accepted from a peer that never showed `vk`. Once one did, nothing plain is sent to it or taken from it until it leaves. A relay that withholds presence delays the call; it cannot make a client send plain to a peer already seen sealing.
- `reflexive` leaves presence in clear for everyone; it moves into the sealed signals, where the one peer that uses it reads it.
- Signals get a NIP-40 `expiration` of one day, so relays that honour it stop keeping them.

## Format, as built
- Presence content: `vk`, 64 hex, new at every join. `reflexive` is no longer written by anyone with this version (still read from older ones).
- Sealed signal: kind 30078, signed by the person, tags `d`, `p`, `r`, `expiration` (86,400 s); content `{"v":1,"enc":"nip44-stay","box":…}`, the box being NIP-44 v2 between the two stay keys of `{type,data,since}`, with `reflexive` in offers and answers when there is one.
- `d` = `zellous-rtc:<room>:<from>:<to>:<16 hex>`: SHA-256 over hex(conversation key) + `:` + the old tail (`offer:sdp`, `ice:<ms>`, …).
- A box that arrives before the presence carrying its key is held 15 s (32 a sender, 16 senders). A rejoin without `vk` is a new stay and is spoken to plain.
- Plain signals to older clients now carry the one-day `expiration` too.

## The Discord bridge: what it needs
- Move its `wireweave` pin to the commit with `src/voice-seal.js`. Nothing to configure; no flag day: until then calls with it are signalled in plain both ways, checked with the library as it was.
- Its publish gate, meter and stamp floor match the prefix `zellous-rtc:`, which stays. The third `d`-tail form is new, so anything of its own that reads the signal type from `d` or from content sees neither.
- Signals grow (measured below) and gain a tag.

## Deleting the old records (approved; queued for the bridge)
Kind **30078**, signed by `988af764450d7128e20e8d31004efb717fd10abfd79e57224465863d81468711`, `d` matching

    ^zellous-rtc:zellous[0-9a-f]{16}:[0-9a-f]{64}:[0-9a-f]{64}:(offer:sdp|answer:sdp|bye:sdp|ice:[0-9]{13}|relay:[^:]+)$

and `created_at` older than 7 days. Kind 5 with `["k","30078"]` and per record `["a","30078:<signer>:<d>"]` and `["e",<id>]`, 100 records a batch, paced, read back per relay. Run again against the relays on 2026-12-05 (read only): 2,755 records, 2,752 addresses, **all** matching, all with the signer as `<from>`, none with an expiration, 5 rooms, 2026-11-25 to 12-03; primal 2,636, sathoarder 605, nostr.net 319, purplerelay 30, damus 17. NIP-09 deletion is a request; a relay may keep them. The pattern does not match sealed records, which expire on their own. The bot identities per occupied channel sign the bridge's newer ones: those written before it moves have no expiration, and the same pattern with their keys finds them.

## Who learns what afterwards
A relay: who signals whom, when, how often and how large; the room. The other peer: the addresses, as before, unless the person uses relay-only calls. Presence still says who is in which room.

## Cost, measured on this host (two clients by clicks, local relays, 3 runs each way)
- Until both hear each other: 8.2, 8.5, 8.3 s sealed; 8.2, 8.2, 8.3 s with sealing removed (the figure includes the two clicks and their pauses).
- Signal content: 785 to 786 bytes a signal plain, 1,137 to 1,248 sealed. Presence gains `vk` (72 bytes) and loses `reflexive`.
- A relay restart in a room of three: the listeners hear the restarted relay after 1.7 to 3.1 s sealed (18 readings, mean 2.2) and 1.4 to 2.4 s with the library before (12 readings, mean 2.1), host load 9 to 20. `hub-handover` (limit 2.5 s) failed in 3 of 4 runs of the new library and 0 of 2 of the old, and `latejoin` (3 s) 2 of 3 against 0 of 2 (old once 4.6 s after the join, within its other bound). In the traced handover run no sealed signal of the new stay waited for its key (only the dead stay's goodbye did), and the trace of the failed late join shows none at all: the joiner waits on the dead hub until the others give it up. To be read again on a quiet host.

## Threat model and abuse cases
| Case | Answer |
| --- | --- |
| Relay or reader of relays | loses addresses, passwords, fingerprints and the public address in presence |
| Relay withholds or reorders | delays or denies a call, as before |
| Old presence replayed with an old stay key | rejected by presence order; a box for a dead key opens nowhere |
| A stranger writing to the room | a box is opened only for someone whose presence is in the room; at most 16 unknown senders are held |
| A stolen device during a call | holds the stay key; it already is that end |

## Checks
`voice-seal` (red `--red`), by clicks on local relays: V1 `seal-clear`, V2 `seal-old` (library c41aae4, both ways round), V3 `seal-downgrade`, V4 `seal-signer`, V5 `seal-three`. Unit: `wireweave` `test/voice-seal.test.js`.
