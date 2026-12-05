# Events and polls as server features (design note)

Status: **proposed on 2026-12-04, waiting for approval.** Enforcing rules that are already approved on the events and polls that exist today needed none and is built (E1 to E6, P1; `scripts/ship/events-vectors.mjs`, `events-page.mjs`); the rest, and everything under "Decisions", waits.

## Why this first

The ranking, by how far each moves a server beyond chat and how much control it gives admins and users, against what it costs and what it depends on:

| Rank | Candidate | Beyond chat | Admin and user control | Cost and dependence |
| --- | --- | --- | --- | --- |
| 1 | **Events and polls under the server's rules, with reminders** | scheduling and deciding, the two things groups leave chat for | high: both exist today and ignore roles, bans and moderators | medium; ours alone |
| 2 | Export of a server's settings, and templates made from it | none | high for owners: a backup, a second server set up the same way, recovery after relays lose records | low to medium; ours alone |
| 3 | Moderation appeals | little | high for members: today a ban ends the conversation | low; ours alone |
| 4 | Event feed and outgoing webhooks (a bot grant scope that reads) | highest: other tools react to the server | admins choose what leaves | high: reading and sending out is data leaving the server; needs the sharesies program |
| 5 | App commands for bots | high | admins choose which bot answers where | high; builds on 4; needs sharesies |
| 6 | Shared board or documents | high | little new | highest: merging edits over relays that drop and reorder, with silent loss as the failure |
| 7 | Scheduled messages | little | little | low value without a server: nothing sends while the app is closed, short of giving a bot the words in advance |

First place goes to events and polls because they are on screen today and the server's owner has no say over them.

## What is wrong today

- An event (kind 31923) is listed whoever made it: a banned or muted key, someone without `send` in the channel, or a stranger who only reads relays can put one on a channel's calendar.
- Only its author or the owner can cancel one. Admins and moderators cannot.
- RSVPs and cancellations are asked for from every relay with no filter, 500 at most: on public relays a server's own can be crowded out.
- A poll vote counts from any key, whether or not it can see the server, banned or not, a bot or not. Votes can arrive after the question is settled. Nothing closes a poll.

## What it becomes

- **Events** follow the channel: listed only if their author could post there at that time (the reading rule of messages, bans and time outs included); cancelled by the author or by someone who may remove messages there, with an audit entry when it is not the author. RSVPs count from people who may view the channel and are not refused; they are asked for by the events listed.
- **Polls**: a vote counts only from a key that could post in the poll's channel when it voted. The poll's author, or someone who may remove messages there, can **close** it: a close record names the votes counted, so every reader shows the same final result and later or backdated votes change nothing.
- **Reminders**: marking an event "interested" offers a reminder on this device before it starts (the existing reminders). Nothing reminds while the app is closed, and the panel says so.

## Records

- Votes keep their address (30078, d `wireweave:polls:<poll message id>`) and gain tags `s` and `e`.
- Close: 30078, d `zellous-poll-close:<server>:<poll message id>`, content `{channel, votes: [event ids], counts: [n]}`. Readers honour the earliest close by someone who may close; counts are recomputed from the named votes, never trusted.
- Events keep kinds 31923, 31925 and 5.

## Threat model

| Who | Can | Cannot |
| --- | --- | --- |
| Anyone reading relays | read every event, RSVP and vote, and who made it: **polls are not secret ballots** | put an event or a counted vote into a server whose rules refuse them |
| Someone who may join freely | make many keys and vote with each | beat join screening, verification levels or a role-only poll, where the server sets them |
| Banned, muted or timed out member | publish records | be listed or counted by an honest app |
| Poll author | close early, when the result suits them | change or invent votes: the close names signed votes, and anyone can count them |
| Moderator | cancel an event, close a poll, remove the poll message | do it unrecorded in an honest app |
| Modified client | show anything it likes | change what honest readers show |

Left over: backdating. A vote or RSVP dated before a ban is counted like a message dated before it; the close record fixes a result against later backdating.

## Red checks

| # | Abuse | What stops it | Red check |
| --- | --- | --- | --- |
| E1 | An event from someone who could not post there | reading rule | `ev-grant` |
| E2 | Cancellation by someone who may not | reading rule | `ev-cancel` |
| E3 | RSVP from someone refused | reading rule | `ev-rsvp` |
| E4 | One channel's event shown in another, or in another server | channel tag bound to server | `ev-replay` |
| E5 | RSVPs crowded out by other people's | asked for by the listed events | `ev-crowd` |
| E6 | An event made in a private channel published in the open (it was, until 2026-12-04) | events refused and none listed in private channels | `ev-private` |
| P1 | A vote from a banned or timed out key, a bot, or one that cannot view the channel | reading rule | `poll-refused` |
| P1a | A vote from someone who may read but not post there (decision 2) | reading rule | `poll-grant` |
| P2 | A vote after the close, or backdated past it | the close names the votes | `poll-closed` |
| P3 | A close by someone who may not, or naming votes that do not exist | reading rule; counts recomputed | `poll-close-forge` |
| P4 | Two different results shown to two readers | the earliest valid close, ties by id | `poll-same` |
| R1 | A reminder carrying a private channel's text | no events or polls in private channels yet | none until built there |

## Decisions (recommendation first)

1. **Creating an event needs `send` in the channel.** Alternative: a new permission `manage-events`, owner and admins by default.
2. **Voting needs `send` in the poll's channel**, so an announcement channel's polls are for those who can post there. Alternative: `view` is enough, which lets read-only members vote and makes stuffing easier.
3. **A poll may be limited to chosen roles** by its author. Alternative: no per-poll limit.
4. **Closing is manual**, by the author or a moderator. Alternative: also a closing time in the question, applied by whoever's app is open.
5. **No events or polls in private channels in this step.** Alternative: carry them inside the encrypted messages, a separate step.

## Built

All five decisions were approved as recommended on 2026-12-04. E1 to E6, P1, P1a and P2 to P4 are checked by `events-vectors.mjs` (with `--red`); what a person sees and clicks by `events-page.mjs` and `polls-page.mjs`.

- A close is a record of kind 30078, `d` `zellous-poll-close:<server>:<poll message id>`. It carries the signed votes it counts (voter, time, choice, signature), because a voter's later vote replaces the earlier one on a relay; readers check every signature and recount. A poll with more than 400 votes cannot be closed yet.
- A role limit is `d` `zellous-poll-limit:<server>:<poll message id>`: only the author's counts, the earliest one, and the app offers it only before anyone has voted. A limit published by other means after votes exist would narrow the count; only the author can do that, and the card then shows the limit.
- Reminders are offered when someone says they are interested, 15 minutes before the start, and stay on that device.
