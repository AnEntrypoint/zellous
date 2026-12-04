import { createRequire } from 'node:module';
import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

if (process.argv.includes('--red')) {
  const cases = [
    ['audit-write', 'with moderation writing no entry, the log is empty of the time-out', [['/src/bans.js', "this.audit?.record(serverId, 'timeout', { subject: pubkey, minutes });", '']]],
    ['audit-secret', 'with entries written in the clear, a relay reader sees who was timed out', [['/src/audit.js', 'for (const reader of this.readers(serverId)) to[reader] = await this._seal(reader, JSON.stringify(body));', 'for (const reader of this.readers(serverId)) to[reader] = JSON.stringify(body);']]],
    ['audit-forge', 'with every author believed, a stranger writes the log', [['/src/audit.js', "const standing = sharer || holds ? 'holds' : state.members.has(event.pubkey) ? 'lapsed' : 'none';", "const standing = 'holds';"]]],
    ['audit-gate', 'with the menu offered to anyone, a member opens the log', [['/features/audit-view.js', "export const mayReadAudit = (serverId) => wire().roles.policy.decide(serverId, wire().auth.pubkey, 'view-audit').allow;", 'export const mayReadAudit = () => true;']]],
  ];
  let all = true;
  for (const [expect, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page) }, expect }) && all;
  console.log(all ? 'AUDIT_RED_OK' : 'AUDIT_RED_FAIL');
  process.exit(all ? 0 : 1);
}

const { generateSecretKey, getPublicKey, finalizeEvent, nip44 } = createRequire(new URL('../../../wireweave/package.json', import.meta.url))('nostr-tools');
const stranger = generateSecretKey();
let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Ledger');
  const ids = await rig.channelOf(owner);
  const member = await rig.joinServer(ids.server);
  const memberKey = (await rig.channelOf(member)).pubkey;
  const row = (page, text) => page.locator('.ds-g3-msg', { hasText: text }).first();
  const menu = (page, label) => page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) });
  const serverMenu = async (page) => { await page.keyboard.press('Escape'); await page.locator('.ca-rail-servers a[aria-label="Ledger"]').first().click({ button: 'right' }); await page.locator('.ds-ep-ctxmenu').first().waitFor({ timeout: 8000 }); };
  await wait(1100);
  await member.locator('.ds-g3-comp textarea').fill('words to remove');
  await member.keyboard.press('Enter');
  await row(owner, 'words to remove').waitFor({ timeout: 20000 });

  at = 'delete';
  await row(owner, 'words to remove').hover();
  await row(owner, 'words to remove').locator('.ds-g3-bar [title="More"]').click();
  await owner.locator('.ds-g3-mmenu [role=menuitem]', { hasText: 'Delete Message' }).click();
  await owner.locator('[role=alertdialog] button', { hasText: /^Delete$/ }).click({ timeout: 4000 }).catch(() => {});
  await eventually(async () => (await row(member, 'words to remove').count()) === 0, 30000);

  at = 'timeout';
  await wait(1100);
  await member.locator('.ds-g3-comp textarea').fill('second words');
  await member.keyboard.press('Enter');
  await row(owner, 'second words').waitFor({ timeout: 20000 });
  await row(owner, 'second words').locator('.ds-g3-who').first().click({ button: 'right' });
  await menu(owner, 'Timeout').click();
  await menu(owner, '10 minutes').click();
  await owner.locator('[role=alertdialog] button', { hasText: /^Timeout$/ }).click();
  await wait(3000);

  at = 'forge';
  const body = JSON.stringify({ zellous: 'audit', v: 1, type: 'ban', at: Math.floor(Date.now() / 1000), subject: memberKey, detail: 'forged entry' });
  const forged = finalizeEvent({ kind: 4400, created_at: Math.floor(Date.now() / 1000), tags: [['s', ids.server]], content: JSON.stringify({ zellous: 'audit', v: 1, to: { [ids.pubkey]: nip44.v2.encrypt(body, nip44.v2.utils.getConversationKey(stranger, ids.pubkey)) } }) }, stranger);
  for (const url of rig.urls) await rig.publish(url, forged);

  at = 'read';
  await serverMenu(member);
  check('audit-gate a member is offered no audit log', (await menu(member, 'Audit log').count()) === 0);
  await member.keyboard.press('Escape');
  await serverMenu(owner);
  await menu(owner, 'Audit log').click();
  const text = () => owner.locator('#auditList').innerText().then((t) => t.replace(/\n/g, ' | ')).catch(() => '');
  await eventually(async () => !/Reading/.test(await text()), 30000);
  const log = await text();
  check('audit-write the time-out and the deletion made by clicks are in the log', /timed out .* for 10 min/.test(log) && /deleted a message by/.test(log), log.slice(0, 400));
  const left = await owner.locator('#auditLeft').innerText();
  check('audit-forge an entry from a key that holds nothing is not shown unless asked for', !/forged entry/.test(log) && /from keys that hold nothing here/.test(left), left + ' ' + log.slice(0, 200));
  await owner.locator('#auditAll').check();
  const asked = await text();
  check('and is then marked as possibly made up', /forged entry/.test(asked) && /may be made up/.test(asked), asked.slice(0, 200));
  await owner.locator('#auditAll').uncheck();
  const kept = (await rig.stored(rig.urls[0], { kinds: [4400], '#s': [ids.server] })).filter((e) => e.pubkey !== getPublicKey(stranger));
  const open = kept.filter((e) => /timeout|message-deleted|subject/.test(e.content.replace(/"to":\{"[0-9a-f]{64}":"[A-Za-z0-9+/=]+"/, '')) || e.content.includes(memberKey));
  check('audit-secret what relays hold names neither the action nor the person', kept.length >= 2 && open.length === 0, kept.length + ' stored, ' + open.length + ' readable');
  await owner.locator('#auditType').selectOption('timeout');
  check('the log filters by kind', (await owner.locator('#auditList [data-type]').count()) === 1 && /timed out/.test(await text()));
  const [saved] = await Promise.all([owner.waitForEvent('download', { timeout: 8000 }), owner.locator('#auditExport').click()]);
  const out = JSON.parse((await (await saved.createReadStream()).toArray()).join(''));
  check('and saves what is shown as a file', out.length === 1 && out[0].type === 'timeout' && out[0].subject === memberKey);
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'AUDIT_FAIL ' + failed.length : 'AUDIT_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
