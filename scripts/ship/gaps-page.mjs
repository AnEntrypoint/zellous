import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

// The four features of the inventory that had no witness of their own, by clicks, two browsers: roles people give
// themselves (F50), a nickname for one server (F51), the first-run steps (F52), and pins, levels, search and the
// inbox (F53).
if (process.argv.includes('--red')) {
  const results = [
    ['with a role chosen never published', ['/modules/selfroles/index.js', 'return ctx.selfRoles.set(sid, next)', 'return Promise.resolve(next)'], 'self-roles'],
    ['with saved messages never kept', ['/adapter/chat.js', 'toggleSaved(', '(() => false)('], 'inbox'],
    ['with a server nickname never saved', ['/adapter/account.js', 'const r = await core().setServerProfile(sid(), p);', 'const r = { nick: "" };'], 'server-nick'],
    ['with the setup steps never moving on', ['/adapter/account.js', 'firstRunStep: (step) => call(() => { S.firstRunStep.value = step; }),', 'firstRunStep: () => {},'], 'first-run'],
    ['with a pin never published', ['/modules/pins/index.js', 'if (!ch || !ctx.pins) return;', 'return;'], 'pins-pinned'],
  ].map(([name, change, expect]) => redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change]) }, expect }));
  console.log(results.every(Boolean) ? 'GAPS_PAGE_RED_OK ' + results.length : 'GAPS_PAGE_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

let rig;
const text = async (locator) => (await locator.innerText({ timeout: 2000 }).catch(() => '')).replace(/\s+/g, ' ');
const step = async (name, run) => {
  try { await run(); } catch (e) { check(name, false, String(e && e.message || e).split('\n').slice(0, 3).join(' / ').slice(0, 400)); }
};
const close = async (page) => { await page.keyboard.press('Escape'); await wait(500); };

try {
  rig = await createRig();
  await step('first-run', async () => {
    const page = await rig.open('', { setup: true });
    const box = page.locator('#firstRun');
    await box.waitFor({ timeout: 20000 });
    const seen = [await text(box)];
    await box.locator('input:not([type]), input[type=text]').first().fill('Rowan');
    for (let i = 0; i < 2; i++) { await box.getByRole('button', { name: 'Next' }).click({ timeout: 8000 }); await wait(700); seen.push(await text(box)); }
    await box.getByRole('button', { name: 'Finish' }).click({ timeout: 8000 });
    const gone = await eventually(async () => (await box.count()) === 0, 8000);
    const named = await eventually(async () => /Rowan/.test(await text(page.locator('.ds-g3-me').first())), 15000);
    await page.reload();
    await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
    await wait(2500);
    check('first-run a new person is walked through three steps, the name typed is kept, and it does not come back', /Step 1 of 3/.test(seen[0]) && /Find a server/.test(seen[1]) && /Test your microphone/.test(seen[2]) && gone && named && (await box.count()) === 0, 'named ' + named + ', gone ' + gone + '; ' + seen.map((s) => s.slice(0, 40)).join(' | '));
    await page.context().close();
  });

  const owner = await rig.createServer('Rowan house');
  const ids = await rig.channelOf(owner);
  await owner.evaluate(() => window.channelManager.create('pick-roles', 'page'));
  const member = await rig.joinServer(ids.server);
  const memberKey = await member.evaluate(() => window.state.nostrPubkey);
  const people = (page) => page.locator('.ds-g3-mem').first();
  const say = async (page, words) => { const box = page.locator('.ds-g3-comp textarea').first(); await box.fill(words); await box.press('Enter'); };
  const toGeneral = (page) => rig.general(page).click();
  const message = (page, words) => page.locator('.ds-g3-msg', { hasText: words }).first();
  const choose = async (page, words, item) => { await message(page, words).click({ button: 'right', timeout: 10000 }); await page.getByText(new RegExp('^' + item)).first().click({ timeout: 8000 }).catch(async (e) => { throw new Error('no ' + item + ' in menu: ' + (await page.evaluate(() => [...document.querySelectorAll('[role=menuitem], .ds-ep-ctxmenu-label')].map((n) => n.textContent.trim()).join(', ')))); }); };

  await step('self-roles', async () => {
    await member.locator('.ca-rail-channels a', { hasText: 'pick-roles' }).first().click({ timeout: 15000 });
    const card = member.getByText('Gamer', { exact: true }).first();
    await card.click({ timeout: 10000 });
    const colour = () => owner.evaluate((k) => { const name = window.chat.resolveProfile(k); const row = [...document.querySelectorAll('.ds-g3-mem *')].find((n) => !n.children.length && n.textContent.trim() === name); return row ? getComputedStyle(row).color : 'no row'; }, memberKey);
    const blurple = await eventually(async () => (await colour()) === 'rgb(88, 101, 242)', 20000);
    check('self-roles a person gives themself a role on the roles page and others see their name in its colour', blurple && await card.locator('xpath=ancestor::*[@aria-pressed][1]').getAttribute('aria-pressed') === 'true', await colour());
  });

  await step('server-nick', async () => {
    await toGeneral(member);
    await member.click('.ds-g3-ibtn[aria-label="user settings"]');
    await member.getByText(/^(Profiles|My Account|Profile)$/).first().click({ timeout: 10000 });
    const field = member.getByLabel('server nickname').first();
    if (!(await field.count())) await member.getByText(/^Profiles$/).first().click({ timeout: 8000 });
    await field.fill('Heronwise', { timeout: 10000 });
    await field.press('Enter');
    const seen = await eventually(async () => /Heronwise/.test(await text(people(owner))), 20000);
    await close(member);
    await owner.evaluate(() => window.serverManager.switchTo(window.state.servers.find((s) => s.id.endsWith(':public')).id));
    await wait(2500);
    const elsewhere = await owner.evaluate((k) => window.chat.resolveProfile(k), memberKey);
    await owner.evaluate((s) => window.serverManager.switchTo(s), ids.server);
    await wait(1500);
    await toGeneral(owner);
    check('server-nick a nickname set for one server is seen there and not in another', seen && !/Heronwise/.test(elsewhere), 'seen ' + seen + ', elsewhere ' + elsewhere);
  });

  await toGeneral(member);
  await toGeneral(owner);
  await say(owner, 'the marsh gate opens at nine');
  await message(member, 'marsh gate').waitFor({ timeout: 20000 });

  await step('pins-pinned', async () => {
    await choose(owner, 'marsh gate', 'Pin Message');
    await member.locator('[aria-label*="in" i][aria-label*="pin" i]').first().click({ timeout: 10000 });
    const pinned = await eventually(async () => /marsh gate/.test(await text(member.locator('.ds-g3-pins, .ds-g3-pop, .ds-g3-evm').first())), 20000);
    check('pins-pinned a message pinned by one is listed in the other\u2019s pins', pinned, (await text(member.locator('.ds-g3-pins, .ds-g3-pop, .ds-g3-evm').first())).slice(0, 200));
    await close(member);
  });

  await step('levels', async () => {
    await member.locator('.ca-rail-channels ~ *, a', { hasText: /Leaderboard/ }).first().click({ timeout: 10000 });
    const board = member.locator('.ds-g3-evm', { hasText: 'Leaderboard' });
    const rows = await eventually(async () => /level \d+.*XP/.test(await text(board)), 15000);
    check('levels the leaderboard lists who wrote, with a level and points', rows, (await text(board)).slice(0, 160));
    await board.locator('.ds-g3-evx').click();
  });

  await step('search', async () => {
    const box = member.getByLabel('Search messages').first();
    await box.fill('marsh', { timeout: 8000 });
    await box.press('Enter');
    const found = await eventually(async () => (await member.locator('.ds-g3-sres, .ds-g3-sr, .chat-thread').filter({ hasText: /marsh gate/ }).count()) > 0 && /result|found|1/.test(await text(member.locator('.chat-thread').first())), 15000);
    check('search a word typed in the search box finds the message', found, (await text(member.locator('.chat-thread').first())).slice(0, 200));
    await box.fill('');
    await close(member);
  });

  await step('inbox', async () => {
    const called = await owner.evaluate((k) => window.chat.resolveProfile(k), memberKey);
    await say(owner, '@' + called + ' look at this, friend');
    await message(member, 'look at this').waitFor({ timeout: 20000 });
    await choose(member, 'marsh gate', 'Save for Later');
    await member.getByRole('button', { name: 'Inbox' }).first().click({ timeout: 8000 });
    const inbox = member.locator('.ds-g3-inbox').first();
    const mention = await eventually(async () => /look at this/.test(await text(inbox)), 20000);
    await member.locator('.ds-g3-itab', { hasText: 'Saved' }).click({ timeout: 8000 });
    const saved = await eventually(async () => /marsh gate/.test(await text(inbox)), 8000);
    check('inbox a mention lands in the inbox and a saved message under Saved', mention && saved, 'mention ' + mention + ', saved ' + saved);
    await close(member);
  });
  check('gaps-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('gaps-run reached the end', false, String(e && e.message || e).split('\n')[0].slice(0, 400));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'GAPS_PAGE_FAIL ' + failed.length : 'GAPS_PAGE_OK');
process.exit(failed.length ? 1 : 0);
