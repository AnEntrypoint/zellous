# Context menus

Right-click, long-press on touch, or the keyboard menu key (also Shift+F10) on a person opens the same menu from the member list, a voice tile, a voice row in the sidebar, a message author, a mention, a direct message row and the profile card ("Member actions"). The kit opens it (`design/src/community-app/user-menu.js`); the items are built in `docs/js/features/user-menu.js`.

- Everyone: Profile, Mention, Message, Copy name, Copy public key, Add note, Invite to server (sends a direct message with the link), Block and Unblock (the NIP-51 mute list).
- In your voice room: Mute for me and Volume for me (0 to 200 percent), kept per person on this device and applied to the playing audio at once; Pin video and Full screen video when they send video. On your own tile: Mute my microphone and Deafen.
- Everyone: Report on a person or a message publishes a public NIP-56 report (kind 1984) signed with your key. It hides and removes nothing.
- Owners and admins only: Roles, Server mute, Server deafen, Move to channel, Disconnect from voice, Timeout, Ban and Unban. The owner cannot be moderated; admins only by the owner. Server mute keeps the person's microphone off and silences them for everyone else in the room; Disconnect removes them once and they may join again. Mute, deafen and move are one signed event per person (`zellous-vmod`, wireweave `bans.js`). Zellous apps enforce all of this; relays do not block anyone and a changed client can ignore it for itself.
- Moderators cannot use these: the receiving clients accept them from the owner and admins only.
- People from Discord reach a voice room mixed into one bridge connection. Their menu says so and offers mute and volume for the whole bridge.

A right-click or long-press on a message opens the message actions; a selection, link or picture keeps the browser menu.

Witness: `node scripts/ship/context-menus.mjs` (`VP=phone` for long-press).
