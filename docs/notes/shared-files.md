# Shared files

Status: **approved 2026-12-04**, all four decisions as recommended, with the additions below. Built: the rules in wireweave `src/files.js` (`scripts/ship/files-vectors.mjs`: F1, F2, F4, F8, F9) and the Files panel (`scripts/ship/files-page.mjs`, by clicks: F3, F7, F10, the warning, the off switch, the size line). Files in private channels since 2026-12-04: F5 and F6 run in `private-channel.mjs` (real clients, a file server that keeps every body and header) and by clicks in `private-page.mjs`. The off switch, the warnings for programs, the svg rule and the size line are all built; the size line leaves private channels out and says so. Written 2026-12-04. Spec: `zellous-platform.md` P5. Builds on the [policy engine](policy-engine.md) and [private channels](private-channels.md).

## Which one first: shared files, not a shared board

| | Files with per-channel and per-role access | Shared board (cards or a document edited together) |
| --- | --- | --- |
| What admins gain | one place to see and remove what was shared, with the roles they already set; an audit entry for each removal | little new control; one more surface to moderate |
| What users gain | the file posted last month is found without scrolling; folders; the current version is obvious | planning inside the app, which a link to an outside tool covers today |
| What it costs | one record type, one panel, reuse of uploads, roles and private channel encryption | merging concurrent edits over relays that drop and reorder: new, hard state with silent data loss as the failure |

**Recommendation: shared files.** Only this is written up.

## What it is

Every text channel gets a **Files** panel. It lists files added to that channel, newest first, with folders (a name path, nothing more), who added each, size and date, and the versions of one file. Adding is a button there or "Add to Files" on an attachment already posted.

It is a list of pointers. The bytes stay on public file servers (Blossom, at most 20 MB each, as attachments today). **Nobody promises to keep them.** The panel says so, marks a file whose bytes no server returns, and lets anyone who still has a copy upload it again (same hash, so the record stays right).

## Records and access

- Kind 30078, d `zellous-file:<server>:<file id>`, tags `s` and a `t` hashed from server and channel. Content: `{channel, name, folder, size, type, sha256, urls, replaces?}`. A new version is a new file id naming the one it replaces.
- **Ordinary and restricted channels:** the record and the file are public. A restricted channel hides the panel in honest apps and nothing more; the panel says "anyone who reads relays can see these".
- **Private channels:** no record in the clear. The same body, plus a random key for that file, travels as a kind 4401 message under the channel's epoch key; the bytes are encrypted in the browser before upload. Whoever can read the channel can read the file; the file server sees size and time.
- Who may: **read** = `view`; **add** = `send` and `upload`; **remove or rename own** = the author; **remove others'** = `manage-messages` in that channel, with an audit entry. No new permission bit. Per-role access is the channel's own overrides, set where they are set today. Bans, time outs, slowmode, verification levels and join screening apply to adding as to posting.
- Reading rule: a record counts only if its author may add there by `decide` at its time; a removal only from the author or someone who may remove. Same rule in every reader.
- Bridge and bots: neither adds or reads files in this version.

## Private channels, as built (2026-12-04)

The file is encrypted with AES-GCM under a random key made for it and uploaded under the name `blob`; the message under the epoch key carries `{id, name, folder, size, type, sha256, urls, key, nonce, x, replaces?, rev?}`, and a removal is a message carrying `{unfile: {id, author}}`. A rename is a new message for the same id with a higher `rev`, since messages of one second have no order. The channel shows one line for an added file ("Added a file: name (see Files)"), which search and unread marks see; renames and removals add none. Who may add, remove and replace is the rule above, read over the opened messages; the panel reads every message under the keys held, page by page. File stores are not offered there. A moderator removal is recorded in the audit log without the file's name. A copy someone still holds is encrypted with the same key and nonce, so it has the listed address by hash. A newcomer without history is listed nothing added before; a person removed keeps what they could already read, the keys of those files included. Removing a file takes it out of the list and leaves the encrypted bytes on the file server.

## Added at approval

- A file a computer may run or a browser may act on (programs, installers, scripts, `.jar`, `.apk`, `.dmg`, `.html`, `.svg` and the like) gets a warning before it is saved and is never rendered or opened in the page. SVG is never rendered at all.
- The panel can be switched off for a channel or a role through the existing upload override, and says so in plain words.
- The panel shows how much has been added on the server, so admins see its size.

The off switch as built: where a channel's or category's own permissions take Upload files away from someone who has it on the server, their panel shows a sentence saying so and no list. Someone who may manage messages there still gets the list, to clean it. SVG attached in chat is offered as a file and never drawn either.

## As built

A ban hides what its subject added, as it hides their messages. A channel denial or a time out refuses what is dated after it. The policy engine keeps no history of who held a role when, so giving someone the permission later also admits their earlier records, as it does their messages.

## Threat model

| Who | Can | Cannot |
| --- | --- | --- |
| Anyone reading relays | in ordinary and restricted channels: see names, folders, sizes and fetch the bytes. In private channels: see that someone posted | in private channels: read names or bytes |
| File server operator | withhold, delete or log downloads (address and time); serve other bytes | pass other bytes off: the app checks the hash and refuses |
| Someone without `upload` | publish a record | have an honest app list it |
| Removed member | keep every file and key already held, for good | read files added under a later epoch |
| Malicious uploader | share a harmful file, give it a misleading name or type | run anything in the app: nothing is rendered as a page, only images by their checked type; other types download with the name shown in full and direction marks stripped |
| Modified client | list or fetch anything public | change what honest readers accept |

Said in the panel: removal takes a file out of the list; copies on file servers and on people's devices stay. Only the uploader's key can ask a file server to delete, and the server may refuse.

## Red checks

| # | Abuse | What stops it | Red check |
| --- | --- | --- | --- |
| F1 | A record from someone who may not add there | reading rule | `file-grant` |
| F2 | Removal or rename by someone who may not | reading rule | `file-remove` |
| F3 | A server returns different bytes | hash before open or save | `file-hash` |
| F4 | A record of one channel listed in another | channel in the body checked against the tag | `file-replay` |
| F5 | Private channel name, file name, key or bytes readable outside | encryption before publish and upload | `file-plain`: every relay event and every uploaded body of a run is searched |
| F6 | Anything of a private file written to storage or the console | held in memory | `file-log` |
| F7 | A name that hides the real extension (direction marks, very long) or a type that renders as a page | names cleaned and shown whole; allow list of rendered types | `file-name` |
| F8 | Someone else's version replaces mine | a version chain only follows the author or a remover | `file-version` |
| F9 | The list grows past what one relay answers | read page by page | `file-page` |
| F10 | Policy relays unreadable | nothing added, nothing newly listed from non-staff | `file-health` |

Witnesses use a local relay and a local file server; none uploads to a public one.

## Decisions (all as recommended)

1. **Files before a board.** Alternative: a board.
2. **A panel on every text channel**, not a new "files" channel type: access then needs nothing new to set. Alternative: a files channel type with its own overrides.
3. **No new permission bit** (`upload` adds, `manage-messages` removes). Alternative: `manage-files`, if people who curate files should not moderate messages.
4. **Public file servers only** in this version, with the keep-alive limit said plainly. Storage the admin runs themselves would be its own capability type later.

## Not included

Previews beyond images, search inside files, quotas (nothing of ours could enforce them), editing a file in the app, voice channels.
