# Dogfood pass (UX comforts C5)

Driver: `node scripts/ship/dogfood.mjs` (desktop) and `VP=phone node scripts/ship/dogfood.mjs` (390x780 touch). Local relay, local upload server, throwaway server and a silent friend peer; it refuses the deployed page because it drops its relay and plays room sounds. Each step is timed and screenshotted.

## Pass 1, 2026-12-02: friction found and fixed, ranked (ledger 379)

1. Phone: your own messages could not be edited or deleted (no Edit, Pin or Delete in the long press menu).
2. Below 1100 px there was no way to search.
3. A picture uploaded to a server that returns an address without a file extension showed as a bare link.
4. Enter did not pick a name from the mention list; there were no arrow keys and Escape did not close it.
5. Leaving a voice room left a room with dead controls and no way back in.
6. Phone: message action bars stayed stuck over names and swallowed the tap that should open a profile.
7. Light theme: names in replies and join lines, mention chips, reaction counts, timestamps and header icons were unreadable.
8. Joining voice muted you with no hint; the soundboard then announced "You played" and failed.
9. Members were offered Start radio, which only the owner and admins may use.
10. The invite dialog showed a raw server id and focused Cancel.
11. Phone: toasts covered the controls, the server strip read as disabled, the settings close button sat on the page picker.

## Remaining, all minor

- The relay-down banner waits a few seconds before it shows; a message sent meanwhile already says it will retry.
- The settings overlay stays dark in the light theme.
- Below 640 px search results sit at the bottom of an otherwise empty list.
- Reply in Thread is offered only to the server owner; member threads need a schema decision.

## Not covered by this driver

Owner flows (creating a server and channels, radio with a stream address) are exercised by the ship witnesses, not by this journey. The Discord half of the journey belongs to the bridge. Real devices, real ears and a real phone back gesture need a person.
