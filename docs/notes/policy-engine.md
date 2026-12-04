# Policy engine (P0 design note)

Status: **approved for building (P1) in the review of 2026-12-03, with the bridge role and policy relay amendments below. Threads inherit their parent's overrides and mutes since 2026-12-03 (parent layers first, then the thread's own; a thread is filed under whatever parent its author's newest thread event names, so an author can refile their own thread elsewhere; witness `scripts/ship/thread-perms.mjs`, vectors `pol-thread`). Bridge-role holders' limits, rosters, speaking edges and bridged channel list are accepted since 2026-12-03 (witness `scripts/ship/bridge-role.mjs`, vectors `pol-bridgelist`). Built so far: the pure engine (wireweave `src/policy/`: bits, `resolve`, `decide`, `filters`) with `pol-order`, `escalate`, `owner`, `demoted`, `future`, `limits`, `forge` and `bridge` (the role's bits) in `scripts/ship/policy-vectors.mjs`. Consulted since 2026-12-03 for roles, moderation and chat sending: wireweave `Roles` and `Bans` read one `PolicyStore` per server (author-filtered subscription `policy-<server>`, replacing the two older ones), so a demotion lapses that person's actions at once (witness `scripts/ship/demoted.mjs`, red on the previous wireweave). Since 2026-12-03 voice asks too, with channel overrides: join, speaking (sender muted, receivers silence), camera, screen share, soundboard playing and page share, re-checked on every policy event (witness `scripts/ship/voice-perms.mjs`, fails with `Bans.can` forced open). Since the second slice the same day reactions, uploads, received chat, unread counts, forum posts and replies, and soundboard playing ask too: an override denial is dated by its override event (`deniedSince`), so what was written before it stays; what is already on screen and newer is removed on the policy event and comes back, after a lift, when the channel is reopened (witness `scripts/ship/chat-perms.mjs`). A sender can backdate an event to before the override; re-saving an override moves its date and shows again what was sent in between. Threads do not inherit their parent channel's overrides. Invites (wireweave `src/invites.js`, same day): kind 30078 `zellous-invite:<server>:<maker>.<code>` with `{expires, maxUses}`, revocation `zellous-invite-revoke:...` by the maker or a `manage-server` holder, uses `zellous-invite-use:...` signed by each joiner (first N distinct keys win), all tagged `t` `zellous-invite:<server>` and without `s` so they stay out of the policy subscription; a link is `?room=<server>&invite=<maker>.<code>`, judged on the join screen and again on pressing join, refused when revoked, expired, used up, unknown, unverifiable, or when the maker lost `invite` (witness `scripts/ship/invites.mjs`, vectors `pol-invite`). Limits: this binds the conforming client only, and a link with the code removed, a pasted server id and an invite card in chat still join, until join screening requires an invite; anyone holding the code can burn its uses; per-invite roles are not built. There is no UI that creates an override; Demotion asks first (2026-12-03): when something the person did would stop holding, the owner's or admin's screen lists bans, unbans, timeouts, channel mutes, server mutes and nicknames, and offers to keep them (signed again by the demoter, before the role change, so there is no gap; a kept mute carries `since` so it holds from when it began), let them lapse, or cancel (wireweave `src/policy/lapse.js`, `Bans.keep`; witness `scripts/ship/keep-actions.mjs`). Kicks are momentary and are not re-signed; custom roles, member and override events the person made are not covered. The other red checks do not exist.** Spec: `zellous-platform.md` architecture 1 and stage P1. Companions: [capabilities and grants](capabilities-and-grants.md), [terminal sharing](terminal-sharing.md), [web forwarding](web-forwarding.md).

## What is wrong today (wireweave 5029ba9)

- Roles are four fixed arrays in one kind 30078 event (`roles.js`). An admin-signed update is accepted only if this client already holds an admin list, so the result depends on arrival order.
- Moderation events are judged when they arrive (`bans.js` `_apply`), and only held ones are replayed when roles change. A long-running client keeps a demoted moderator's bans; a fresh client rejects them.
- The ban subscription asks for any author tagged `#s=<server>`. Anyone can publish such events, so a flood can push real bans past a relay's result limit.
- Timeouts are checked in chat only, not in voice or shares.

## Shape

One pure module, wireweave `src/policy/`, importable by the browser, the sharesies host (Node) and the bridge. No I/O, no clock of its own.

```
resolve({ events, server, now, verify })            -> policy state
decide({ state | events, server, channel, subject, cap, scope, session, target, now })
                                                    -> { allow, reason, until, needsPrompt }
filters({ state, server, session })                 -> relay filters that decide() needs
health({ relays, reads, now })                      -> 'full' | 'reduced' | 'closed'
```

Every surface asks `decide`: chat send and render, reactions, uploads, invites, voice join, speak and video, screen share, page share, soundboard, capabilities. `reason` is a fixed code shown to the user.

## Data

All events are kind 30078 with a `zellous-<ns>:` d tag and an `s` tag naming the server (relays filter single letter tags only).

| Object | d tag | Content |
| --- | --- | --- |
| Role | `zellous-role:<server>:<roleId>` | name, colour, position 1 to 999, allow bits, deleted |
| Member roles | `zellous-member:<server>:<pubkey>` | role ids |
| Channel override | `zellous-override:<server>:<channel>:<role id or pubkey>` | allow bits, deny bits |
| Server rules | `zellous-rules:<server>` (owner only) | default role bits, verification level, policy relay list (3 to 8) |
| Moderation | existing ban, unban, timeout, mute, vmod, srvkick, modnick tags | unchanged |

Permission bits: view, send, react, upload, thread, mention-everyone, invite, voice-join, voice-speak, voice-video, screen-share, page-share, manage-channel-keys, cap-host:bot, cap-host:<capability>, cap-view:<capability>, manage-messages, manage-channels, manage-roles, manage-server, timeout, mute, kick, ban, view-audit, revoke-shares.

Built-in roles: owner (position 1000, every bit, cannot be edited, assigned or removed), bridge (see below), everyone (position 0). Without new role events the legacy arrays read as admin (800), moderator (600) and editor (400). While both exist the owner's client writes both so old clients and the bridge keep working.

## Bridge role: least privilege

Today the Discord bridge holds the server owner's secret key on its host and signs voice limits, guest rosters, speaking edges (kind 20043), discover events and the channel sync with it; the client takes limits only from that key. Replaced by a built-in role `bridge` for a key the bridge makes itself:

- Only the owner assigns it, with a member event for each of the bridge's two keys (its state-publishing key and its voice key), and removes it. It sits below every human role, is never combined with another role, and carries no bit that acts on a person, on roles, on grants or on `cap-host`. Channel override denials apply to it; override allows never add to it.
- Decided 2026-12-03: the role carries `publish-bridge-state`, `bridge-channels`, `voice-join`, `voice-speak`, `bridge-flag` (the automod flag), `bridge-delete` and, with join screening, `bridge-admit`, and nothing else. `bridge-channels` publishes the bridge's own mirrored list, separate from the owner's authoritative list.
- The owner assigns it in the app: server menu, "Bridge keys", paste the public key. The event is `zellous-member:<server>:<pubkey>` with an `s` tag and content `{"roles":["bridge"]}` (`{"roles":[]}` removes it).

| Bit | Lets the bridge key | Bound |
| --- | --- | --- |
| publish-bridge-state | publish voice limits, guest rosters and speaking edges; refresh name, description and icon text of a discover listing the owner already published | cannot list, unlist or promote a server |
| bridge-channels | publish `zellous-channels-bridge:<server>`, the mirrored channels | merged after the owner's list; cannot rename, remove or reuse the id of an owner channel; every entry shows as bridged |
| voice-join, voice-speak | let the voice key join and be heard | a channel override or a moderator action can take them away |
| bridge-delete | remove a message (a Discord moderator removed its copy) | only in channels of the bridge list |
| bridge-flag | put a message in the report queue (automod) | no other effect; delete or timeout stay with staff |
| bridge-admit | let its own per-author keys into a screened server | cannot take anyone out |

Mirrored messages, edits and their removals keep using the per-author derived keys. The server event (kind 34550), roles, rules and the owner channel list stay owner only; a guild rename reaches the server name when the owner applies it.

What the client accepts since 2026-12-03, from the owner or a current holder (an admin is not a holder, so rosters and edges signed by an admin key are no longer taken):

| Event | Format |
| --- | --- |
| `zellous-voice-bridge-limits:<roomId>` | kind 30078, unchanged content; newest accepted signer wins |
| `zellous-voice-guests:<roomId>` | kind 30078, unchanged content |
| speaking edge | kind 20043, unchanged; the signer must be the signer of the current roster |
| `zellous-channels-bridge:<server>` | kind 30078, content `{channels: [{id, name, type, categoryId?, parentChannelId?, position?, topic?, nsfw?}], categories: [{id, name, position?}]}`; `topic` is a string, kept as plain words (anything in angle brackets, control and direction marks are removed, at most 300 characters); `nsfw: true` shows the channel as age-restricted (an 18+ mark in the list and the header); any other value is ignored; `id` matches `[A-Za-z0-9_.:-]{1,80}` and does not start `th-`; `type` is text, voice, announcement, forum or threaded; at most 200 channels and 50 categories; other fields are dropped. Subscribed by author for holders, so it needs no `s` tag |

**What the owner can do to a mirrored channel in place** (2026-12-04). Overrides are keyed by channel id and bind a mirrored channel like any other: Roles and permissions, Channels, can deny sending, reacting, uploads and the rest there, for everyone or a role. The owner cannot rename it or take it out of the list from Zellous: name, topic, age mark and presence come from the bridge's list, `restricted` is dropped from its entries, and a denial of `view` does not hide the row. Today the owner renames it on Discord, hides it by making it not viewable to @everyone there (the bridge then stops listing it), or removes the Bridge role, which drops every mirrored channel at once.

The same list signed by the owner key is accepted the same way (witnessed in `bridge-role.mjs`), so a bridge still on the owner key can move its mirrored list first. An entry whose id (or, for voice, name) an owner channel already uses is dropped, so a mirrored channel moves to the bridge list only once the owner's list no longer carries it. The bridge publishes only channels that @everyone can view on Discord (dispatcher decision, 2026-12-03), so every listed bridged entry is public and any `restricted` field on it is dropped. Removing the role drops that key's channels, roster and limits at once. Deletions and listing refreshes are accepted since 2026-12-03: a kind 5 from a holder removes a message only when every channel it references is on the bridge list, and a newer listing event from a holder replaces name, description and icon of a listing the owner or an admin has listed (its status field is ignored; without the role the listing reads as written). Witness `scripts/ship/bridge-role.mjs` (`bridge-delete`, `bridge-delete-scope`, `discover-refresh`; `--red` drops the channel bound and the holder check). `bridge-flag` waits for the report queue.

Order of change: the client accepts these events from the owner **or** a bridge-role holder; the owner assigns the role; the bridge switches signer (zellous-discord's half) and moves its mirrored channels to the bridge list; the owner removes the key from the host. Rotating a bridge key is then one reassignment, and the old key loses acceptance at once. Honest limit: the owner key has already lived on that host. Removing it ends future exposure; if it is ever suspected leaked, the server has to move to a new owner (D5 export), because the owner is part of the server id.

## Bridge answers (dispatcher, 2026-12-03)

These bind both halves. None is built beyond what the status line says.

| Question | Decision |
| --- | --- |
| Shared code | The live pin carries wireweave `src/policy` and its vectors; the bridge imports `decide`, `filters` and `health` from `wireweave/policy` (or `policy` on the main export) and never reimplements them; capability grant resolution is `wireweave/capabilities` |
| Slowmode clock | The event's `created_at` (inside the 120 s future bound), never receipt time, so replay and backfill hide the same messages. Seconds per channel in `zellous-rules` |
| Automod | No special executor: any online client holding the `automod` bit may run it. The action event's d tag is keyed by message id and rule, so repeats collapse (readers count one action per d across authors). The bridge runs no automod for Zellous traffic and honours flags and deletes; Discord's AutoMod stays authoritative on Discord |
| Restricted channels | An owner-signed `restricted` marker on the channel list entry, as available as the list; wireweave `policy.isPublic(channels, id)` is false for a restricted entry, a thread under one and an unknown id. The bridge carries nothing marked or unknown. Zellous lists a restricted channel only for the owner, holders of `manage-channels` and anyone with an explicit `view` override on it (`policy.mayList`); the owner sets it in channel settings. It hides the listing in this client only: the name, topic and messages stay readable on the relays until private channels (D4) exist. Witness `scripts/ship/restricted.mjs` (`restricted-listing`) |
| Discord authors | A bridged per-author key is an ordinary everyone-role member: timeout, ban and slowmode apply, and rules apply to Discord-origin messages shown in Zellous |
| Bridge role switch | Policy pin live; then the bridge role event and the client accepting role-holder events beside the owner key; then the bridge switches signer and shows its new public key in `/health` for the owner to assign; then the owner key may leave the host (the owner's decision) |
| Limits event | Accept `moderation.policy {slowmode: {channel: seconds}, automod: bool, notCarried: [channel], pin}` |
| Staff deletions | A deletion (kind 5) is honoured from the author and from anyone `decide` allows `manage-messages` in that channel |

## Policy relays

The list in the server rules (3 to 8) must contain only relays with **no daily publish cap** that also accept these kinds and enough concurrent subscriptions. Default (decided 2026-12-03, from zellous-discord's relay probe; relay.nostrcheck.me replaced by x.kojira.io 2026-12-04, measurements in the [relay note](relays.md); not yet read from server rules): relay.primal.net, nostr.sathoarder.com, x.kojira.io and relay.nostr.net; not purplerelay.com (daily cap) and not snort (unreachable from this host). A short probe cannot rule out an unadvertised daily cap. What its records show (its `docs/RUNBOOK.md` section 7, 2026-12-03): purplerelay.com caps at 2000 events a day and is excluded; relay.nostrcheck.me advertises no daily cap and 50 subscriptions but allows only about 20 messages at once and 2 a second per address, so the bridge must take it out of its own list too and read `x.kojira.io` (100 subscriptions); relay.primal.net allows 21 and nostr.sathoarder.com 22 subscriptions while the live client already holds about 30 (its ledger 290). Policy filters take one subscription per server and the pool schedules it first (witness `scripts/ship/subs-cap.mjs`, a relay capped at 21; the client still holds about 29 in a voice room, so background requests wait on a capped relay and are served by the others).

A server kick is momentary: `decide` refuses it only for a session the caller dates with `joinedAt` (a guest delegation, a host session) at or before the kick.

## Resolution (order independent)

1. Drop events with a bad signature or `created_at` more than 120 s in the future.
2. The owner is the author part of the server id. Nothing else creates authority.
3. Process authors from the highest position down. A role, membership or override event counts only if its author, using the state already resolved from higher positions, holds manage-roles and sits strictly above both the object's current position and every role it grants. Nobody can grant a bit they do not hold. Authority only flows downward, so there are no cycles.
4. For one object, the newest counted event wins across authorised authors; equal times break on the lowest event id.
5. Moderation events count if their author holds the bit now and outranks the target now.

**Consequence, stated plainly:** authority is judged against current roles, as deletions already are (ledger 419). Demoting an admin lapses their bans and role assignments. The demote dialog must offer "keep what they did", which re-signs those objects under the owner.

## Evaluation

owner: allow. Banned: deny all. Timed out: view only. Otherwise: everyone bits, plus the union of the member's role bits, then channel overrides in order everyone, roles (deny then allow), user. Actions against a person also need a strictly higher position than the target. A deny is never undone by missing data, and **an event not seen is never permission**: with no role data only the owner has authority.

## Admin and member controls built on it (P1)

**Report queue** (built 2026-12-03; wireweave `reports.js`, `docs/js/features/report-queue.js`, witness `scripts/ship/report-queue.mjs` with `report-resolve` and `bridge-flag`). A report is NIP-56 kind 1984 with tags `p` (reported key), `e` (message id, reason) and `s` (server id). A **bridge flag** is the same event signed by a key that holds the Bridge role (`bridge-flag`); no other format exists. A resolution is kind 30078 by someone `decide` allows `manage-messages` server wide (owner and admins included): tags `d` `zellous-report:<server>:<target>`, `s`, `t` `zellous-report`; content `{action: dismissed|deleted, upTo}`; a report newer than `upTo` reopens the target. Per reporter at most 20 targets are shown; flags are not capped. Since 2026-12-03: delete follows `manage-messages` per channel through `decide` (for the writer and every reader), a channel-scoped moderator sees and resolves only reports on messages in their channels, the author can be timed out from the queue by anyone `decide` allows `timeout` against them, and staff see a waiting count. Such a moderator is made in the role editor (below).

## Role editor, as built (2026-12-04)

Server menu, "Roles and permissions", for holders of `manage-roles` (`docs/js/features/role-editor.js`; witness `scripts/ship/role-editor.mjs`). Roles (name, colour, rank below your own, permissions), a person's roles, channel permissions per role or person (as their roles say, allow, deny), and, for the owner, what everyone may do (`rules.everyone`, dated by `everyoneSince`). It lists only permissions something asks about, and carries any other bit a role already had. wireweave refuses to publish a change the engine would not accept. A channel moderator is a role with no server-wide moderation and a channel allow of `manage-messages`. Member menus now offer each action by permission bit and rank, not by the three named roles, and the composer is locked where sending is refused. A person with a member event takes the four-list "Roles" menu change in that event too.

## Join screening, as built (2026-12-03)

Admission is a fact `decide` reads. With screening on, a key that is not admitted is refused every permission except `view` (reason `not-admitted`); `deniedSince` dates the refusal from when screening began, so earlier messages stay. The owner and anyone holding a role are admitted.

| Object | d tag | Tags | Content | Counts from |
| --- | --- | --- | --- | --- |
| Rule | `zellous-rules:<server>` | `s` | `{screening: {since}}` beside the other rules; absent means off | owner |
| Staff decision | `zellous-admit:<server>:<joiner>` | `s`, `t` `zellous-admission:<server>` | `{admitted: true}` or `{admitted: false}` | a holder of `admit` (owner, admin, moderator; removal needs rank above a role holder); newest wins and beats any ticket |
| Bridge decision | the same | the same | `{admitted: true}` only | a holder of `bridge-admit` (the Bridge role); it can let in, never take out |
| Inviter's ticket | the same | the same | `{invite: <code>, expires, maxUses}` | the maker of that invite, who must be admitted and hold `invite` |
| Revocation | `zellous-invite-revoke:<server>:<maker>.<code>` | `s`, `t` | `{revoked: true, keep: [pubkey]}` | the maker or a `manage-server` holder |

A joiner's own `invite-use` event is only a request. The maker's client, while online, judges the invite then and signs the ticket, so a use dated back past a revocation is never read. A ticket made under a revoked invite counts only for keys the revocation's `keep` list names (at most 1000), so a maker cannot date a ticket back past someone else's revocation either. `maxUses` counts tickets in order of date. Banning or demoting a maker ends their tickets; demoting a staff member ends their decisions, and the demote dialog offers to keep them.

**What the bridge must do** (not yet done by zellous-discord): in a screened server, publish a bridge decision for each per-author key before that author's first mirrored message; until then Discord messages are hidden there, and the app says so in the owner's dialog.

**Long lists (wireweave `policy/paging.js`, 2026-12-04).** A relay returns at most its own cap of records, newest first. Once 100 records of a policy filter are held, every author it names is read again with `until`, page by page, to the end; this covers the staff filter too, where a bridge's admissions would otherwise push older bans and decisions out of the answer. The ticket filter names only keys that could sign a ticket: not the keys a Bridge role holder let in, and at most 500 per filter. Witness: `node scripts/ship/admission-page.mjs` (2001 bridge admissions, relay cap 500; `--red`). A record kept by only one of several relays, older than another relay's page, can still be missed. The bridge's pinned engine needs the same wireweave to read past its cap.

Limits: this binds conforming clients; everyone can still read. An inviter who is offline lets nobody in until they return; staff can.

Role editor and permission matrix; slowmode (`rules` per channel, enforced by receivers: a message arriving sooner than the interval after the sender's last is hidden); automod rules (word, link, rate and raid thresholds; actions delete, timeout, flag, run by any online client holding the automod bit); verification levels and join screening; invite events with expiry, use limit, revocation and roles granted; bulk delete; signed audit log (see the capabilities note). Members keep: block, content filters, who may DM or invite them. Their preference is an extra deny that no server role can override.

## Slowmode, as built (2026-12-04)

Wire format, for the bridge. Slowmode is part of the owner's rules event: kind 30078, `d` `zellous-rules:<server>`, tag `s` `<server>`, signed by the owner key (nobody else's counts), newest wins. Content fields, beside `screening`, `everyone`, `relays` and `verification`:

```json
{ "slowmode": { "<channel id>": 30 }, "slowmodeSince": { "<channel id>": 1796345906 } }
```

- The key is the channel id as the channel list carries it (such as `general`), not the hex of the message's `e` tag, which is `sha256(server + ":" + channel id)`.
- Seconds are whole, 1 to 21600 (larger is cut to 21600; 0, negative or unreadable means off); at most 200 channels are read.
- `slowmodeSince` is when the channel's slowmode began; absent, the event's `created_at`. Changing the number keeps it; turning slowmode off removes both entries.
- Whoever changes another rule must carry these forward. An `everyone` list is dated by `everyoneSince` when present, so that rewriting the event does not move the date of an `@everyone` denial.

Reading rule (wireweave `src/policy/slowmode.js`; import `slowmodeOf`, `slowmodeFor`, `slowmodeHidden` from the policy module): in one channel, order an author's kind 42 messages by `created_at` (then id). A message is hidden when the author's **previous** message, shown or not, is less than the interval older, and that previous message is not older than `slowmodeSince`. The clock is `created_at` (inside the 120 s future bound), never receipt time. Whoever `decide` allows `manage-messages` in that channel is not paced. Per-author bridge keys are ordinary members and are paced. A thread without its own entry takes its parent's interval and is counted on its own. An edit (`edit` tag) stands at the original's time, so it neither counts as a new message nor gets hidden for being quick.

In the app: the owner sets it in a channel's settings; a sender's own client holds a post that comes too soon, says how many seconds are left and gives the text back; uploads and join announcements count.

Limits: binding on conforming readers only, and nothing is removed from relays. A sender can backdate `created_at` (or forge an `edit` tag), which places a message in the past instead of being hidden. A reader judges only what it has loaded, so the oldest loaded message of an author is shown even if a longer history would hide it. Turning slowmode off shows again what it hid.

The bridge's limits event field `moderation.policy {slowmode, automod, notCarried, pin}` is accepted: the app ignores unknown fields of that event and shows none of this one yet.

## Audit log, as built (2026-12-04)

wireweave `src/audit.js`; viewer in the server menu for holders of `view-audit` (owner and admins; a custom role can be given it); witness `scripts/ship/audit.mjs`. The app writes kind 4400 `{zellous:"audit",v:1,to:{<reader>:<NIP-44>}}`, tag `s`, signed by whoever acted, readers the owner and `view-audit` holders at that moment (at most 32); plaintext `{zellous,v,type,at,subject?,channel?,minutes?,detail?}` with types ban, unban, server-kick, timeout, timeout-lifted, mute, unmute, voice-disconnect, voice-moderate, nickname, role, role-deleted, member-roles, channel-permissions, rules, admit, refuse, message-deleted, report-resolved. Share-host entries are read too. No message content is recorded.

Limits: the log is what cooperating apps wrote, not proof of everything done; an author can date an entry as they like (no later than 120 s ahead); a reader added later cannot read older entries; a signer without NIP-44 writes none (the app says so); relays decide how long they keep it, 500 entries are read. Entries from a key with no standing are hidden unless asked for and marked.

## Verification levels and bulk delete, as built (2026-12-04)

Nostr has no account, e-mail or phone to check, and any date a user signs can be backdated, so verification is proof of work on each post (NIP-13), which every reader tests from the event id alone. The owner's `zellous-rules` carries `verification` 0 to 3 and `verificationSince`; leading zero bits asked: 0, 10, 14, 17 (wireweave `src/policy/verification.js`: `workBits`, `workOwed`, `workDone`, `workMissing`). Kind 42 posts, edits and uploads from a person with no role and no `manage-messages` there are hidden when their id lacks it and they are dated from `verificationSince` on. The sender's app mines in slices and says so. Not asked of reactions, forum posts or voice. **The bridge** must mine for its per-author keys, or Discord messages are hidden while verification is on; the app says so to the owner. Set in "Who may take part".

Bulk delete: a moderator's member menu, "Delete recent messages" (10 minutes, 1 hour, 24 hours, the open channel). The app asks the relays for the person's posts in that time (at most 500) and signs kind 5 events naming up to 50 each. Witness for both: `scripts/ship/verification.mjs`; vectors `pol-work`.

## Auto moderation, as built (2026-12-04)

Rules are in the owner's `zellous-rules` (public): `automod: {words: [up to 100], links, burst: {count, seconds}, raid: {joins, seconds}, action: "flag"|"delete"|"timeout", since}`. Matching (wireweave `src/policy/automod.js`, `automodRule`): whole words and phrases after NFKC, lower case and removal of zero-width characters; any `http(s)://` or `www.` link; more than `count` messages by one author within `seconds`. Owner, role holders and `manage-messages` holders are not checked; messages dated before `since` are not. Executor (`src/automod.js`): any online client whose key `decide` allows `automod` (owner, admin, or a role given it), watching the open server's channels (not the bridge's). It waits up to 1.5 s, stands back if a record `d` `zellous-automod:<server>:<message id>:<rule>` (kind 30078, tag `t` `zellous-automod:<server>`, content `{rule, action}`) already exists from a permitted key, then acts with its own permissions: delete (kind 5), delete and a 10 minute timeout, or flag (kind 1984, `s` tag, into the report queue); what it may not do falls back to flag. A raid (that many join announcements in that time) makes the owner's client ask proof of work level 2. Witness `scripts/ship/automod.mjs`, vectors `pol-auto`.

Limits: nothing runs while no permitted person has the server open; two executors acting in the same moment can both act (the deletion and record are repeats, the audit log shows both); join announcements can be left out by a modified client, so raid detection counts only honest apps. The bridge runs no automod.

**For the bridge, repeated deletes.** Two executors acting in the same moment can both delete, so the same message id can be named by several kind 5 events, and the record d tag can be published twice. Treat deletion as idempotent: remember the ids already handled, delete the Discord copy at most once, and count "already gone" (Discord error 10008, Unknown Message) as success: no retry, no error, no second notice.

## Member controls, as built (2026-12-04)

Each is the reader's own extra deny, applied in their app; no server rule or role reads or overrides it. **Block** hides a person's messages. **Who can message you** (everyone, people you know, nobody new) drops direct messages on arrival; invites sent from the app are direct messages, so it covers them. A link posted in a channel is only a message there. **Words I do not want to see** (Settings, Privacy; up to 100, kept in the encrypted private settings, `privacy.hidden`) covers others' messages in channels and direct messages, matched as auto moderation matches words, and silences their notifications. Pinned lists, search results and forum posts still show them, and the settings pane says so. Witness `scripts/ship/member-filters.mjs`.

## What enforcement can and cannot do

Nostr relays do not check Zellous permissions. For chat, "denied" means conforming clients and the bridge do not render or act; a hostile client can still publish. `view` is **not confidentiality**: events are public until private channels (D4) encrypt them. Real enforcement exists where a party can refuse: voice hubs and peers refusing media, capability hosts refusing frames, the bridge refusing to carry.

## Revocation timing and relay failure

- With a live subscription a ban, demotion or override takes effect when the event arrives; target under 5 s end to end with one healthy relay. Every long-lived session re-evaluates on each event and at least every 5 s.
- Reads use the server's policy relay list. A read is good when a majority, `floor(n/2)+1`, answered. Events are merged across relays, so one honest relay with the revocation is enough.
- Chat keeps the last resolved state when reads fail and shows that moderation data is stale. Capabilities do not: see `health` in the capabilities note.
- Subscriptions are filtered by `authors` (owner plus everyone who holds any moderation bit, recomputed as state grows), paged until a short page, so strangers cannot crowd out real events.

## Threat model

Who: strangers on public relays, members, timed-out or banned members, moderators and admins abusing their rank, a demoted admin, a hostile or lazy relay, a modified client.
Left over: a relay majority that withholds consistently; modified clients publishing what honest ones hide; public readability of events; the owner key, whose theft is total (D1 recovery does not undo it); server rules are only as available as the policy relays.

## Abuse cases and red checks

Each red check runs the named witness against an exported wireweave tree with the safeguard removed (`WIREWEAVE_DIR`) and requires it to fail. Vector checks live in `scripts/ship/policy-vectors.mjs`; UI checks start at the first screen on the local relay.

| # | Abuse | What stops it | Red check |
| --- | --- | --- | --- |
| P1 | Outcome depends on which relay answered first | Pure resolution | `pol-order`: remove the sort; 200 shuffles of one event set give differing decisions |
| P2 | A moderator gives themselves or a friend a higher role or a bit they lack | Strictly-below and holds-the-bit rules | `pol-escalate`: drop the rank test; the self-promotion is accepted |
| P3 | An admin removes or restricts the owner or an equal admin | Owner is root; strict outranking | `pol-owner` |
| P4 | A demoted admin keeps acting, or backdates an event | Judged against current roles | `pol-demoted`: judge at event time; the backdated ban holds |
| P5 | A future-dated event pins an object forever | 120 s future bound | `pol-future` |
| P6 | A flood of junk hides bans or revocations | Author filters and paging | `pol-flood`: relay with a 500 result limit, 2000 junk events; a fresh client misses the ban |
| P7 | A muted or timed-out user still speaks, shares a page or starts a share | One engine consulted everywhere | `pol-surfaces` (UI): remove one surface's call; that control still works |
| P8 | A hostile relay withholds a ban | Union across a relay majority | `pol-withhold`: three relays, two filtering the ban; reading one relay misses it |
| P9 | Role spam exhausts memory | At most 100 roles, 50 per member, 500 overrides per channel; extras ignored by rank then age | `pol-limits` |
| P10 | A blocked person reaches a member through an invite or DM | Member preference is a deny | `pol-member` (UI) |
| P11 | A forged role event from a non-holder | Signature and authority | `pol-forge` |
| P12 | A stolen or misbehaving bridge key bans, grants, renames channels or the server; or a stranger publishes bridge state | Bridge role bits and bounds; bridge state only from owner or holder | `pol-bridge`: drop a bound; the bridge key's ban, role event, owner-channel rename, server event or deletion outside a bridged channel is honoured, or a stranger's limits are shown |

Done for P1: a demoted admin loses power in every capability within seconds, a muted user cannot start a share, a revoked invite fails, each witnessed from the first screen.
