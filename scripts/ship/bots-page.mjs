import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { check, createRig, eventually, failed, NT, redRun, sharesiesDir, wireweaveDir } from './term-rig.mjs';

// Bots from the first screen, by clicks: pair a program, name it, see its posts labelled and limited, remove it.
// The program here is a stand-in that follows the contract in docs/notes/bots-and-webhooks.md.
if (process.argv.includes('--red')) {
  const results = [
    ['without the menu entry', ['/features/place-menus.js', "mayAddBots(serverId) && { label: 'Bots'", "false && { label: 'Bots'"], 'bots-menu'],
    ['without the label on posts', ['/adapter/chat.js', 'botsByKey: dm ? {} : botCards(window.state.currentServerId),', ''], 'bots-label'],
    ['without an audit entry for the grant', ['/features/bots.js', "ww.audit.record(serverId, 'bot-granted', { subject: offer.host, detail: name.value.trim() });", ''], 'bots-audit'],
  ].map(([name, change, expect]) => redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change]) }, expect }));
  console.log(results.every(Boolean) ? 'BOTS_PAGE_RED_OK' : 'BOTS_PAGE_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

const from = (dir, file) => import(pathToFileURL(join(dir, file)).href);
const { parsePairCode, pairId } = await from(sharesiesDir, 'src/zellous/pairing.js');
const BP = await from(wireweaveDir, 'src/bot-pairing.js');
const policy = await from(wireweaveDir, 'src/policy/index.js');
const { hexChannelId } = await from(wireweaveDir, 'src/channel-hex.js');
const { wordlist } = await from(new URL('../../docs/vendor', import.meta.url).pathname, 'bip39-english-2.4.0.mjs');
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };
const flat = (text) => String(text).replace(/\s+/g, ' ').trim();

let rig;
let at = 'start';
try {
  rig = await createRig();
  const publishAll = (event) => Promise.all(rig.urls.map((url) => rig.publish(url, event)));
  const sk = NT.generateSecretKey();
  const bot = NT.getPublicKey(sk);
  const sign = (template) => NT.finalizeEvent(template, sk);
  const secret = Buffer.from(NT.generateSecretKey()).toString('hex');

  at = 'server';
  const owner = await rig.createServer('Bot house');
  const ids = await rig.channelOf(owner);
  const member = await rig.joinServer(ids.server);
  const menu = async (page) => {
    await page.locator('.ca-rail-servers a[aria-label="Bot house"]').first().click({ button: 'right' });
    await page.locator('.ds-ep-ctxmenu').first().waitFor({ timeout: 8000 });
    return page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-label').allInnerTexts();
  };
  const choose = (page, label) => page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) }).click({ timeout: 8000 });
  const theirs = await menu(member);
  await member.keyboard.press('Escape');
  const mine = await menu(owner);
  check('bots-menu the owner finds Bots in the server menu, a member does not', mine.includes('Bots') && !theirs.includes('Bots'), 'owner ' + mine.includes('Bots') + ', member ' + theirs.includes('Bots'));
  await choose(owner, 'Bots');

  at = 'pairing';
  const box = owner.locator('#botsModal');
  await box.locator('#botChannels label', { hasText: '#general' }).locator('input').check();
  await owner.locator('#botRate').fill('2');
  await shot(owner, '1-add');
  await owner.locator('#botPair').click();
  const command = await owner.locator('#botCommand').inputValue({ timeout: 15000 });
  const code = (command.match(/--pair (zpair1[0-9a-z]+)/) || [])[1];
  const read = parsePairCode(code);
  const answer = (extra = {}) => BP.botPairAnswer({ host: bot, name: 'Build robot', nonce: read.nonce, user: read.user, expiry: read.expiry, id: pairId(read.nonce), now: Date.now() }).then((t) => sign({ ...t, content: JSON.stringify({ ...JSON.parse(t.content), ...extra }) }));
  await publishAll(await answer({ token: secret }));
  await owner.waitForTimeout(5000);
  check('bots-token a program whose answer carries a token is not accepted', (await owner.locator('#botWords').count()) === 0 && /Waiting/.test(await owner.locator('#botsStatus').innerText()), await owner.locator('#botsStatus').innerText());
  await new Promise((r) => setTimeout(r, 1100));
  await publishAll(await answer());
  await owner.locator('#botWords').waitFor({ timeout: 30000 });
  const words = await BP.botFingerprint({ host: bot, name: 'Build robot' }, read.user, read.expiry, wordlist);
  const seen = await owner.locator('#botWords').innerText();
  check('bots-words the dialog shows the same six words as the program, its name and what it may do', seen === words.join(' ') && (await owner.locator('#botName').inputValue()) === 'Build robot' && /at most 2 a minute, for 30 days\.$/.test(await owner.locator('#botSummary').innerText()), seen + ' | ' + await owner.locator('#botSummary').innerText());
  await shot(owner, '2-words');
  await owner.locator('#botConfirm').click();
  const row = owner.locator('#botsList [data-bot="' + bot + '"]');
  check('bots-listed the bot is listed with who added it, where and how often', await eventually(async () => /Build robot .*Added by .*Can post until .*\. Posts in #general, at most 2 a minute\./.test(flat(await row.innerText().catch(() => '')))), flat(await row.innerText().catch(() => 'no row')));
  await shot(owner, '3-listed');
  await box.locator('#botsClose').click();

  at = 'posting';
  let grant = null;
  await eventually(async () => (grant = (await rig.stored(rig.urls[0], { kinds: [30078], '#r': [bot], '#t': ['zellous-bot'] }))[0]));
  await publishAll(sign({ kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [], content: JSON.stringify({ name: 'Server Admin', display_name: 'Server Admin' }) }));
  await publishAll(sign(policy.botDeclaration({ server: ids.server, bot, now: Date.now() })));
  const announcements = await owner.evaluate(() => window.state.channels.find((c) => c.name === 'announcements')?.id);
  let stamp = Math.floor(Date.now() / 1000);
  const post = async (text, channel = ids.channel) => publishAll(sign({ kind: 42, created_at: ++stamp, tags: [['e', await hexChannelId(channel, ids.server), '', 'root']], content: text }));
  await owner.waitForTimeout(1500);
  await post('build 101 passed');
  await post('build 102 passed');
  await post('build 103 over the limit');
  await post('build 104 in another channel', announcements);
  const line = (page, text) => page.locator('.ds-g3-msg', { hasText: text });
  const both = async (fn) => (await fn(owner)) && (await fn(member));
  check('bots-post its posts reach the owner and a member', await both((page) => eventually(async () => (await line(page, 'build 101 passed').count()) === 1 && (await line(page, 'build 102 passed').count()) === 1, 30000)));
  const head = flat(await line(owner, 'build 101 passed').locator('.ds-g3-head').first().innerText().catch(() => ''));
  const badge = line(owner, 'build 101 passed').locator('.ds-g3-botmark').first();
  const title = await badge.getAttribute('title', { timeout: 3000 }).catch(() => '');
  check('bots-label the post is marked BOT with the name the grant gave, not the one the program claims', /^Build robot ?BOT/.test(head) && !/Server Admin/.test(head) && /^Bot added by /.test(title), head + ' | ' + title);
  await member.waitForTimeout(1500);
  check('bots-rate the third post in a minute is shown to nobody', await both(async (page) => (await line(page, 'build 103').count()) === 0), 'owner ' + await line(owner, 'build 103').count() + ', member ' + await line(member, 'build 103').count());
  await shot(member, '4-posts');
  await line(member, 'build 101 passed').locator('.ds-g3-who').first().click();
  const card = member.locator('.ds-g3-pcard').first();
  check('bots-card the card says it is a bot and who added it', await eventually(async () => /Build robot.*BOT ?Added by /s.test(flat(await card.innerText().catch(() => '')))) && !/ROLES|LEVEL|Message @/i.test(await card.innerText()), flat(await card.innerText().catch(() => 'no card')).slice(0, 160));
  await shot(member, '5-card');
  await member.locator('.ds-g3-pc-x').first().click();
  await member.locator('.ca-rail-channels a', { hasText: 'announcements' }).first().click();
  await member.waitForTimeout(2500);
  check('bots-scope a post in a channel it was not given is not shown', (await line(member, 'build 104').count()) === 0);
  await rig.general(member).click();

  at = 'audit';
  const reader = ids.pubkey;
  await publishAll(sign({ kind: 4400, created_at: Math.floor(Date.now() / 1000), tags: [['s', ids.server]], content: JSON.stringify({ zellous: 'audit', v: 1, to: { [reader]: NT.nip44.v2.encrypt(JSON.stringify({ zellous: 'audit', v: 1, type: 'bot-refused', at: Math.floor(Date.now() / 1000), count: 4, detail: secret }), NT.nip44.v2.utils.getConversationKey(sk, reader)) } }) }));
  await menu(owner);
  await choose(owner, 'Audit log');
  const log = owner.locator('#auditList');
  const entries = async () => flat(await log.innerText().catch(() => ''));
  check('bots-audit the log shows who added the bot and what the program reported, and none of its free text', await eventually(async () => /added the bot .*Build robot/.test(await entries()) && /The bot Build robot \(bot\).* refused calls 4 times/.test(await entries()), 20000) && !(await entries()).includes(secret), (await entries()).slice(0, 300));
  await owner.locator('#auditModal button', { hasText: 'Close' }).click();

  at = 'remove';
  await menu(owner);
  await choose(owner, 'Bots');
  await row.locator('.bots-remove').click();
  check('bots-remove removing it is one click and the list says so', await eventually(async () => /Removed\. Nothing new from it is shown\./.test(flat(await row.innerText().catch(() => '')))), flat(await row.innerText().catch(() => 'no row')));
  await shot(owner, '6-removed');
  await owner.locator('#botsClose').click();
  await owner.waitForTimeout(2500);
  stamp = Math.floor(Date.now() / 1000);
  await post('build 105 after removal');
  await owner.waitForTimeout(3000);
  check('bots-gone after removal nothing new is shown and what it said before stays', await both(async (page) => (await line(page, 'build 105').count()) === 0 && (await line(page, 'build 101 passed').count()) === 1), 'owner new ' + await line(owner, 'build 105').count() + ', old ' + await line(owner, 'build 101 passed').count());
  check('no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (error) {
  check('run at ' + at, false, String(error && error.message).split('\n').slice(0, 3).join(' | '));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'BOTS_PAGE_FAIL ' + failed.length : 'BOTS_PAGE_OK');
process.exit(failed.length ? 1 : 0);
