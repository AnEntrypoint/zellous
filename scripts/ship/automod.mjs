import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

if (process.argv.includes('--red')) {
  const cases = [
    ['auto-delete', 'with the rules never matched, a listed word stays', [['/src/policy/automod.js', "if (set.words.some((word) => holdsWord(text, word))) return 'word';", '']]],
    ['auto-flag', 'with a flag never published, the queue stays empty', [['/src/automod.js', "if (did === 'flag') this.pool.publish(", "if (did === 'flag') void ("]]],
    ['auto-timeout', 'with no time out given, a fast poster keeps talking', [['/src/automod.js', "if (did === 'timeout' && !this.bans.isTimedOut(serverId, event.pubkey)) await", "if (false) await"]]],
    ['auto-raid', 'with a raid ignored, nothing tightens', [['/src/automod.js', 'if (owner && this.invites) await this.invites.setVerification(serverId, RAID_LEVEL);', '']]],
  ];
  let all = true;
  for (const [expect, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page) }, expect }) && all;
  console.log(all ? 'AUTOMOD_RED_OK' : 'AUTOMOD_RED_FAIL');
  process.exit(all ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Sieve');
  const ids = await rig.channelOf(owner);
  const member = await rig.joinServer(ids.server);
  const other = await rig.joinServer(ids.server);
  const row = (page, text) => page.locator('.ds-g3-msg', { hasText: text }).first();
  const menu = (page, label) => page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) });
  const serverMenu = async (page) => { await page.keyboard.press('Escape'); await page.locator('.ca-rail-servers a[aria-label="Sieve"]').first().click({ button: 'right' }); await page.locator('.ds-ep-ctxmenu').first().waitFor({ timeout: 8000 }); };
  const say = async (page, text) => { await wait(1100); await page.locator('.ds-g3-comp textarea').fill(text, { timeout: 8000 }).catch(() => {}); await page.keyboard.press('Enter'); };
  const shown = (page, text) => eventually(async () => (await row(page, text).count()) === 1);
  const gone = (page, text) => eventually(async () => (await row(page, text).count()) === 0, 30000);
  const rules = async (fill) => {
    await serverMenu(owner);
    await menu(owner, 'Auto moderation').click();
    await fill();
    await owner.locator('#amSave').click();
    await owner.locator('#automodModal').waitFor({ state: 'detached', timeout: 30000 });
    await wait(5000);
  };

  await say(member, 'old scam talk');
  await shown(owner, 'old scam talk');
  await serverMenu(member);
  check('a member is offered no auto moderation rules', (await menu(member, 'Auto moderation').count()) === 0);
  await member.keyboard.press('Escape');

  at = 'delete';
  await wait(1500);
  await rules(async () => { await owner.locator('#amWords').fill('scam\ncheap pills'); await owner.locator('#amAction').selectOption('delete'); });
  await say(member, 'a fine message about scampi');
  check('control: a word inside another word passes', await shown(other, 'scampi') && (await wait(4000), (await row(owner, 'scampi').count()) === 1));
  await say(member, 'this is a SCAM offer');
  check('auto-delete a listed word posted by clicks is removed for everyone', (await gone(owner, 'SCAM offer')) && (await gone(other, 'SCAM offer')));
  check('what was said before the rules stays', (await row(other, 'old scam talk').count()) === 1);

  at = 'flag';
  await rules(async () => { await owner.locator('#amAction').selectOption('flag'); });
  await say(member, 'more cheap pills');
  await shown(owner, 'more cheap pills');
  await wait(8000);
  await serverMenu(owner);
  const queue = menu(owner, 'Report queue \\([1-9]\\d*\\)');
  const queued = await eventually(async () => { await serverMenu(owner); return (await queue.count()) === 1; }, 20000);
  let listed = '';
  if (queued) { await queue.click(); await eventually(async () => /more cheap pills/.test(listed = await owner.locator('#reportQueueList').innerText().catch(() => ''))); await owner.locator('#reportQueueModal button', { hasText: 'Close' }).click().catch(() => {}); }
  check('auto-flag a flagged message stays and waits in the report queue', queued && /more cheap pills/.test(listed) && (await row(other, 'more cheap pills').count()) === 1, listed.replace(/\n/g, ' ').slice(0, 200));
  await owner.keyboard.press('Escape');

  at = 'burst';
  const otherKey = (await rig.channelOf(other)).pubkey;
  const timedOut = () => owner.evaluate((k) => window.nostrBans.isTimedOut(window.state.currentServerId, k), otherKey);
  await rules(async () => { await owner.locator('#amWords').fill(''); await owner.locator('#amBurstCount').fill('3'); await owner.locator('#amBurstSeconds').fill('60'); await owner.locator('#amAction').selectOption('timeout'); });
  for (const text of ['rush one', 'rush two', 'rush three', 'rush four']) await say(other, text);
  const removed = await gone(owner, 'rush four');
  await wait(4000);
  await say(other, 'rush five');
  await wait(5000);
  const held = await eventually(timedOut, 15000);
  check('auto-timeout posting too fast removes the message and times the writer out', removed && held && (await row(owner, 'rush five').count()) === 0 && (await row(owner, 'rush one').count()) === 1, 'removed ' + removed + ' timed out ' + held);

  at = 'raid';
  await rules(async () => { await owner.locator('#amBurstCount').fill(''); await owner.locator('#amBurstSeconds').fill(''); await owner.locator('#amRaidJoins').fill('3'); await owner.locator('#amRaidSeconds').fill('600'); });
  for (let i = 0; i < 3; i++) await rig.joinServer(ids.server);
  const level = () => owner.evaluate(() => window.__zellous.wireweave.roles.policy.state(window.state.currentServerId).rules.verification || 0);
  check('auto-raid many joins at once make the owner’s app ask proof of work', await eventually(async () => (await level()) === 2, 30000), 'level ' + (await level()));
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'AUTOMOD_FAIL ' + failed.length : 'AUTOMOD_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
