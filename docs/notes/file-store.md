# File store: the second capability for a program an admin runs

Status: **contract written 2026-12-04; wireweave and the page have it. The dialog prints the sharesies v2.0.13 release file command with its sum. A private channel is refused by the shape of its id, 32 hex. Run by clicks against `sharesies store` on 2026-12-04 (`scripts/ship/store-live.mjs`, now against the released file): pair, deposit of a file only the store holds, fetch by a second member, a copy beside a public file, removal.** A held deposit and its release at the computer were run the same day (`--held`). Not seen by clicks yet: sending a file again after its store lost it. The proposal is sharesies `docs/notes/file-store-capability.md` (approved 2026-12-04); this note is what Zellous (wireweave) implements and what `sharesies store` may rely on. Where their note says "provisional", this decides. Builds on [shared files](shared-files.md), [capabilities and grants](capabilities-and-grants.md) and the [policy engine](policy-engine.md); the bot contract is [bots](bots-and-webhooks.md).

## Shape

A store is a program with **its own key, made on the admin's machine**, that keeps the bytes of files shared in the channels its grant names and hands them to members over peer connections. It posts nothing in channels, holds no role and no channel key, and gets no permission bit of its own: members are judged, the store only serves.

## Permission

`cap-host:store`, server wide, held by the owner and the Admin role by default and grantable to a custom role. A grant counts for a channel only while its issuer holds `cap-host:store`, `view` and `upload` there.

## Pairing

1. `--pair <code>`: the code is the terminal pairing code (nonce, admin key, expiry, relays).
2. The program publishes to those relays `storePairing.storePairAnswer({host, name, nonce, user, expiry, id, now})` signed by the store key: kind 30078, tags exactly `d` (the pairing address) and `p` (the admin), plus optionally `r` (= the store key) and `expiration` (= the code's expiry); content exactly `{v: 1, cap: "store", host, name, mac}`; `mac` is HMAC-SHA256 under the code's nonce of `["zellous-store-pair",1,host,name,user,expiry]`.
3. Both sides show six words from the SHA-256 of the same text (`storePairing.storeFingerprint`).
4. The name follows the bot name rule (plain ASCII, nothing reading as staff, no member's name or nickname, judged by looks).

## Grant

Kind 30078, `d` `zellous-store:<server>:<store key>`, tags `s` server, `r` store key, `t` `zellous-store`. Content:

```
{v: 1, cap: "store", name, channels: [ids, 1 to 20], scopes: ["read"] | ["read","deposit"],
 total, perFile, perPerson, deposit: {server, roles: [], users: []}, since, exp, revoked}
```

Sizes are in bytes: `total` at most 2^40, `perFile` 1 to 20 MB, `perPerson` at most `total`'s ceiling; `exp` at most 180 days after `created_at` (default 30; no automatic renewal). Private channels are never listed. Template defaults: total 1 GB, perFile 20 MB, perPerson 100 MB, deposit by everyone who may upload.

## Reading rules (`policy`)

- `state.stores.get(key)` holds the name and, per issuer, the grant that issuer's own latest record gives. A revocation by anyone who may issue, or a server kick of the store key, ends every older grant and later grants of anyone ranking below whoever revoked. A banned store key has no grant. A key that holds a role cannot be made a store.
- `policy.storeGrant(state, key, {issuer, now})`: the live grant, or null. **The program passes the admin who paired it** and acts on nothing else; the app takes the newest live grant of anyone.
- `policy.storeMayServe(state, key, subject, channel, {issuer, now})`: the grant names the channel and the subject has `view` there.
- `policy.storeMayTake(state, key, subject, channel, {issuer, now})`: serves, the grant has `deposit`, names the subject (everyone, a role, or a person), and the subject has `send` and `upload` there.
- The program's own budgets, health rule, quarantine and approval stay its own; a reader cannot check them.

## File records

A shared files record may carry `stores: [store key]` (at most 4, 64 hex) beside `urls`. A record with a store and no public address is listed. Naming a hash opens nothing: the store serves bytes only under records whose author sent them (their rule), so Zellous deposits again whenever a person shares a file again.

## The peer connection

As for a terminal share, with the store key as both session and host: room `roomForHost(store key)`, guest pass and challenge answer (`guestPassFor`, `challengeAnswerFor` with `{session: store, host: store, server, exp}`). Frames are the terminal frames; store messages are frame 10 (`STORE_FRAME`): 4 bytes big endian header length, JSON header, then bytes. Numbers are chosen by the guest.

| From | Message |
| --- | --- |
| store | `welcome {id: 0, channels, deposit: [channels], perFile}` |
| guest | `deposit {id, channel, file, sha256, size}`, answered `accept {id}` or `refused {id, reason}` |
| guest | `body {id}` with at most 16 KB, then `end {id}`, answered `done {id, held}` or `refused` |
| guest | `fetch {id, channel, sha256}`, answered `file {id, size}`, `body`, `end`, or `refused` |
| guest | `abort {id}` |

The app checks the hash and size of everything fetched, as for a public address, and shows a `refused` reason as plain text of at most 200 characters.

## Audit

Kind 4400 under the store key, tag `s`, `{zellous: "audit", v: 1, to: {reader: NIP-44(body)}}`, body `{zellous: "audit", v: 1, type, at, entries?, count?}`: `store-deposit` and `store-delete` with `entries` of `{sha256, size, subject?}` (at most 40), `store-refused` with `count`, `store-started`. At most 6 a minute. Readers take these only from a key that has held a store grant and drop every other field.

## In the app

- Server menu, "File stores": pair, compare the words, choose channels, scopes, budgets and who may deposit, remove.
- Files panel: each file says which stores keep it. "Keep a copy in <store>" on your own files. Before the first deposit: "A store is run by an admin on their own computer. They keep what you deposit, can see that you did, and see your network address." A held deposit reads "waiting for the store's admin". Fetching tries public addresses first, then stores, only after the same two warnings.

## A copy the store lost
- "Send again to <store>" on your own file asks for your copy when neither a public address nor a store gives the bytes. Another file is refused. The copy goes to that store only; the offer to put a copy back on a public file server is shown only for a file that was on one.
- **For sharesies (released defect, 2.0.15 and main c9c36da, `src/store/disk.js` `finish`):** when the index still has a hash and its blob is gone or damaged, a deposit is accepted and answered `done`, and the new bytes are dropped (the entry is returned before the rename). The file can then never be healed by a member. Writing the blob when it is missing or of another size would fix it. Until then Zellous asks the store for the file after sending it again, and when it is not given back says so with the admin's command, `sharesies store add <file>`.

## Checks

| Check | Proves |
| --- | --- |
| `store-pair` | an answer with another field, tag, name or code is refused |
| `store-grant` | only a holder of `cap-host:store`, for channels they may upload to, within bounds; revoke, kick, ban, demotion end it |
| `store-take`, `store-serve` | deposit and fetch rights follow the reading rules above |
| `store-record` | a record with a store and no address is listed, junk keys are dropped |
| `store-live` | by clicks against the real program: pair, deposit, fetch from a second browser, remove, revoke |
