# Embedding one server

`nostr-chat/?embed=1&room=<serverId>` shows that one server inside another site. `server=<serverId>&channel=<channelId>` opens a channel.

- No key is asked for on arrival. A visitor reads along; the composer is locked with a "Join the chat" button that asks for a key, shows the join preview and joins. Nothing is published before that.
- The server rail and the terminal-share entry are hidden and Zellous Public is not joined.
- `theme=light` or `theme=ink` sets the first theme.
- The host page receives `{type:'ready', data:{version:1, features:['theme','open-channel']}}` and may post `{type:'setTheme', data:{theme}}` and `{type:'openChannel', data:{channelId}}`. A server's embed allowlist applies to these messages.
- Storage in a frame is kept per embedding site, so a key made there is not the key on the app's own origin.

Code: `docs/js/features/embed-target.js` (URL), `docs/js/features/embed.js` (behaviour), `docs/js/bridge/embed.js` (`__zellous.helpers.embed`).
