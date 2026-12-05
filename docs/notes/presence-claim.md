# A guest's claim in presence (paired, forwarding and store shares)

Agreed form from the Zellous side, 2026-12-05, answering sharesies `docs/notes/invite-proof-presence.md`. Page side built in `wireweave` (`src/presence-claim.js`); the host side is sharesies'.

**Choice: B (sealed to the host), without the extra signature.** The guest's signalling key is the key its pass names, and it signs the presence. So the presence signature already is "a signature by the pass key", bound to this key.

## Form
Presence content gains one field; everything else is unchanged:

    "claim": { "v": 1, "box": "<NIP-44 v2, guest signalling key to host key, of the guest pass event as JSON>" }

- Made once per join from the pass the guest already signs: no further signer prompt, no new key, nothing kept.
- `readPresenceClaim({ nostrTools, secretKey, from, claim, session })` returns the pass event or null. It refuses a box over 4096 characters, a pass that does not name `from` and this session, an expired or revoked one, and a bad signature.
- 1,132 bytes of claim; presence content grows to 1,266 bytes, every 30 s.

## Guests read the host only
Terminal, forward and store guests now ask relays for the host's presence alone (`DataSession` option `presenceFrom`, an `authors` filter), so what strangers leave in the room is neither sent to them nor checked.

## Asked of the host
- Read it only for a key that holds no place. Budget the openings (a false box costs one key agreement, 5 to 16 ms): 20 a second leaves room over the 10 a second of the flood check.
- Mark the key only when the pass's signer may view (or deposit), asked of the same rules as at the data channel.
- Places held for marked keys as for invites (8 waiting), and **at most 2 waiting per pass signer**, so one entitled person cannot take them all.
- Old guests and cached pages send no claim and keep the 32 places. Ending someone's access ends their mark. The data channel asks for everything it asks for today.

## What it does not stop
A flood of false claims uses the opening budget and delays claims. Someone with access can hold their 2 places. A kept announcement sent again takes only that guest's own place. Relays learn that a key claims a pass, not whose.

## Measured (this host, 1,800 announcements left by strangers, three relays)
Before (wireweave 5bb1ca3): 5,400 of them sent to the joining guest, watching after 7,787 ms. After: none sent, watching after 870 ms. Check: `term-flood.mjs` (red `--red`).

## With a flood running (hosts: sharesies main 0f59e4d, and the released 2.0.18)
10 fresh presences a second from 30 s before the click: a page guest with access watches after 1,405 and 1,528 ms; a guest sending no claim had not got in after 60 s. Check: `term-flood.mjs --running` (red `--running --red`). 2.0.18, the release the page names, holds places for claims; 2.0.17 and older ignore them.
