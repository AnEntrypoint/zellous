import { check, createRig, eventually, failed, NT, redRun, wait } from './term-rig.mjs';
import { createRequire } from 'node:module';

if (process.argv.includes('--red')) {
  const cases = [
    ['report-resolve', 'with anyone allowed to resolve, a member empties the queue', [['/features/report-queue.js', 'const mayResolve = (pubkey, target) => wide(', 'const mayResolve = (pubkey, target) => true || wide(']]],
    ['queue-scope', 'with the channel ignored, a moderator of another channel reads these reports', [['/features/report-queue.js', 'const mayResolve = (pubkey, target) => wide(serverId, pubkey) ||', 'const mayResolve = (pubkey, target) => mayReadQueue(serverId) || wide(serverId, pubkey) ||']]],
    ['queue-badge', 'with the count never published, the moderator sees no number', [['/modules/report-queue/index.js', 'reportsWaiting: waiting.value', 'reportsWaiting: 0']]],
    ['queue-delete', 'with deletion left to admins on the reading side, the post stays for others', [['/src/wireweave.js', "return !!channel && policy.decide(sid, pk, 'manage-messages'", "return false && policy.decide(sid, pk, 'manage-messages'"]]],
    ['queue-timeout', 'with time out left to the old staff roles, the author keeps talking', [['/src/bans.js', "if (!this.policy?.decide(serverId, this.auth.pubkey, 'timeout', { target: pubkey }).allow) {", 'if (true) {']]],
    ['bridge-flag', 'with every report counted as a flag, a stranger looks like the bridge', [['/features/report-queue.js', 'const isFlagger = (pubkey) => window.serverRoles', 'const isFlagger = (pubkey) => true || window.serverRoles']]],
  ];
  let all = true;
  for (const [expect, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page) }, expect }) && all;
  console.log(all ? 'REPORT_QUEUE_RED_OK' : 'REPORT_QUEUE_RED_FAIL');
  process.exit(all ? 0 : 1);
}

const { dtag } = await import('../../../wireweave/src/dtag.js');
const QUEUE = 'Report queue \\(\\d+\\)';
const { generateSecretKey, getPublicKey, finalizeEvent } = createRequire(new URL('../../../wireweave/package.json', import.meta.url))('nostr-tools');
const bridge = generateSecretKey();
const stranger = generateSecretKey();
let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Queue');
  const ids = await rig.channelOf(owner);
  const author = await rig.joinServer(ids.server);
  const reporter = await rig.joinServer(ids.server);
  const reporterKey = (await rig.channelOf(reporter)).pubkey;
  const row = (page, text) => page.locator('.ds-g3-msg', { hasText: text }).first();
  const say = async (text) => {
    await wait(1100);
    await author.locator('.ds-g3-comp textarea').fill(text);
    await author.keyboard.press('Enter');
    await row(owner, text).waitFor({ timeout: 20000 });
    return owner.evaluate((t) => window.state.chatMessages.find((m) => m.content === t).id, text);
  };
  const menu = (page, label) => page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) });
  const serverMenu = async (page) => { await page.keyboard.press('Escape'); await page.locator('.ca-rail-servers a[aria-label="Queue"]').first().click({ button: 'right' }); await page.locator('.ds-ep-ctxmenu').first().waitFor({ timeout: 8000 }); };
  const queue = owner.locator('#reportQueueList');
  const items = () => queue.locator('[data-target]');
  const text = () => queue.innerText().then((t) => t.replace(/\n/g, ' | ')).catch(() => '');

  at = 'messages';
  const pills = await say('cheap pills here');
  const nitro = await say('free nitro for all');
  const joke = await say('a harmless joke');
  const gold = await say('buy gold now');

  at = 'member report';
  await row(reporter, 'cheap pills here').waitFor({ timeout: 20000 });
  await row(reporter, 'cheap pills here').hover();
  await row(reporter, 'cheap pills here').locator('.ds-g3-bar [title="More"]').click();
  await reporter.locator('.ds-g3-mmenu [role=menuitem]', { hasText: 'Report Message' }).click();
  await menu(reporter, 'Spam').click();
  await reporter.locator('[role=alertdialog] button', { hasText: /^Report$/ }).click();

  at = 'bridge';
  await serverMenu(owner);
  await menu(owner, 'Bridge keys').click();
  await owner.locator('#bridgeKey').fill(NT.nip19.npubEncode(getPublicKey(bridge)));
  await owner.getByRole('button', { name: 'Give the Bridge role' }).click();
  await owner.locator('#bridgeKeysList [data-pubkey]').waitFor({ timeout: 15000 });
  await owner.locator('#bridgeKeysModal button', { hasText: 'Close' }).click();
  const flag = (key, target, reason) => finalizeEvent({ kind: 1984, created_at: Math.floor(Date.now() / 1000), tags: [['p', ids.pubkey], ['e', target, reason], ['s', ids.server]], content: '' }, key);
  for (const url of rig.urls) { await rig.publish(url, flag(bridge, nitro, 'malware')); await rig.publish(url, flag(stranger, joke, 'other')); await rig.publish(url, flag(bridge, gold, 'spam')); }

  at = 'queue';
  await serverMenu(author);
  check('a member who is not staff is offered no report queue', (await menu(author, 'Report queue.*').count()) === 0 && (await menu(author, 'Invites').count() + await menu(author, 'Copy invite link').count()) > 0);
  await author.keyboard.press('Escape');
  await serverMenu(owner);
  await menu(owner, QUEUE).click();
  await eventually(async () => (await items().count()) === 4 && /cheap pills here/.test(await text()) && /free nitro/.test(await text()));
  const spam = queue.locator('[data-target="' + pills + '"]');
  const flagged = queue.locator('[data-target="' + nitro + '"]');
  const other = queue.locator('[data-target="' + joke + '"]');
  const said = (locator) => locator.innerText().then((t) => t.replace(/\n/g, ' | ')).catch(() => '');
  check('a member report made by clicks reaches the queue with the message, reason and reporter', /Reported: a message by/.test(await said(spam)) && /cheap pills here/.test(await said(spam)) && /spam/.test(await said(spam)) && (await said(spam)).includes(NT.nip19.npubEncode(reporterKey).slice(0, 12)), await said(spam));
  check('bridge-flag only a key with the Bridge role is shown as a flag, and flags come first', /^Flagged by the bridge/.test(await said(flagged)) && /^Reported/.test(await said(other)) && [nitro, gold].includes(await items().first().getAttribute('data-target')), (await text()).slice(0, 400));

  at = 'resolve';
  await author.evaluate(async ([server, target]) => { const ww = window.__zellous.wireweave; ww.pool.publish(await ww.auth.sign(window.__zellous.reports.resolutionFor({ serverId: server, target, action: 'dismissed', upTo: Math.floor(Date.now() / 1000), now: Date.now() }))); }, [ids.server, pills]);
  await wait(4000);
  check('report-resolve a member cannot empty the queue with their own resolution', (await spam.count()) === 1, await text());
  await wait(1100);
  await other.getByRole('button', { name: 'Dismiss' }).click();
  check('the owner dismisses a report and the message stays', await eventually(async () => (await other.count()) === 0) && (await row(author, 'a harmless joke').count()) === 1, await text());
  await flagged.getByRole('button', { name: 'Delete message' }).click();
  check('the owner deletes a flagged message from the queue', await eventually(async () => (await flagged.count()) === 0 && (await row(author, 'free nitro for all').count()) === 0 && (await row(owner, 'free nitro for all').count()) === 0, 20000), await text());

  at = 'warden';
  await owner.locator('#reportQueueModal button', { hasText: 'Close' }).click();
  const warden = await rig.joinServer(ids.server);
  const wardenKey = (await rig.channelOf(warden)).pubkey;
  const elsewhere = await owner.evaluate((general) => window.state.channels.find((c) => c.id !== general).id, ids.channel);
  const grant = (d, body) => owner.evaluate(async ([server, d, body]) => { const ww = window.__zellous.wireweave; ww.pool.publish(await ww.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', d], ['s', server]], content: JSON.stringify(body) })); }, [ids.server, d, body]);
  const badge = (page) => page.locator('[data-reports]').getAttribute('data-reports', { timeout: 500 }).catch(() => '');
  const wardenMenu = async () => { await serverMenu(warden); const labels = await menu(warden, 'Report queue.*').allInnerTexts(); await warden.keyboard.press('Escape'); return labels.join(' ').trim(); };
  check('a member with no role is offered no report queue and no count', (await wardenMenu()) === '' && (await badge(warden)) === '', await wardenMenu());
  await grant(dtag('role', ids.server) + ':warden', { name: 'Warden', position: 500, allow: ['timeout'] });
  await grant(dtag('member', ids.server) + ':' + wardenKey, { roles: ['warden'] });
  await grant(dtag('override', ids.server) + ':' + elsewhere + ':warden', { allow: ['manage-messages'] });
  const offered = await eventually(async () => (await wardenMenu()) !== '');
  await wait(4000);
  check('queue-scope a moderator of another channel is shown none of these reports', offered && (await wardenMenu()) === 'Report queue (0)' && (await badge(warden)) === '', (await wardenMenu()) + ' badge ' + (await badge(warden)));
  await grant(dtag('override', ids.server) + ':' + ids.channel + ':warden', { allow: ['manage-messages'] });
  check('queue-badge a channel moderator sees how many reports are waiting', await eventually(async () => (await badge(warden)) === '2') && (await badge(author)) === '', 'warden ' + (await badge(warden)));
  await warden.getByRole('button', { name: 'Open report queue' }).click({ timeout: 8000 });
  const theirs = warden.locator('#reportQueueList [data-target]');
  await eventually(async () => (await theirs.count()) === 2);
  const goldItem = warden.locator('#reportQueueList [data-target="' + gold + '"]');
  const spamItem = warden.locator('#reportQueueList [data-target="' + pills + '"]');
  await goldItem.getByRole('button', { name: 'Delete message' }).click({ timeout: 8000 }).catch(() => {});
  check('queue-delete a channel moderator deletes a reported message and it is gone for others', await eventually(async () => (await goldItem.count()) === 0 && (await row(author, 'buy gold now').count()) === 0 && (await row(owner, 'buy gold now').count()) === 0, 20000), (await warden.locator('#reportQueueList').innerText()).replace(/\n/g, ' | ').slice(0, 300));
  check('the waiting count follows', await eventually(async () => (await badge(warden)) === '1' && (await badge(owner)) === '1'), 'warden ' + (await badge(warden)) + ' owner ' + (await badge(owner)));
  const authorKey = (await rig.channelOf(author)).pubkey;
  await spamItem.getByRole('combobox', { name: 'Time out for' }).selectOption('60');
  await spamItem.getByRole('button', { name: 'Time out author' }).click();
  const timed = await eventually(() => owner.evaluate(([s, p]) => window.__zellous.wireweave.bans.isTimedOut(s, p), [ids.server, authorKey]));
  await wait(3000);
  await author.locator('.ds-g3-comp textarea').fill('let me speak').catch(() => {});
  await author.keyboard.press('Enter');
  await wait(5000);
  check('queue-timeout the moderator times out the author from the queue and their next message does not arrive', timed && (await row(owner, 'let me speak').count()) === 0 && (await row(warden, 'let me speak').count()) === 0, 'timed ' + timed);

  at = 'reload';
  await owner.reload();
  await owner.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await owner.locator('.ca-rail-servers a[aria-label="Queue"]').first().click({ timeout: 20000 });
  await owner.waitForFunction((s) => window.state.currentServerId === s, ids.server, { timeout: 20000 });
  await wait(3000);
  await serverMenu(owner);
  await menu(owner, QUEUE).click();
  await wait(4000);
  check('after a reload only the unresolved report is waiting', (await items().count()) === 1 && (await spam.count()) === 1, await text());
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'REPORT_QUEUE_FAIL ' + failed.length : 'REPORT_QUEUE_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
