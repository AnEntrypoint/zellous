# Voice signals: what they show, and sealing them

Status: proposed 2026-12-05 for approval; nothing built. It changes what other clients and the Discord bridge read.

## What relays hold today
| Record (kind 30078) | Signed by | In clear |
| --- | --- | --- |
| signal, `d` = `zellous-rtc:<room>:<from>:<to>:<type>:<sdp, milliseconds or stream id>`, tags `d`, `p`, `r`; types offer, answer, ice, relay, bye | the person | the connection offer and answer (password, fingerprint) and every candidate address, local ones included |
| presence, `d` = `zellous-voice:<room>` | the person | name, channel, mute, and `reflexive`: the person's public address |

Signals carry no expiration, and each batch of candidates has its own address, so relays keep them. Read on 2026-12-05, the bridged server's owner key (the bridge's key) holds **2,755** of them on 8 relays (primal 2,636, sathoarder 605, nostr.net 319, purplerelay 30, damus 17), dated 2026-11-25 to 2026-12-03, in 5 rooms: 2,528 candidate batches, 90 relay maps, 55 offers, 49 byes, 33 answers. They name that host's addresses to anyone who asks.

## Proposal: a key for one stay in a room
- On joining, a client makes a key pair that lives until it leaves, and puts the public half in its presence: `"vk":"<hex>"`. Presence is already signed by the person, so the key is vouched for without asking a signer anything more.
- A signal to a peer whose presence has `vk` is sealed with NIP-44 v2 between the two stay keys: content `{"v":1,"enc":"nip44-stay","box":…}` of the JSON `{type,data,since}`. It stays signed by the person, with the same kind and the tags `d`, `p`, `r`. The `d` tail stops naming the type: 16 hex digits of SHA-256 over the conversation key and the old tail.
- No NIP-07 prompt and no NIP-46 round trip beyond today's: nothing is encrypted with the person's key. Login, signers and stored keys are not touched.
- **Downgrade guard, no cutoff:** plain stays accepted from a peer that never showed `vk`. Once one did, nothing plain is sent to it or taken from it until it leaves. A relay that withholds presence delays the call; it cannot make a client send plain to a peer already seen sealing.
- `reflexive` leaves presence in clear for everyone; it moves into the sealed signals, where the one peer that uses it reads it.
- Signals get a NIP-40 `expiration` of one day, so relays that honour it stop keeping them.

## The Discord bridge
It joins voice with its own keys through wireweave. Until it moves to a version with this, calls with it are signalled in clear in both directions, as today. It needs: the new pin, nothing configured. Its publish gate and meter match the `zellous-rtc:` prefix, which stays.

**For the bridge now, whatever is decided here:** the 2,755 old records can be asked to be deleted by their signer (the bridge's key): kind 5 with `["k","30078"]` and, per record, `["a","30078:<signer>:<d>"]` and `["e",<id>]`, for `d` starting `zellous-rtc:` and `created_at` older than 7 days, in batches of 100. NIP-09 deletion is a request; a relay may keep them. Newer voice signals are signed by the bot identity per occupied channel, so the same job should run for those keys.

## Who learns what afterwards
A relay: who signals whom, when, how often and how large; the room. The other peer: the addresses, as today, unless the person uses relay-only calls. Presence still says who is in which room.

## Cost
About a millisecond a signal and one key agreement a peer; content grows about 1.7 times; presence grows by 72 bytes. To be measured with the voice room witnesses: join time and signal bytes before and after.

## Threat model and abuse cases
| Case | Answer |
| --- | --- |
| Relay or reader of relays | loses addresses, passwords, fingerprints and the public address in presence |
| Relay withholds or reorders | delays or denies a call, as today |
| Old presence replayed with an old stay key | signals carry `since` and are judged against the newer join, as today; a box for a dead key opens nowhere |
| A stranger in the room floods boxes | opened only for peers the client would connect to |
| A stolen device during a call | holds the stay key; it already is that end |

## Red checks
V1 two clients in a room: a recording relay holds no candidate, password, fingerprint, type or public address. V2 a client of the released library joins a sealing one and they hear each other, both ways round. V3 after `vk` was seen, a plain signal under that key is ignored and none is sent. V4 with an extension signer the number of signing requests per join does not grow. V5 relay hub rooms of three with one old member work.

## Decisions asked
1. Build with a stay key in presence (no signer prompts). 2. No cutoff date; downgrade guard per peer. 3. Move `reflexive` out of clear presence (an older client then picks relayed paths a little less well with a new one). 4. One day expiration on signals.
