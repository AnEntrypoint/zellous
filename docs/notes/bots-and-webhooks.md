# Bots and incoming webhooks (P5 design note, first capability type)

Status: **approved on 2026-12-04, all three decisions as recommended. The wireweave rules and the app half exist: server menu, "Bots" (witnesses `scripts/ship/bot-vectors.mjs`, `bots-page.mjs`). The program is `sharesies bot` (sharesies v2.0.13): the dialog prints the command that runs that release's package file, with its sum, a line that checks it first and the repository form, and `scripts/ship/bot-real.mjs` runs that command as printed and clicks the whole path against it.** Spec: `zellous-platform.md` P5. Builds on [capabilities and grants](capabilities-and-grants.md) and the [policy engine](policy-engine.md). Shared files and boards follow on the same framework with their own notes.

## Shape

Zellous has no server, so nothing of ours can receive an HTTP call. A bot is **a program the admin runs** (`sharesies bot`, or any program using wireweave) with **its own key, made on that machine**. An incoming webhook is that program listening on an address the admin chooses and turning an accepted call into a post signed by the bot key. Making the address reachable from outside (a tunnel, a public machine) is the admin's choice and risk; the program listens on loopback unless told otherwise.

## Grant

Pairing as for terminals: the browser shows a code, the program answers with its key and the name it asks for, the six words are compared, and the admin signs. The result is a grant, kind 30078 d `zellous-bot:<server>:<bot key>`, tags `s`, `r`, `t` = `zellous-bot`: `{v, cap: "bot", name, channels: [ids], scopes: ["post"], perMinute, since, exp, past, bridge, nonce, revoked}`. `past` keeps the windows of the issuer's earlier grants, so a renewal after a lapse keeps what was posted then and not the gap. The program answers a grant with its own record at the same d, `{v: 1, cap: "bot"}`, signed by the bot key: from then on nothing anybody else does makes that key an ordinary member.

- A revocation or a kick ends every older grant, and holds against later grants by anyone ranking below whoever revoked.
- A bot's reach is its grant: it needs no admission under join screening or proof of work, channel overrides neither widen nor close it (bans, time outs and mutes apply), and the engine gives it `view` and `send` only, whatever role it is given. It is never given a private channel key.
- The per minute limit is counted in each channel.
- A bot name is plain ASCII letters, numbers, spaces, dots, dashes and underscores, nothing reading as staff and no member's name, server nickname included. Both are judged by what the name looks like (wireweave `src/skeleton.js`: case, accents, other scripts, hidden characters, digits for letters, `rn` for `m`, `vv` for `w`), the same comparison the nickname warning uses; check `bot-lookalike`. It is a list of likenesses, not every one: the label is what says it is a bot.
- A record from someone who is not staff marks nobody. A person who holds a role cannot be turned into a bot by anyone else.

- Who may issue: owner, or a holder of `cap-host:bot` (admins by default) for channels they may post in themselves.
- Scoped: only the named channels; only `post`. No mentions of everyone or roles, no reactions, uploads, edits of others, deletions, invites or moderation. Each later scope is its own reviewed change.
- Expiring: default 30 days, at most 180. No automatic renewal.
- Revocable: server menu, "Bots": revoke, or any admin's kick. Banning the bot key works as for anyone.
- Rate limited: `perMinute` (default 10, at most 60) as a **reading rule** like slowmode, counted by `created_at`, so every honest app hides the excess whatever the program does; the program refuses callers above it as well.

## Every post is labelled a bot

The label comes from the grants, never from the message: a key that has **ever** held a bot grant in this server is shown as "BOT <name the grant gave>", with who issued it on the card. Outside a live grant (before, after expiry, after revocation, other channels) its posts are hidden, so a bot cannot come back as an ordinary member by letting the grant lapse. A bot key cannot be given a role or be the owner. The name cannot be set to a member's name or to anything that reads as staff ("admin", "moderator", the owner's name), and the label is drawn outside the name text.

## The webhook

- Each webhook has a random 32 byte token in its address and, optionally, an HMAC-SHA256 signature header over the body (the GitHub form). The token is shown once on the admin's machine and stored there only; **it is never in a relay event, a log or the browser.**
- Accepts `POST` with JSON `{text}` (and a GitHub push or issue payload, rendered by a fixed template), at most 16 KB in, 4000 characters out. Text is posted as text: no HTML, no images fetched by the program, no template that evaluates anything.
- The program makes no outbound request because of a call (no link previews, no fetching of URLs in the payload).
- A wrong token or signature gets 404 and counts against the address; five a minute per source, then silence.
- A retry with the same delivery id within an hour posts once.

## Contract for the program (`sharesies bot`)

Everything below is in wireweave (`botPairing`, `policy`, `chat`); `scripts/ship/bot-vectors.mjs` is the executable form of the rules.

1. **Key.** One key per bot, made on this machine, stored readable by its owner only. Never the admin's key.
2. **Pairing.** `--pair <code>`: the code is the terminal pairing code (nonce, admin key, expiry, relays). Publish to those relays the event of `botPairing.botPairAnswer({host, name, nonce, user, expiry, id, now})`, signed by the bot key, and print `botPairing.botFingerprint({host, name}, user, expiry, words)` with the same word list as for terminals. The answer's content is exactly `v, cap, host, name, mac` and its tags exactly `d, p`: the app refuses an answer that carries anything else.
3. **Waiting for the grant.** Subscribe to `{kinds: [30078], '#r': [bot key], '#t': ['zellous-bot']}`. A grant names the server in its `s` tag. Resolve that server with `policy.filters` and `policy.resolve`, and act only on `state.bots.get(bot key)` and `policy.botAllows(state, key, channel, now in seconds)`; never on the record alone. Do not print or accept a grant whose issuer is not the admin who paired.
4. **Declaration.** Before the first post publish `policy.botDeclaration({server, bot, now})`, signed by the bot key.
5. **Posting.** `chat.sendTo(server, channel, text)` (kind 42). Before each post: `botAllows`, and at most `perMinute` in any 60 seconds per channel; refuse the caller above it. Policy relays unreadable: refuse the caller.
6. **Audit.** Kind 4400, tag `s`, content `{zellous: "audit", v: 1, to: {reader: NIP-44(body)}}` for the owner and holders of `view-audit` (at most 32), body `{zellous: "audit", v: 1, type, at, count?}` with type `bot-started`, `bot-stopped`, `bot-refused` or `bot-limited`; at most 6 a minute. Readers drop every other field.
7. **Webhook token.** 32 random bytes, shown once on the terminal, stored beside the key. It is never in a relay event, a log line, the browser, a report or an error message; logs name the webhook by a label. **Rotation is local**: `sharesies bot rotate <label>` writes a new token, shows it once, and the old address answers 404 at once. No pairing, no grant change, no relay event.
8. **Requests.** As in "The webhook" above: constant time comparison, optional HMAC-SHA256 signature, 16 KB in, 4000 characters out as text, 404 for a wrong token or signature and five a minute per source then silence, a delivery id posts once per hour, no outbound request because of a call, nothing evaluated.
9. **Revocation.** On a grant that no longer allows (revoked, expired, kicked, issuer no longer allowed) stop posting within one policy update and answer callers 404.

Checks the program owes, each red without its safeguard: `bot-token` (guessing, comparison, source limit), `bot-token-never` (every relay event, log line and file written other than the key file, searched for the token after a run with a rotation), `bot-rotate` (old token dead at once, the grant record unchanged, no new pairing), `bot-revoked`, `bot-rate`, `bot-ssrf`, `bot-markup`, `bot-replay`.

## Audit

Grant, change, revocation and expiry are policy events and appear in the audit viewer with who did it. The program writes kind 4400 entries (start, stop, calls refused, rate limit hit, at most 6 a minute), readable by the owner and holders of `view-audit`, never the payload or the token.

## Threat model

| Who | Abuse | What stops it | Red check |
| --- | --- | --- | --- |
| Anyone with the address but no token, or a guessed token | post as the bot | 32 byte token, constant time compare, source limit | `bot-token` |
| Anyone who got the token | flood the channel | per minute reading rule and the program's limit; revoke | `bot-flood` |
| The same | phish with a bot that looks like staff | label from the grant, reserved names, no everyone mentions | `bot-label`, `bot-name` |
| Modified bot program, or stolen bot key | post elsewhere, after expiry, after revocation, faster | reading rules in every honest app | `bot-scope`, `bot-expired`, `bot-revoked`, `bot-rate` |
| Moderator or member | issue a bot, or one for a channel they cannot post in | `cap-host:bot` and their own send right, checked by readers | `bot-issue` |
| Demoted or banned issuer | their bots live on | a grant stands only while its issuer still may issue it | `bot-issuer` |
| Payload sender | make the program fetch internal addresses, run code, or inject markup | no outbound requests, no evaluation, text only | `bot-ssrf`, `bot-markup` |
| Replayed delivery | double posts | delivery id memory and signature | `bot-replay` |
| Relay withholding the revocation | a revoked bot keeps appearing | merged reads across the policy relays; health rule: when unhealthy, bot posts newer than the last good read are held back | `bot-health` |

Left over: a modified app shows whatever it likes; the bot key's posts are public events; whoever controls the admin's machine controls the bot until revoked; the webhook's reachability and TLS are the admin's. The bridge carries bot posts to Discord only if the channel is bridged **and** the grant says `bridge: true` (off by default), still labelled.

## Build order

1. Done: wireweave grants, pairing, reading rules and vectors (`bot-vectors.mjs`, with `--red`).
2. Done: the Bots dialog (pair, grant, remove), the label on posts and on the card, "(bot)" wherever else a name is shown, audit entries.
3. The program, with the sharesies peer (its repository, its review).

## Decisions (approved as recommended, 2026-12-04)

1. The program lives in sharesies as `sharesies bot` (recommended: same pairing, same host machine) rather than a new package.
2. Hidden, not merely unlabelled, outside a grant (recommended).
3. Bridging off by default (recommended).
