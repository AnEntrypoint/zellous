# Encrypted private channels (D4 design note)

Status: **approved on 2026-12-04, all four decisions as recommended. The app makes, reads and posts in private channels (wireweave `private-session.js`; witnesses `private-vectors.mjs`, `private-channel.mjs`, `private-page.mjs`). "Restricted" is still not secrecy and every screen and note keeps saying so.** Spec: `zellous-next.md` D4. Builds on the [policy engine](policy-engine.md).

## What it promises

The text, files and name of a private channel can be read by the people the server's roles let in, and by nobody who only reads relays. It does not hide that something is being posted, by whom, how much or when.

## Threat model

| Who | Can | Cannot |
| --- | --- | --- |
| Relay operator or anyone reading relays | see author keys, times, sizes, how many key wraps each rotation makes, that a set of events shares a tag; withhold or reorder events | read text, files or the channel name; tell from tags which person a key wrap is for |
| Member without access | the same as a stranger | the same |
| Member with access | read, post, copy, screenshot and leak anything, including the keys | change who has access without the permission |
| Removed or banned member | keep every key and ciphertext they ever held, and read it for ever; read posts sent by a client that has not yet seen the removal | read posts of any key epoch made after the removal |
| Key distributor gone bad (owner, or holder of `manage-channel-keys`) | give access to anyone, which every holder can see in the epoch record's recipient count and the audit log; withhold keys | give different people different keys unnoticed (see the commitment) |
| Whoever steals a member's nsec | read every epoch that member ever held, past and future until rotation | |
| Modified client | publish ciphertext or plaintext into the channel's tag; ignore every reading rule | make an honest client show a post from someone the engine denies |
| Discord bridge | nothing | receive a key: distributors refuse to wrap for a key with the bridge role, and private channels never cross |

Left over, said in the channel's own settings: **no forward secrecy inside an epoch and no protection of the past.** One leaked key reads that whole epoch. This is not MLS or a ratchet; group sizes, browser-only signers and public relays make that a separate project.

## Keys and records

- A private channel has a random 16 byte id, unrelated to its name, and an ordinary entry in the owner's channel list carrying only `{id, type: "private", position, categoryId?}`.
- **Epoch.** A random 32 byte key. The **epoch record** is kind 30078, d `zellous-epoch:<server>:<channel>:<n>`, tags `s`, signed by the owner or a holder of the new bit `manage-channel-keys` (owner and admins by default): `{n, commit, made, recipients: <count>, reason, roster}`, with a `t` tag hashed from server and channel. The commitment (a hash of the key) lets every holder check they were given the same key as the others. `roster` is the list of recipients encrypted under the epoch key itself: holders can see who else was given it, which is how a member's client knows it must not send once one of them is no longer allowed; relay readers see only the count. Several distributors may add records for one epoch (a newcomer is wrapped); the earliest record fixes the commitment and the rosters add up.
- **Key wrap.** One per recipient per epoch: kind 30078, d `zellous-key:<h>`, with a `t` tag hashed from server, channel and `n` only. No `p` tag. Content, NIP-44 encrypted to the recipient: `{server, channel, n, key, name, topic, earlier: [{n, key}]}`. Where distributor and recipient both hold their secret key in the app, `h` is a hash of their NIP-44 conversation key with the channel and `n`: the recipient asks for exactly that record and decrypts once. **A browser extension or remote signer does not give out the conversation key** (a correction to the first draft of this note): then `h` is random, and the recipient asks for all wraps of the epoch from the distributors and tries them, at most 500 decryption calls per epoch in a full channel. With a remote signer that is slow; the app says so when it happens. A wrap whose key does not match the commitment, or whose distributor may not manage keys, is ignored and reported.
- **Messages.** Regular kind **4401**. Checked on 2026-12-04 against the kind table of `nostr-protocol/nips` (README) and the schema of `nostr-protocol/registry-of-kinds`: neither lists 4401 (nor 4400, which this project's audit records already use). Rechecked 2026-12-08: the same. The message is signed by the author's own key so that authorship, deletion, slowmode, verification levels and bans work as everywhere else. Tags: `x` = HMAC(key, "tag"), nothing else. Content: NIP-44 v2 under the epoch key of `{channel, n, text, reply?, edit?, files?}`. A reader rejects a payload whose channel or epoch disagrees with the key that opened it, so ciphertext cannot be replayed into another channel.
- **Files** are encrypted in the browser with a random per file key carried inside the message, as direct message files are, before upload.
- Signers: the identity must be able to do NIP-44 (a local key, or a NIP-07 or NIP-46 signer that offers it). One that cannot is told it cannot join private channels.

## Who gets a key, and when it changes

- Access is `decide(server, person, "view", {channel})` with an override allow, or a role given `view`, as restricted channels are set up today.
- **Joining:** an online distributor's client gives the newcomer a key. Default: **nothing earlier**, which needs a **new key at each join** (a correction made 2026-12-04 while building: wrapping the key in use, as first written, would have opened up to 30 days of earlier posts; check `priv-newcomer`). It costs a rotation per join. With the channel setting "new members can read the history" the key in use is wrapped for them and the earlier ones go in `earlier`; changing the setting says that it cannot be taken back.
- **Removal** (role taken, override, ban, kick): the epoch is stale from the moment a client sees the policy event. A distributor's client rotates at once: new key, epoch record, wraps for those still allowed. A member's client **refuses to send** while the current epoch includes anyone it can see is no longer allowed, and says "waiting for new keys"; it also refuses when policy reads are not healthy (the quorum rule capabilities use). It never falls back to the old key or to plaintext.
- Nothing rotates while no distributor is online: sending stops for everyone, which is the honest failure.
- Rotation also happens after 30 days of use, which bounds what a leaked key opens.

## A member who loses a device or a key

- **Device lost, key kept** (second device, backup file): sign in with the key. The wraps are on the relays, so every epoch that was given to that key opens again; nobody else has to do anything.
- **Key lost:** nothing can be recovered by the person, the server owner or anyone else for the old key. Come back with a new key, be given the role again, and a distributor's client wraps the current key to it (earlier posts only if the channel gives newcomers the history). Remove the old key from the roles, which rotates.
- **Device or key stolen:** tell an admin to remove that key at once. What it could already read stays read; the rotation protects what follows.

These three sentences are what the channel's settings say. Checks: `priv-restore` and `priv-lost`.

## What a removed member can still read

Everything from every epoch they held: the ciphertext is public and permanent on relays and they keep the keys. Posts sent by a member whose client had not yet received the removal (normally seconds; unbounded for a client cut off from the policy relays, which the health rule turns into "cannot send"). Deleting messages afterwards asks relays and honest clients to drop them and changes nothing for a copy already taken. The removal dialog says exactly this.

## Reading rule and moderation

A message is shown when it opens under a committed key of an accepted epoch, the author is allowed `view` and `send` by `decide` at its time, and it is not older than its epoch or newer than the next epoch by more than 120 s (a removed member still holding an old key cannot post into the past usefully). Deletions, bans, timeouts, slowmode and verification levels apply unchanged. Moderators moderate only channels they hold keys for; a permission to manage messages without `view` shows nothing. A report carries the message id; staff with the key read it themselves, and a reporter outside that set may attach the text, with a warning that it leaves the channel. Automod runs only on a permitted client that holds the key; its record names the message id, never the text.

## What happens to "restricted"

Restricted keeps its meaning and its warning: **listed only to some, readable by anyone.** "Private (encrypted)" is a separate channel type. A restricted channel can be turned into a private one from its settings: that makes a new channel with a new id for what comes next; what was already posted stays public, and the dialog says so before and after. The bridge goes on carrying neither (`isPublic` is false for both, and for any unknown id).

## Cost

- Measured on this host (nostr-tools 2.25.2, Node): a rotation for 200 members takes 1.6 s of NIP-44 and signing and 200 events of about 725 bytes each; 1000 message decryptions take 0.1 s; a 400 byte message becomes about 690 characters. Relay rate limits will pace a large rotation: wraps are sent online members first, resumably, and the epoch record last.
- No relay search. Search covers what this device has decrypted. History loads by the `x` tags of the epochs held, one filter value per epoch.
- Unread marks and notifications need the app to decrypt; there is nothing a relay can do for an offline device.
- At most 500 recipients per channel in the first version.

## Red checks

| # | Abuse | What stops it | Red check |
| --- | --- | --- | --- |
| K1 | Text, name or file name readable on the relays | encryption before publish | `priv-plain`: every stored event of the run is searched for the plaintexts |
| K2 | Removed member reads what follows | rotation and wraps only for the allowed | `priv-removed` |
| K3 | A member sends under a stale epoch | send refused until rotated | `priv-stale` |
| K4 | Forged epoch or wrap from someone without the bit | distributor checked against policy | `priv-forge` |
| K5 | Different keys for different people | commitment | `priv-split` |
| K6 | Ciphertext replayed into another channel or epoch | channel and epoch inside the payload | `priv-replay` |
| K7 | Bridge key given a key or carrying the channel | distributor refuses; not public | `priv-bridge` |
| K8 | Removed member posts with an old key | reading rule | `priv-ghost` |
| K9 | Wrap tags reveal membership | derived tags, no `p` | `priv-tags` |
| K10 | Policy relays unreadable | no send, no rotation | `priv-health` |
| K12 | A key, wrap content or plaintext reaching a log, a report, a screenshot or a relay event other than as ciphertext | nothing in the key code prints; witnessed over a whole run of the app | `priv-log` (with the app half) |
| F5 | File name, folder, bytes or key in anything a relay or file server is given | encryption before upload, generic name, key inside the message | `priv-file-plain`, `priv-plain` |
| F6 | The same in storage or the console | held in memory | `priv-log`, `priv-ui-store`, `priv-ui-log` |
| K13 | A notification carrying a private text out of the page | generic body and title | `priv-ui-notify` |
| K11 | Another identity on the same device reads cached plaintext | cache per identity, wiped on switch | `priv-cache` |

## What the client holds

Keys and opened texts are held in memory only, for the signed in identity, and are dropped with it: nothing of them is written to storage (checks `priv-log`, `priv-cache`). A reload reads the wraps again from the relays. The channel's entry in the owner's list carries no name; the name travels inside the wraps, so renaming (since 2026-12-04) makes a new key and wraps it, under the new name, to everyone allowed. Only someone who hands out keys and holds the current one can do it, from the channel's menu. A channel whose list entry has not arrived is treated as private when its id has the private shape, so nothing leaves in the clear by being early.

## Build order

1. Done: wireweave epochs, wraps, the reading and sending rules as pure functions with vectors (K2 to K10, with `--red`).
2. Done (2026-12-04): wireweave runs a private channel (`private-session.js`, `chat-sealed.js`) and the app has the screens: the server menu makes one (owner only), "About this private channel" says what is promised and what to do after a lost device or key. Nothing typed or read in one is saved or published in the clear: no draft, reminder, bookmark text or channel name, link preview, reaction, thread, pin or poll. Search finds what this device has opened since the page loaded (2026-12-04; checks `priv-ui-search`, `priv-ui-search-closed`). 
3. Done (2026-12-04): files (see [shared files](shared-files.md)), converting a restricted channel, search, unread marks and notifications, renaming. Unread marks come from the messages this device opened, for the server one is in and, for up to 20 private channels, the other joined servers; they are held in memory. A desktop notification names the sender and says only that something arrived in a private channel: no text, no channel name, since the system keeps notifications outside the page. A client does key duty (wrapping, rotating) only in the server it is currently in. Not built for them: reactions, threads, pins, polls.

## Decisions (approved as recommended, 2026-12-04)

1. History for newcomers off by default (recommended).
2. Authors signed with their own key, so moderation works and metadata shows who posted (recommended over hiding authors, which would lose per author moderation).
3. Thirty day rotation as well as rotation on removal (recommended).
4. Voice in private channels is not part of D4; its media is already encrypted between peers, and a participant that forwards for a pair cannot read it.
