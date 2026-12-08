# Moderation appeals: a design note

Status: approved, built 2026-12-08 (wireweave `src/appeals.js`, zellous `features/appeals.js` and `modules/appeals`, witness `appeals.mjs`). Two new records on relays (kind 30078); older clients and the Discord bridge ignore them.

## What a person gets
- Whoever is banned or timed out sees, where the composer says so, **Appeal**. One dialog: up to 600 characters of text, and who will be able to read it. After sending: "Sent. You can appeal this once."; later the answer and the staff note.
- Staff see **Appeals** beside the report queue: who, which action, by whom, when, the text, the history of that member in the audit log. **Accept and lift** or **Decline**, each with an optional note of 300 characters.

## Records
| Record | Address | Signed by | Content |
| --- | --- | --- | --- |
| appeal | `zellous-appeal:<server>:<action event id>`, tags `s`, `t` `zellous-appeal:<server>` | the person acted on | `{"v":1,"boxes":{<staff key>: NIP-44 of the text}}`, at most 8 readers: the one who acted, the owner, then holders of the same power by role order |
| answer | `zellous-appeal-answer:<server>:<action event id>`, same tags | a holder of the power the action needs, ranking above the person | `{"v":1,"answer":"accepted"|"declined","upTo":<time>,"box":NIP-44 of the note to the person}` |

- An appeal counts only if the named action exists, is a ban or timeout, targets its signer and is still in force.
- **Once:** one address per action. After an answer, later versions of the appeal are ignored (`upTo`, as report resolutions do). Before an answer the person may correct the text; the queue shows one entry. A new ban is a new action and may be appealed once.
- Accepting publishes the ordinary unban or timeout lift, then the answer. Both go to the audit log (new audit type `appeal-answered`, readable as today).
- Remote and extension signers: up to 8 encryption prompts to send; the dialog says how many first.

## What others learn
That this person appealed this action, to which keys, when, and the answer (accepted shows anyway by the lift). Not the text and not the note.

## Threat model and abuse cases
| Case | Answer |
| --- | --- |
| Someone not banned floods the queue | ignored: no action targets them |
| A banned person floods | one entry per action; rewrites replace; the queue reads at most one per action, 100 per server |
| Sockpuppets | each must first be banned by staff |
| Insults or a bait link in the text | plain text, no links made, no previews, shown collapsed after the first line |
| A moderator answers the appeal against themselves | allowed only if they still hold the power; the queue shows who acted and who answered; the audit keeps both |
| A lower moderator lifts a higher one's ban | the policy engine's rank rule, unchanged |
| A forged answer | judged like any moderation record; without authority it is ignored |
| Staff set changes after sending | new staff cannot read the text; the queue says "sent before you could read it" |

## Red checks
A1 a banned member appeals by clicks and staff see the text; a relay holds no readable text. A2 an appeal from someone not acted on does not appear. A3 after an answer a second version does not reappear. A4 accept lifts the ban and the member can post; decline changes nothing but the answer. A5 an answer signed without the power is ignored. A6 a member without moderation powers sees no queue and cannot read a box. A7 both actions are in the audit log.

## Decisions asked
1. Build as above. 2. Text sealed to staff (not public). 3. One appeal per action, correctable until answered.
