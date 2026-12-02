# Context menus

Right-click, long-press on touch, or the keyboard menu key (also Shift+F10) on a person opens the same menu from the member list, a voice tile, a voice row in the sidebar, a message author, a mention, a direct message row and the profile card ("Member actions"). The kit opens it (`design/src/community-app/user-menu.js`); the items are built in `docs/js/features/user-menu.js`.

- Everyone: Profile, Mention, Message, Copy name, Copy public key, Add note, Invite to server (sends a direct message with the link), Block and Unblock (the NIP-51 mute list).
- In your voice room: Mute for me and Volume for me (0 to 200 percent), kept per person on this device and applied to the playing audio at once; Pin video and Full screen video when they send video. On your own tile: Mute my microphone and Deafen.
- Owners and admins only: Roles, Disconnect from voice, Timeout, Ban and Unban. The owner cannot be moderated; admins only by the owner. Zellous apps enforce these; relays do not block anyone.
- People from Discord reach a voice room mixed into one bridge connection. Their menu says so and offers mute and volume for the whole bridge.

A right-click or long-press on a message opens the message actions; a selection, link or picture keeps the browser menu.

Witness: `node scripts/ship/context-menus.mjs` (`VP=phone` for long-press).
