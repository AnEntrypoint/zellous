# Web forwarding, version one (P0 design note)

Status: **approved 2026-12-03, code held. No forwarding code exists, and none of the red checks below exists.** Dispatcher's decisions: HTTP only in version one (WebSocket after HTTP is witnessed); `full` scope to named people only, never a role; the signer extension risk is accepted and documented here; no public endpoint relay is designed for code. P4 code waits for the owner to decide decision 1 below (the separate domain). Spec: `zellous-platform.md` architecture 6, stage P4. The host side is sharesies `docs/notes/web-forwarding-host.md` (F1 to F20), which I agree with except where listed. Events, handshake, revocation and relay failure: [capabilities and grants](capabilities-and-grants.md).

## Decisions needed before code

1. **Decision 6 cannot be built as written.** A frame without `allow-same-origin` has an opaque origin; a service worker cannot serve it, so a forwarded app cannot load its own scripts, styles or fetches. I agree with the host note: keep the intent (the page can never touch Zellous or another share) by serving the viewer from a **separate registrable domain with a random subdomain per share**, with `allow-same-origin` meaning "same as itself". It needs a static host with wildcard subdomains and TLS, which GitHub Pages does not give: **the owner chooses the domain and host.** Never `anentrypoint.github.io` or a subpath of it.
   - If no wildcard host: one isolated domain, one open share per browser profile, storage wiped on open and close. Weaker: a share left open in another profile window could be read; I would not ship it without your explicit yes.
   - If neither: single self-contained documents in an opaque frame. Most apps will not work.
2. **`full` scope to a role** (host note question 3): I recommend **no**, per named person only, the same rule you set for terminal input.
3. **Signer extensions** (F18) inject into the isolated origin too and cannot be prevented from either side. The risk to accept: a forwarded page can pop the guest's own signer prompt.

## Zellous side shape

```
Zellous page --iframe--> share origin: bootstrap + service worker --iframe--> forwarded app (same share origin)
      ^ one MessagePort: forwarding messages only        |
      +------------- data channel to the host <----------+
```

- The isolated host serves only the bootstrap page and worker, with no secrets and no cookies.
- The forwarded app can script the bootstrap frame, so **the port is treated as held by hostile code**: Zellous accepts only the message schema in the host note, for this one share, under this guest's grant, with the same size and rate caps applied before anything is sent. Nothing arriving on it can call an app action, sign, read storage or open another share.
- Zellous checks `event.origin` equals the share's exact origin when handing over the port, once.
- Required: the Zellous page's Content-Security-Policy limits `frame-src` to the share domain (and what page share needs, which has no `allow-same-origin`). This frame keeps `allow-same-origin`, so without the limit a forwarded app could navigate it to the Zellous origin and have the app run there inside a frame it can reach.
- Required (sharesies attack pass, 2026-12-03): the forwarding host cannot stop a forwarded page navigating its own frame (a meta refresh, a redirect elsewhere, another port on the guest's own machine), so **the framing pages must hold it**, with `frame-src` and `sandbox` together. There are two framing pages. The share origin's bootstrap page frames the app and ships `frame-src 'self'`, so the app frame cannot leave its share origin; it frames the app with a sandbox no wider than the outer one. The Zellous page frames the bootstrap, and its `frame-src` lists the share domain, so the outer frame cannot be sent to a loopback port or to the Zellous origin. Page share frames arbitrary https sites from the same page, so when forwarding is built a `frame-src` on the Zellous page cannot be both narrow and open to them: forwarding needs page share moved behind a framing page of its own, or given up. Today the app page sets no `frame-src` at all.
- Frame: `sandbox="allow-scripts allow-forms allow-same-origin"`, `allow=""`, `referrerpolicy="no-referrer"`; no top navigation, popups, downloads or modals.
- Traffic uses a direct peer data channel, never the voice hub, and not the public demo TURN servers; a guest who cannot connect directly needs a TURN server set in the server rules.
- Version one is HTTP only. WebSocket needs a page-side replacement and doubles the parser surface; add it after HTTP is witnessed. (The host may build its opt-in flag; Zellous will refuse `socket-*` until then.)
- Public internet URLs are not part of this.

## Host decisions folded in (dispatcher, 2026-12-03)

`frame-ancestors` on forwarded responses is `'self'` and the Zellous origin. The host caps in-flight request body memory per share at 32 MiB, streaming with backpressure. The forwarding message encoding the host built is normative; Zellous matches it. A host publishes its own difference list in sharesies `docs/notes/`.

## Relay servers and what the share path needs (2026-12-04)

Measured from this host with a relay-only probe: the public openrelay servers wireweave bundled for data channels granted nothing (`global.relay.metered.ca:80` host lookup error, `:443` allocate error 400, `openrelay.metered.ca:443` no answer in 8 s), as the sharesies host found. They are removed; voice never had one. The default is public STUN only. A person sets up to four relay servers in Settings, Voice & Audio (`turn:` or `turns:` address, user name, password), kept in this browser only, applied to voice and data connections made from then on, and "Check relay" says for each whether it granted a relay or why not (wireweave `src/ice.js`; witness `scripts/ship/turn-settings.mjs` against a local responder, `turn-responder.mjs`, which grants an address and relays nothing, so no traffic through a relay is witnessed).

What a share needs: a guest and host that cannot connect directly need a relay that at least one of them can use. The line above ("set in the server rules") is not built, and a password in the public server rules would be readable by anyone. Until a host can hand a guest short-lived relay credentials inside the encrypted signalling, each side configures its own.

**Digest of wireweave.** Zellous has no npm dependency on it. The app loads one commit from the CDN and the import map carries a sha384 for every module reached from its entry by static import (`pin.mjs`, `wireweaveClosure`), which the browser enforces. Scripts loaded by address (the audio worklets) are not covered by an import map and rest on the commit address.

## Flows

Sharer: channel menu "Share a local web page", browser-started pairing as in the capabilities note, port and label shown, a confirm naming what a grant gives ("what the app gives someone on your computer"), grant read to people or a role, full to people. Guest: share card, then an interstitial on every first open naming the sharer (from the signature), label, expiry, "this is not Zellous, never type a password or key here", report button. While open: sharer name, close and report stay outside the frame.

## Where I differ from the host note

| Host note | This note |
| --- | --- |
| `full` may target a role with a prompt per person | named people only (decision 2) |
| WebSocket in version one, opt in | Zellous ships HTTP first |
| `d=grant|<server>|<channel>|<grantee>` | session keyed `zellous-grant:` as in the capabilities note; a terminal and a forward must not replace each other |
| Request paths audited for admins | agreed: encrypted audit, view-audit holders and sharer only, batched, at most one event per 10 s |

## Threat model: the required topics

| Topic | Who abuses, how | What stops it | What is left |
| --- | --- | --- | --- |
| SSRF | guest aims the host elsewhere, or a redirect does | host: fixed literal loopback address and port, no destination field, redirects never followed; Zellous sends only origin form paths | the app's own fetch features |
| Cookie and origin isolation | forwarded page reads Zellous storage or another share; guests share app sessions | separate per-share origin; host keeps a cookie jar per guest, `Set-Cookie` never reaches a browser | depends on decision 1; page scripts that expect cookies break |
| Phishing | page imitates Zellous, asks for the nsec | interstitial, permanent outer label, no popups or top navigation, Zellous never asks for a key in a share | a guest who types it anyway; signer extension prompts |
| Bandwidth abuse | guest floods the host; host floods guests; huge or endless responses | host caps table; Zellous applies matching caps per share and per tab, pauses on backpressure, close always works | load within caps; metered guests, who see a size counter |
| Illegal content reports | a member shares unlawful material | member only, named sharer, report files kind 1984 with `s` and `r` and the label, never the content; report queue for staff; any admin ends the share; that person's `cap-host` removable | no inspection; what was viewed cannot be recalled; Zellous hosts and stores none of it |
| Public Nostr relays | share events spam relays, or strangers probe from them | signed events from `cap-host` holders only are rendered; one live share per person per channel; grant renewal every 5 min; no content, paths or bytes on relays | grant metadata is public |
| Public endpoint relay (later stage, **not designed for code**) | anonymous visitors, malware and phishing hosting, takedown demands | required before any of it: authenticated sharer only, no anonymous hosting, per-account and global caps, abuse contact and takedown within a stated time, access logs with a stated retention, blocklist, interstitial on every first visit, an owner who accepts being the operator | legal exposure of whoever runs it: **owner decision** |

## Revocation and relay failure

As in the host note and the capabilities note: host panic immediate; admin revoke, ban, timeout, demotion within 5 s, in-flight requests aborted; expiry at the deadline; relay quorum lost: `full` falls to `read` at 60 s, closed at 120 s. Zellous removes the frame and wipes the share origin's storage when the share ends or the guest closes it; if the tab is killed first, the wipe runs at the next visit to the bootstrap page, and a per-share random subdomain is never reused.

## Abuse cases and red checks (Zellous side)

The host's F1 to F20 stay in sharesies. These need a real local web server, the host from a pinned commit, a second origin on this host standing for the share domain, and a browser from the first screen.

| # | Abuse | What stops it | Red check: remove, then observe |
| --- | --- | --- | --- |
| W1 | Forwarded page reads Zellous storage or the key | separate origin | `web-origin`: serve the share from the app origin; the page reads `localStorage` |
| W2 | Page drives the app through the port | schema only handling | `web-port`: a crafted message triggers anything but a forwarded request |
| W3 | Share A reads share B | per-share origin and wipe | `web-cross` |
| W4 | Page leaves the frame, opens popups or downloads | sandbox | `web-sandbox` |
| W5 | Load without warning, or via a direct link | interstitial is the only path that creates the port | `web-warning`: opening the share origin alone shows content |
| W6 | Page reaches a second server or the internet | CSP and worker same origin rule | `web-egress` |
| W7 | Access survives revoke, ban, expiry or lost quorum | engine, health, abort | `web-revoke`: a streaming response continues |
| W8 | Report or admin end does nothing | report queue, ranked block | `web-takedown` |
| W9 | Flood or endless response freezes Zellous | caps and backpressure in the page | `web-flood` |
| W10 | A share card lures from someone without the right | delegation and `cap-host` check | `web-card` |
| W11 | Storage persists after the share | wipe | `web-wipe` |
| W12 | Forwarded page navigates its own frame: meta refresh, redirect off the share, another local port | `frame-src` of both framing pages, sandbox | `web-self-navigate`: with the bootstrap's `frame-src` removed, a second local server's page appears inside the share frame |

## Related defect in today's page share (fixed 2026-12-03)

`share-web` embeds any https address, published by any author to the channel's page-share tag, in a frame with `allow-scripts allow-same-origin`. For another site that is ordinary framing. For an address on the Zellous origin itself (any page under `anentrypoint.github.io`) the frame can reach Zellous storage, including a stored key. Fixed: the app's own host is refused when sharing and when rendering; the share frame no longer has `allow-same-origin`, because a page on another site can navigate its frame to the app origin after the address check (reproduced: it read the stored key); and only shares from people in the voice room who are not banned, timed out or muted there count. Witness: `scripts/ship/page-share.mjs`. The forwarding frame above keeps `allow-same-origin`, so it needs the app's Content-Security-Policy to limit `frame-src` to the share domain, which also stops that frame navigating to the app origin.

## Evaluation: path-based forwarding on the existing origin (2026-12-13)

Question (queue 2d): can a forwarded page be served from a path under the existing origin, `anentrypoint.github.io/zellous/...`, with no hosted domain? **No. Rejected; no code.**

Measured in headless Chromium, the real origin served through a route (no file deployed; the throwaway value only, nothing printed but the booleans):

| Frame | Sandbox | Reads the Zellous `localStorage` key (`zn_sk`) |
| --- | --- | --- |
| Path under the app's origin | `allow-scripts allow-same-origin` | **yes** |
| Opaque origin | `allow-scripts` | no (SecurityError) |

- A forwarded app with `allow-same-origin` on this origin is the same origin as the app. It reads the signing key (the owner's identity), the relay settings and every other stored value. The isolation rule in decision 6 cannot hold here, and no framing header or CSP fixes it, because the frame is the page's own origin.
- A frame without `allow-same-origin` is isolated, but it has an opaque origin: it cannot keep storage and a service worker cannot serve it, so a forwarded app cannot load its own scripts or fetch its own paths (decision 6, bullet 3).

So a path under the existing origin is not an option at any setting. What remains, in the owner's hands:

1. **A separate registrable domain** with a random subdomain per share (decision 1, the only route that keeps a forwarded app's own scripts and storage). It needs a domain and a host with wildcard subdomains and TLS. **Owner decision; P4 code waits for it.**
2. **One isolated domain, one open share per browser profile**, storage wiped on open and close (decision 1, middle bullet). Weaker; not shipped without the owner's explicit yes.
3. **Single self-contained documents in an opaque frame**: no storage, no own resources. Works for small pages only.

Recommendation: keep P4 code held. Nothing is built from this evaluation; the choice between 1, 2 and 3 is the owner's.
