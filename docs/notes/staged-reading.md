# Staged reading of history (2026-12-05)

Joining asked every one of six relays for the same history, and each sent it whole: most downloaded events were copies. The rule given with the approval: no event may be lost.

## What was found

Plain Nostr (NIP-01) has no way to ask a relay only for what is missing. `since` and the newest event seen would drop anything older that only that relay holds, and `ids` needs the missing ids to be known. The one lossless way is NIP-77 (negentropy), where both sides compare what they hold. Of the default relays, probed anonymously on 2026-12-05: relay.nostr.net, purplerelay.com and x.kojira.io compare; relay.primal.net has it switched off, relay.snort.social does not have it, nostr.sathoarder.com speaks an older form.

So it is not "two or three first, then the rest": a relay that cannot compare is still read in full, always.

## What is done (wireweave `src/relay-compare.js`)

- At least two relays are read in full, every relay that cannot compare among them.
- A relay that can compare is sent the request with `limit: 0` (nothing stored, but everything that arrives from then on, whatever its date), then compared once the full relays have answered or after 2.5 s, and asked by id for what they lack.
- It counts as having answered only when that is done.
- A refusal, a notice that it does not know the message, or 5 s of silence: it is asked for the whole request as before.
- Staged: channel history and older pages, unread history (the largest part of joining), threads, profiles, and only requests reaching back more than an hour. Reactions are not: their request carries a long list of message ids and is renewed with every new message, so comparing it sent the list twice and raised upload in an active channel from 83 to 125 KB/min for no download saved. Authority, deletions, bans, direct messages, private channels, voice and anything just happening are read from every relay as before, so no note about those was needed.
- After a reconnection only what is new is sent again.
- Whether a relay compares is learnt by an empty probe when it opens and remembered in the relay health record.

Cost: one probe per connection and a few comparison messages per staged request. A relay that lies in a comparison can hold back events, which it could already do by not sending them.

Checks: `scripts/ship/compare-vectors.mjs` (with `--red`); numbers: `measure.mjs` (`MEASURE_NO_COMPARE=1` for the same run without).
