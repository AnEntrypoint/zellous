# Soundboard and radio: user guide

For people using a server. How it works under the hood is in `docs/notes/voice.md` and wireweave `docs-soundboard-schema.md`.

## The soundboard

A soundboard clip is a short sound that plays for everyone in your voice room, and on Discord too when the room is bridged. You trigger it from the sound row in the voice view. A clip is your own audio while it plays, so people hear it as you.

### Playing

- In a voice channel the voice view shows a row of sounds. Click or tap one, or focus it and press Enter or Space. Keys 1 to 9 play the first nine sounds from anywhere in the page (not while typing in a field).
- Six built-in sounds are always there: airhorn, ba dum tss, applause, crickets, sad trombone, boom.
- Your microphone state does not change. You can play a clip with push to talk idle. You cannot play while you are muted from the mic button.
- A clip starts about a third of a second after you press it.

### Adding, naming and ordering your clips

Open Settings, then Server, then Soundboard.

- **Upload:** type a name (optional), choose who may play it, then Upload clip. Audio only, up to 15 seconds and 1 MB, 24 clips each. The pane shows each stage: checking, uploading, verifying, publishing. The file goes to a Blossom storage host and the clip is checked against its hash before anyone can play it.
- **Name:** edit the name in the row and leave the field.
- **Reorder:** drag a row, use Move up and Move down, or focus a row and press Alt with the arrow keys. Everyone sees your order.
- **Volume:** each clip has its own slider; it sets how loud the clip enters the mix.
- **Preview:** plays the clip for you only.
- **Remove:** press Remove, then press again to confirm. The clip leaves the board and the storage host is asked to delete the file. A file another clip still uses is kept. A host can refuse, and you are told; a host that accepts may still serve a cached copy for a while.

### Who may play a clip

Each clip has an allow setting: Everyone, Moderators and up, Admins only, or Specific people (tick members). You can always play your own clip. Admins can hide any clip server-wide with Hide, and Show again undoes it.

### Recent plays, mute, cooldown and caps

- **Recent plays** (same pane) lists who played what in the room you are in, including refused plays with the reason. It is not saved after a reload.
- **Mute sounds:** moderators and above see Mute sounds next to a member's play in that list (and Allow sounds to undo it). A muted member cannot play, and their plays are ignored by everyone. You can only mute members of lower rank than you.
- **Cooldown:** one sound per person every 2.5 seconds. After you play, the sound row dims and says how long is left.
- **Room cap:** at most 6 sounds in any 10 seconds across the room. When it is full the row dims with "room is busy".
- **Your listening:** "Hear other people's clips" turns clips from others off for you, and "clip volume for you" lowers them. Because a clip is the player's own audio, your setting changes that player's whole audio for the length of the clip, voice included.

### What a refusal looks like

| You tried | What happens |
|---|---|
| Play during your cooldown | Toast "Play sound failed: Wait for the sound cooldown", nothing plays |
| Play when the room is at 6 in 10 s | Toast "The room is busy: too many sounds in the last 10 seconds" |
| Play a clip you are not allowed, or one an admin hid | Toast "you may not play this clip" or "an admin hid this clip" |
| Play while a moderator has muted you | Toast "a moderator muted your soundboard plays" |
| Play while muted from the mic | Toast "Unmute to play a sound" |
| Edit someone else's clip | Refused: "only the author can edit a clip" |
| Upload a file that is too large, too long or not audio | Refused before upload with the reason, nothing is stored |

Other people never see a refused play as a sound: it does not appear as a pop-up, it is logged in Recent plays as refused (too fast, room busy, not allowed, muted by a moderator), and the sender's audio is silenced for everyone for the clip's length plus a second and a half.

### Export and import

Export my clips downloads `zellous-soundboard.json` (name, file address, hash, length, volume and allow setting for each clip). Import clips reads such a file: each clip is downloaded again and checked against its hash, size and length before it is added under a new id. Clips already on your board with the same file and name are skipped, a clip over a limit or with a changed hash is skipped, and the pane lists what was skipped and why. Clip addresses must be https (plain http only for localhost).

## The radio

Each voice channel can have its own radio station.

- **Who:** only the server owner and admins. Settings, Server, Radio lists every voice channel with an on/off switch, a station name, a stream address (http or https) and a volume. Members do not see the pane.
- **What happens:** the Discord bridge fetches the stream and mixes it into that channel, for Zellous and Discord listeners, while the bridge is serving the channel. Zellous itself plays nothing. If the bridge is not serving the channel, or is not running, the radio is silent.
- **The address is public** to everyone in the server. Do not put a password in it.
- **Refusals:** turning it on without an address, or with an address that is not http or https, shows a toast and nothing is published. A radio change from anyone who is not the owner or an admin is refused by the client and ignored by everyone else.
- **Banner:** members in the voice room see "<station> is playing in <channel>" while it is on.

### For the bridge operator

The bridge decodes streams with an `ffmpeg` binary that you install on the bridge host yourself (it is GPL licensed and not shipped with Zellous or the bridge). Without it the radio stays silent and the bridge reports `radio-decoder-missing` in its health. An unreachable stream is retried with backoff and then reported as failed in health and metrics. The bridge also needs to apply the soundboard rules (cooldown, room cap, mute list, clip volume) to plays it sees; they are specified in wireweave `docs-soundboard-schema.md`.

## Troubleshooting

- A clip plays for you but nobody hears it: open Recent plays. A play can be refused by a moderator's mute or by the room cap, and then it is silenced for everyone.
- "Click the page once so audio can start": the browser has not allowed audio yet; click anywhere and try again.
- Upload fails: the storage hosts may be down or refusing the file; try again later or a different file.
