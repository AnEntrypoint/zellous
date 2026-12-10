# Server export and templates: a design note

Status: built 2026-12-10 (wireweave `src/server-export.js`, zellous `docs/js/features/server-files.js`; Edit server has the backup and template buttons, Create a server has "Start from a template file"). No new event kind and no changed format on relays; two new local file formats.

Where the build differs from the text below: the role overview before creating lists each role's permissions as text, not the `roleMatrix` table; a template also carries the server's pages (title and body), which are where rules are written; threads, private and bridged channels are left out of a template; only the owner sees the buttons, since only the owner has the Edit server dialog.

## Three needs, two files
| Need | File | Holds |
| --- | --- | --- |
| Back up a server's settings, and recover when relays lose records | **backup** | the signed events themselves: server definition, channel list, roles, role members, channel overrides, rules, automod, admission records, bans and timeouts, bot and store grants, pages, the current threads' records |
| Set up a second server the same way | **template** | no events and no keys: name of the shape, categories, channels (name, type, topic, slow mode, age mark), roles (name, colour, order, permissions), channel overrides by role, rules text, automod words and actions, verification level |

Neither holds messages, files, direct messages, private channels or their keys, anyone's secret key, invite codes, or webhook addresses. The server page says that before saving.

## Backup and restore
- Saving: **Server settings → Backup → Save a backup**: reads what the relays hold now, keeps the newest event per address, verifies every signature, writes one JSON file with the server id and the date. The owner and holders of manage-server may save. The file lists who is banned and who holds which role: the page says to keep it like a membership list.
- Restoring publishes the same signed events again; nothing is re-signed, so authority is judged by the policy engine exactly as before.
- Before publishing, the page asks the relays again and **drops every event for which any relay holds a newer one at the same address**, and shows what would be published, grouped, with the file's date.
- Limit, stated on the page: a record that every relay lost cannot be compared, so a restore can bring back a grant or a ban that was withdrawn after the file was saved. Restore of role grants and members is a separate tick, off.
- A server its owner deleted stays deleted: relays honouring the deletion refuse, and the page does not try.

## Template
- **Create a server → From a template file.** The page shows channels, roles and the role overview with its warnings (`roleMatrix`) before anything is signed; the person creating the server signs every record as its owner.
- A template can name no person. Roles arrive with no members. The built-in bridge role is never filled from a file.
- Unknown fields and unknown permission names are refused, not skipped silently. Size limit 200 KB, 200 channels, 50 roles.

## Threat model and abuse cases
| Case | Answer |
| --- | --- |
| A template from a stranger gives everyone moderation powers | the overview with warnings is shown first; powers beyond the defaults for everyone are listed and must be ticked |
| A template carries markup or a script in a name or the rules | text only, the same limits and escaping as the dialogs |
| A former admin restores an old backup to get a role back | restoring needs no special right (the events are public already); the policy engine still requires that the signer holds authority now for what they signed, and newer records win where any relay has them. The residual case is the limit above |
| A tampered backup | every event is verified; one bad signature refuses the file |
| A backup of another server | the server id must match |
| Flooding relays by restoring | published at the app's normal pace with progress and stop |

## Red checks
X1 a backup restored to empty relays gives a second browser the same channels, roles, permissions, rules and bans. X2 an event older than one a relay holds is not published. X3 a changed byte refuses the file. X4 the file holds no secret key, no private channel key, no invite code, no webhook address. X5 a template makes a second server with the same channels, roles and overrides, signed only by its new owner, with no member of the first. X6 a template granting a moderation power to everyone is not applied without the tick. X7 an unknown permission name refuses the template.

## Decisions asked
1. Build both files as above. 2. Restore of role members and grants off by default. 3. Holders of manage-server may save a backup (not only the owner).
