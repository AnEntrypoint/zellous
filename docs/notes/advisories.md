# Advisories

Faults zellous shipped that could have touched a person's data or what they saw, with the window and what to do.

## 2026-12-19: synced settings could be replaced by defaults after a join (fixed)

- **Window:** 2026-12-13 13:36 UTC (wireweave 10190ba live, zellous 1086b22) to the deploy carrying wireweave 3506827 (2026-12-19).
- **What happened:** joining or leaving a server pushed the private settings record (kind 30078, `account:self`, encrypted to the key) at once. A browser that had just loaded with a stored key and joined a server (the public room joins on its own) could push before a slow relay had handed back the synced settings, so the defaults replaced them: status, privacy switches, preferences and the joined list.
- **Who:** someone who opened zellous with a key already stored in that browser, where the relays holding their settings answered more slowly than about 1.2 s.
- **Fix:** a join or leave now reads the newest synced record from every relay first, merges the joined list into it, and sends nothing when the list is unchanged (wireweave 3506827; witness `account-relays` with a slow relay, its red run fails on the old code; unit tests in wireweave `test/membership-sync.test.js`).
- **What to do:** check Settings (status, privacy, preferences) once. Relays keep only the newest record, so a replaced one cannot be brought back from them.
- **Found by:** the daily scheduled run (`account-relays`, 2026-12-19).

## 2026-12-13 to 2026-12-19: an invite link with no key could not be used (fixed)

- **Window:** zellous 7270c72 (2026-12-13) to c9eed31 (2026-12-19).
- **What happened:** a first visit through an invite link showed the join preview over the key choice, so neither could be used. No data was touched.
- **Fix:** the key choice comes first and the invite after it (c9eed31; `identity-import` checks it).
