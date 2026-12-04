# Encrypted private channels (D4 design note)

Status: **waiting for approval. No code exists. Until it does, "restricted" is not secrecy and every screen and note keeps saying so.** Spec: `zellous-next.md` D4. Builds on the [policy engine](policy-engine.md).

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
- **Epoch.** A random 32 byte key. The **epoch record** is kind 30078, d `zellous-epoch:<server>:<channel>:<n>`, tags `s`, signed by the owner or a holder of the new bit `manage-channel-keys` (owner and admins by default): `{n, commit: sha256(key), made, recipients: <count>, reason}`. The commitment lets every holder check they were given the same key as the others.
- **Key wrap.** One per recipient per epoch: kind 30078, d `zellous-key:<h>` where `h` is a hash of the NIP-44 conversation key of distributor and recipient with the channel and `n`. No `p` tag. Content, NIP-44 encrypted to the recipient: `{server, channel, n, key, name, topic, earlier: [keys]}`. The recipient works out `h` for each permitted distributor and asks for those tags. A wrap whose key does not match the commitment, or whose distributor may not manage keys, is ignored and reported.
- **Messages.** A new regular kind (number fixed at build after checking the NIP registry), signed by the author's own key so that authorship, deletion, slowmode, verification levels and bans work as everywhere else. Tags: `x` = HMAC(key, "tag"), nothing else. Content: NIP-44 v2 under the epoch key of `{channel, n, text, reply?, edit?, files?}`. A reader rejects a payload whose channel or epoch disagrees with the key that opened it, so ciphertext cannot be replayed into another channel.
- **Files** are encrypted in the browser with a random per file key carried inside the message, as direct message files are, before upload.
- Signers: the identity must be able to do NIP-44 (a local key, or a NIP-07 or NIP-46 signer that offers it). One that cannot is told it cannot join private channels.

## Who gets a key, and when it changes

- Access is `decide(server, person, "view", {channel})` with an override allow, or a role given `view`, as restricted channels are set up today.
- **Joining:** an online distributor's client wraps the current key for the newcomer. Default: **nothing earlier**. The channel setting "new members can read the history" puts the earlier epoch keys in `earlier`; changing it says that it cannot be taken back.
- **Removal** (role taken, override, ban, kick): the epoch is stale from the moment a client sees the policy event. A distributor's client rotates at once: new key, epoch record, wraps for those still allowed. A member's client **refuses to send** while the current epoch includes anyone it can see is no longer allowed, and says "waiting for new keys"; it also refuses when policy reads are not healthy (the quorum rule capabilities use). It never falls back to the old key or to plaintext.
- Nothing rotates while no distributor is online: sending stops for everyone, which is the honest failure.
- Rotation also happens after 30 days of use, which bounds what a leaked key opens.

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
| K11 | Another identity on the same device reads cached plaintext | cache per identity, wiped on switch | `priv-cache` |

## Build order, after approval

1. wireweave: epochs, wraps, the reading rule as pure functions with vectors (K4 to K6, K8, K9).
2. Zellous: make a private channel, join, read, post, remove, rotate; the warnings above; witnesses from the first screen (K1 to K3, K7, K10, K11).
3. Files, search over the local cache, converting a restricted channel.

## Decisions asked for

1. History for newcomers off by default (recommended).
2. Authors signed with their own key, so moderation works and metadata shows who posted (recommended over hiding authors, which would lose per author moderation).
3. Thirty day rotation as well as rotation on removal (recommended).
4. Voice in private channels is not part of D4; its media is already encrypted between peers, but a relay hub hears the room.
