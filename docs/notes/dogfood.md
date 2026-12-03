# Dogfood pass (UX comforts C5)

Driver: `node scripts/ship/dogfood.mjs` (desktop) and `VP=phone node scripts/ship/dogfood.mjs` (390x780 touch). `node scripts/ship/dogfood-owner.mjs` walks an owner (create a server, invite, channels, server settings, own voice room, radio). Local relay, local upload server, throwaway servers and a silent friend peer; it refuses the deployed page because it drops its relay and plays room sounds. Each step is timed and screenshotted.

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

## Pass 2, 2026-12-02: the owner's journey (ledger 380)

1. Invite People posted an invite card into the current channel without asking and gave no link; it now copies the link and offers the card.
2. Phone: the invite confirmation was hidden behind the open drawer; the drawer closes.
3. Start radio with no station failed with a message that did not say where to set one; it opens the radio settings.

## Pass 3, 2026-12-02: messages away from the open channel, settings, phone layout (ledger 381)

1. A new direct message from the conversation you last had open gave no badge, and a read receipt could be sent for it while you were elsewhere.
2. The inbox only listed mentions from the open channel, so a mention elsewhere said "No mentions yet", and its rows could not be clicked.
3. Light theme: text inside the settings overlay was dark on dark (a regression from the pass 1 light theme fix).
4. Phone: voice setting switches were squeezed off the edge; a long channel name pushed the inbox button off the header.
5. Phone: the search box stayed open over the app after jumping to a result.
6. Leave Server did not ask in plain words and left an empty screen; it asks and lands on another server.
7. The locked composer text was close to invisible.

## Pass 4, 2026-12-02: full pass on the pass 3 tree plus a keyboard sweep (ledger 382)

The pass 3 window ran every journey with no failed step (member 50/50 desktop and phone, owner 10/10 both). The added keyboard sweep found two stops with no focus ring, the composer and the search box; both have one now. Nothing above minor is left in what the driver covers and the screenshots reviewed.

## After pass 4: member threads, voice settings (ledgers 383 to 392)

1. A thread did not load its own messages or show in the sidebar, and a reply meant for it was posted into the parent channel, for the owner too. Fixed with member threads.
2. A long name in a voice room pushed the volume button off the sidebar; this was the cause of the intermittent redraw witness failure.
3. No control opened the voice settings. The dialog and everything behind it had been unreachable; earlier witnesses opened it by writing state. Witnesses for a dialog must open it by clicking.
4. Phone: large empty space above every setting in the advanced voice dialog.

## Minor friction cleared (ledger 404)

Search results start under the header, toasts show at the top of the window on desktop as on phones (they no longer sit over the composer and voice controls), the theme swatches are named, the profile note field says "Add a note", a refused clip's error leaves with the voice room, and Discover no longer lists threads among a server's channels.

The keyboard sweep runs on both viewports over the chat, direct messages, events, leaderboard, Discover, settings and the voice room (ledger 405); the event form fields were the one stop without a focus ring.

## Remaining, all minor

Rerun of 2026-12-03 in every theme: dogfood and dogfood-owner, desktop and phone, with `THEME=Dark|Ash|Onyx|Light` picked by clicks right after joining. 0 failed steps. It found four faults the steps did not assert (ledger 415), now fixed; the driver audits text contrast after every step and prints `LOW_CONTRAST`.

- The phone profile card fills the screen and has no close button; tapping the narrow edge or going back closes it.
- The "Message deleted" Undo toast stays up after you move to another conversation.
- A second person joining a phone voice room shifts the layout once (measured 0.046).
- On a phone the "viewing older messages" bar, the radio stream address placeholder and the server settings channel name field cut their text.

## Not covered by this driver

Radio with a real stream address needs the bridge; deleting a server and moderation are exercised by the ship witnesses, not by these journeys. The Discord half of the journey belongs to the bridge. Real devices, real ears and a real phone back gesture need a person.
