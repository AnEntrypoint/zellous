# Context menus

Right-click, long-press on touch, or the keyboard menu key (also Shift+F10) on a person opens the same menu from the member list, a voice tile, a voice row in the sidebar, a message author, a mention, a direct message row and the profile card ("Member actions"). The kit opens it (`design/src/community-app/user-menu.js`); the items are built in `docs/js/features/user-menu.js`.

- Everyone: Profile, Mention, Message, Copy name, Copy public key, Add note, Invite to server (sends a direct message with the link), Block and Unblock (the NIP-51 mute list).
- In your voice room: Mute for me and Volume for me (0 to 200 percent), kept per person on this device and applied to the playing audio at once; Pin video and Full screen video when they send video. On your own tile: Mute my microphone and Deafen.
- Everyone: Report on a person or a message publishes a public NIP-56 report (kind 1984) signed with your key. It hides and removes nothing.
- In your voice room, on someone else: also Deafen myself.
- Owners, admins and moderators: Change nickname, Server mute, Server deafen, Move to channel, Disconnect from voice, Timeout. Owners and admins only: Roles, Kick from server, Ban and Unban. The owner cannot be moderated, admins only by the owner, moderators only by the owner or an admin. Server mute keeps the person's microphone off and silences them for everyone else in the room; Disconnect removes them once and they may join again. Mute, deafen and move are one signed event per person (`zellous-vmod`, wireweave `bans.js`). Zellous apps enforce all of this; relays do not block anyone and a changed client can ignore it for itself.
- Receiving clients check the signer's role (wireweave `bans.js` `_mayModerate`) and hold an event that arrives before the roles do. Clients built before 2026-12-03 accept these events from the owner and admins only.
- Kick from server is a signed event: the kicked person's app removes the server and leaves its voice, and others drop them from the member list until they are active again. They can rejoin with an invite. A moderator nickname shows to everyone until the person sets a newer one.
- The menu says what is enforced: relays block nobody and every action works only because apps obey it. Server mute is applied by every listener, so a changed client is still silenced for them; deafen, move, disconnect and kick are obeyed only by the target's own app; Report removes nothing.
- People from Discord reach a voice room mixed into one bridge connection. Their menu says so, says Zellous cannot server mute, deafen, move or disconnect them, and offers mute and volume for the whole bridge.
- A bridged room publishes what moderation reaches on Discord (kind 30078 `zellous-voice-bridge-limits:<roomId>`, accepted from the server owner's key or a Bridge role holder, ignored 25 minutes after the last publish; wireweave `voice-bridge-limits-schema.js`). Voice & Audio settings list it under "Discord bridge and moderation" and the moderation part of a person's menu summarises it (`docs/js/features/bridge-limits.js`). Witness: `node scripts/ship/bridge-limits.mjs` (`VP=phone`; needs a built `../zellous-discord`).

## Channels, categories and servers

The same gestures on a channel, a category header or a server icon open its menu (`docs/js/features/place-menus.js`); the legacy HTML menus are gone.

- Channel and thread: Mark as read, Mute (1 hour, 8 hours, until tomorrow, until turned off) or Unmute with the end time, Notification settings (app setting, all messages, only mentions, nothing; a link to the full page), Leave voice channel when connected to it, Copy link (`?server=&channel=`, opens that channel), Create invite (copies the server invite link), Channel settings; owners, admins and a thread's creator also Rename and Delete.
- Category, including the default Text channels and Voice channels headers: Mark as read and Mute for every channel in it, Notification settings, Copy link, Create invite; owners and admins also Create channel, and on real categories Rename and Delete.
- Server: Mark as read, Mute or Unmute, Notification settings, Copy invite link, Edit my server profile, Leave (not the public server); managers also Create channel and Create category; the owner also Edit server, Create page and Delete server.
- Mutes and notification levels are kept per account on this device; a channel level overrides its category, which overrides its server.

Owners and admins can delete anyone's message (hover bar and message menu); moderators cannot.

A right-click or long-press on a message opens the message actions; a selection, link or picture keeps the browser menu.

Witness: `node scripts/ship/context-menus.mjs` (`VP=phone` for long-press).
