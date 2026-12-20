# Zellous

<a href="media/zellous-demo.mp4"><img src="media/zellous-demo.gif" alt="Zellous demo: a live voice room, a first visit with no sign-up form, text chat, and four people in a voice room" width="100%"></a>

<sub>Recorded on a local test relay with demo accounts; the live app works the same way over public relays.</sub>

Serverless voice and chat over public Nostr relays. No backend required.

**Live app:** https://anentrypoint.github.io/zellous/nostr-chat/

## Features

- Voice channels — click to join, click again to leave (WebRTC mesh, one relay hub elected by agreement among peers at 3+ peers)
- Text chat via Nostr events, with reply/delete, markdown, mentions, and link/code-block rendering
- Server/community management with invite links (`?room=<serverId>`)
- Right-click server icons for context menu (Copy Invite Link, Edit, Leave, Delete)
- Join preview modal when opening an invite URL
- Mobile-responsive layout, keyboard navigation, and WCAG AA color contrast
- Opus audio codec, push-to-talk and VAD modes, webcam support
- Role management — Owner/Admin/Mod badges in member list and voice tiles
- Admin-only server announcements and kick-from-voice
- Command palette (Ctrl/Cmd+K), emoji picker, thread panel, per-server pages

## Soundboard and radio

Voice rooms have a soundboard: upload short clips, name and reorder them, choose who may play each one, and play them for everyone in the room (and on Discord when the room is bridged). Clips are limited to 15 seconds and 1 MB, with a per-person cooldown and a room cap, moderators can mute a member's sounds, and a board can be exported and imported. Admins can give each voice channel its own radio station that the Discord bridge plays into that channel (the bridge operator installs ffmpeg). The full guide, including what each refusal looks like, is in [docs/notes/soundboard.md](docs/notes/soundboard.md).

## Usage

Open the app and connect with:
- A Nostr browser extension (NIP-07) — the extension holds your key; this app never sees it. The safest option; the trade-offs of each signer are in [docs/notes/nsec-signer-nip07.md](docs/notes/nsec-signer-nip07.md).
- A private key (`nsec1...`)
- Generate a new ephemeral key

If you generate or import a key directly (not via extension), it is stored as
plaintext in your browser's `localStorage`, unencrypted, with no passphrase.
**This is the only copy of your identity.** There is deliberately no backend
and no account here — "your keys are your identity" means clearing site
data, switching browsers or devices, or losing the device is permanent,
unrecoverable identity loss with no password-reset path even conceptually
possible. **Back up your key** (Settings → Account → "Back up key") before
you rely on this identity for anything, and treat it like a password: any
XSS bug in this app or a compromised dependency could read it directly.
Switching to extension auth clears any locally-stored key from this app's
storage, so the two mechanisms don't silently compete for which identity
you're posting as after a later page reload.

You can protect that key with a passphrase (Settings, Key & Security, Passphrase): it is then stored only as an NIP-49 `ncryptsec1…` string (scrypt plus XChaCha20-Poly1305), any other identity stored in this browser is encrypted with it, and the page asks for the passphrase each time it opens (you can read without unlocking; posting, voice and sync need the key). It is opt-in: the first-run key is minted without asking anything so you can look around, and a passphrase chosen later cannot be recovered if forgotten, so the choice stays yours. `Remove passphrase` stores the key plainly again.

Current pins (written by `scripts/ship/pin.mjs` from the app page): wireweave `a275d2d806f433fcfc69501cba4b977b89e4ea8e`, design `35b9cc778a352fa69a14d6dc0fffe51bedc1e153`.

## Trust model

This is a static client with no backend by design — that has real
tradeoffs, disclosed here rather than left implicit:

- **No relay-side moderation.** Public rooms sit on open, unauthenticated
  NIP-28 relays; anyone can post anything, and "private" servers still ride
  on those same public relays — actual access control depends entirely on
  relay-side configuration this client cannot enforce or guarantee.
- **"Delete" is a request, not a guarantee.** It publishes a NIP-09 kind:5
  deletion event; relays are not obligated to honor it, and other clients
  may already have cached the original message.
- **Rate-limiting is client-side only** (chat.js enforces a 5-messages/10s
  cap on the composer this UI drives) — it slows down accidental flooding
  through this app's own send path, not a hostile client that bypasses this
  UI and publishes directly against the relay's own event-rate limits.
- **The protocol layer and UI kit are loaded live from jsdelivr's GitHub CDN,
  with no vendored copy and no submodule.** wireweave is pinned to a commit
  (`cdn.jsdelivr.net/gh/AnEntrypoint/wireweave@<sha>`),
  so a wireweave push does not change this app until the pin is bumped. The UI kit
  (`cdn.jsdelivr.net/gh/AnEntrypoint/design@<sha>`) is pinned the same way, in the app page,
  the landing page and the landing build, each with a subresource integrity hash, so a
  design push changes this app only when `scripts/ship/ship.sh` bumps the pin. The UI kit's own runtime code
  separately fetches syntax-highlighting libs (prismjs) from cdn.jsdelivr.net.
  nostr-tools 2.25.2 is vendored at `docs/vendor/nostr-tools` and checked against a
  SHA-256 manifest (`node scripts/ship/vendor-manifest.mjs`). The pinned design bundle and the files of wireweave `src/index.js`
  carry integrity hashes (`scripts/ship/pin.mjs`), enforced by Chromium for module fetches. Files a worker loads
  (`lane-worker.js` imports), the Google Fonts stylesheet and the prismjs scripts carry none, so a
  compromise of those remains a real risk.
- **No operational visibility.** There is no backend to log to, monitor, or
  run incident response from — if something breaks or is abused, this
  client has no built-in way to detect or report it.

## Local Development

The app under `docs/` is static and is copied verbatim into the deployed site; only the marketing landing is built (`flatspace` renders `site/` into `dist/` on deploy). `npm run dev` serves it with the correct MIME types for `.js`/`.mjs` module scripts:

```bash
npm run dev
```

Visit `http://127.0.0.1:5175/nostr-chat/`. `npm run dev:local` also serves the sibling `design` and `wireweave` checkouts. See `AGENTS.md` for the live-run verification method (the gm `crawl` verb with `engine=cdp`) used when making changes.

### Testing voice/signaling locally

There is nothing extra to run — voice and signaling both work against `npx serve docs` exactly as they do on the deployed site, with no local relay or signaling server of any kind:

- **Signaling** goes over the same public Nostr relays the deployed app uses (kind 30078 events) — there is no local relay to stand up.
- **Voice** is native browser WebRTC. On the same machine/LAN, no STUN/TURN is needed at all (see Architecture above); across networks, the browser's default public STUN is used automatically.

To actually exercise a voice/signaling session locally:
1. Serve `docs/` (as above) and open two browser tabs/windows to the same `nostr-chat/` URL (an incognito/private window for the second one keeps it a separate identity, since keys persist in `localStorage`).
2. Join the same voice channel from both. They negotiate a real WebRTC connection through the same relays the deployed app uses — no additional local infrastructure, environment variable, or flag is required.
3. To test the 3+-peer SFU hub election path, open a third tab the same way.

## Architecture

Static site — `docs/` directory served via GitHub Pages. Full details (including the SDK consumption model) live in `AGENTS.md`; short version:

- `docs/nostr-chat/index.html` — app entry point
- `docs/js/` — first-party client modules: feature logic (chat, voice, auth, files, queue, ...) plus `wireweave-bridge.js`, which wires the protocol layer to `window.*` globals, and `nostr-adapter.js`, which adapts app state to the UI layer
- `docs/js/state.js` — shared Preact-signals state module
- The real Nostr/voice protocol implementation (events, relay pool, auth, channels, roles, voice signaling) lives in the `wireweave` package, loaded live from `https://cdn.jsdelivr.net/gh/AnEntrypoint/wireweave@<sha>/src/index.js` (a pinned commit; see `AGENTS.md`) — no local vendored copy
- The entire chat/community UI (`mountCommunityApp`) is owned by the `anentrypoint-design` SDK and loaded live from jsdelivr's GitHub CDN at a pinned commit with integrity hashes (`https://cdn.jsdelivr.net/gh/AnEntrypoint/design@<sha>/dist/247420.{js,css}`) — there is no local vendored copy or bespoke UI code in this repo

Voice uses native WebRTC with Nostr kind 30078 events as the signaling channel. No server, no STUN/TURN required for LAN; uses default browser STUN for WAN. Hub election by agreement, failover and relay forwarding live in `wireweave`'s `voice.js`.

**Voice topology tradeoffs, disclosed plainly:** above 2 peers, one participant's own browser is elected "hub" (the peers agree on it from the hub each of them already claims, then the highest measured uplink, then the highest pubkey) and relays everyone else's audio — that peer absorbs disproportionate bandwidth/CPU, and closing its tab or a poor connection degrades the whole room. WebRTC's DTLS-SRTP transport encryption means the hub peer necessarily has access to decrypted audio for everyone it relays (there is no end-to-end encryption layered on top of transport encryption) — this is an inherent property of client-side SFU relay, not a bug. No relay (TURN) server is bundled, so users behind symmetric NAT or restrictive corporate or campus firewalls may be unable to connect until they set one in Settings, Voice & Audio, and check it there.

## Browser Support

Voice uses standard `RTCPeerConnection` + `getUserMedia` (Opus is negotiated
automatically as part of WebRTC, not via the WebCodecs API this repo does
not currently use) — supported in current Chrome/Chromium, Firefox, and
Safari. Push-to-talk's held-buffer queue feature additionally uses
`MediaRecorder`; its Opus-in-WebM/OGG container support has historically
had gaps in Safari specifically, so PTT's queued-segment playback may
degrade there even though live voice itself works.

## License

MIT

