# Default relays

The list is wireweave's `DEFAULT_RELAYS` (`src/relay-pool.js`). Change it there, keep the old list in `LEGACY_DEFAULT_LISTS` so a stored copy of it moves to the new one, and update `scripts/ship/relay-down.mjs`.

## 2026-12-04: relay.nostrcheck.me replaced by x.kojira.io

Why: it allows one budget of about 20 messages at once and 2 a second per address, shared by every page and shared-terminal host on that address, and refused a sharer's host (sharesies' measurement). Measured again here: it answered `rate-limited: too many messages` 0.2 s after a page and a host connected, answered 17 of 28 questions (median 1558 ms, slowest 3454 ms) and closed 3.

Method: `scripts/ship/relay-budget.mjs`, from this host, a page (18 subscriptions) and a host (2) on each relay for one minute, an event every 2 s from each, a burst of 8 each, one event of each kind we publish, throwaway keys. A candidate list from nostr.watch could not be read (HTTP 502), so candidates came from the fallback list and well known public relays, screened by their NIP-11 documents.

Screened out:

| Relay | Why |
| --- | --- |
| offchain.pub, nostr.bitcoiner.social | refuse keys outside their web of trust |
| nostr.oxtr.dev | its disk was full |
| relay.mostr.pub | drops the socket |
| relay.nostrplebs.com, nostr.einundzwanzig.space | need a NIP-05 to publish |
| relay.momostr.pink | needs 22 bits of proof of work |
| relay.nos.social, relay.fountain.fm | refuse our kinds or filters |
| yabu.me | blocks writes from this country |
| relay.noswhere.com | did not pass ephemeral events from one side to the other |
| relay.btcforplebs.com | left 3 of 20 questions unanswered |

The three finalists, second measured minute (every event accepted, no notice, 74 events passed between the two sides, all 20 questions answered):

| Relay | Connect | Answer, median / slowest | Accepted | OK, median | Subscriptions allowed |
| --- | --- | --- | --- | --- | --- |
| x.kojira.io | 770 to 850 ms | 261 / 266 ms | 85 of 85 | 259 ms | 100 |
| nostr.data.haus | 340 ms | 114 / 695 ms | 85 of 85 | 107 ms | 20 |
| relay.siamstr.com | 810 ms | 184 / 184 ms | 85 of 85 | 250 ms | 20 |
| relay.nostr.net (already listed, for comparison) | 400 ms | 30 / 111 ms | 85 of 85 | 43 ms | 100 |

x.kojira.io is the slower one but allows 100 subscriptions. The client holds about 30, and two listed relays already stop at 21 and 22; nostr.data.haus refused the extra subscriptions of the first run (24 of them) and then took 2.7 s to answer. Its first minute here was also clean (85 of 85). Records of every kind we publish read back except a gift wrap asked by id, which relay.nostr.net withholds the same way.

Direct messages: x.kojira.io serves gift wraps (kind 1059) to their recipient only after NIP-42 authentication, which it completes. The pool did not recognise strfry's form of that refusal (`ERROR: auth-required: ...`) and never asked again; fixed the same day (`scripts/ship/relay-auth.mjs`; read back from x.kojira.io itself afterwards). relay.nostr.net also asks for it and cannot complete it (`relay needs serviceUrl to be configured before AUTH can work`, measured the same day), so it serves no gift wraps; primal, snort, sathoarder and purplerelay serve them without.

Not measured: a daily publish cap, behaviour from other addresses, and how it holds up over days. It is run by one person.
