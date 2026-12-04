import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

if (process.argv.includes('--red')) {
  const cases = [
    ['work-sender', 'with the sender never asked to work, their post is shown to nobody', [['/src/chat.js', "const bits = Math.max(this.powDifficulty, this.bans?.workOwed(serverId, channelId, this.auth.pubkey) || 0);", 'const bits = this.powDifficulty;']]],
    ['work-receive', 'with readers not asking for work, a post without it is shown', [['/src/policy/verification.js', 'return !!bits && !workDone(String(id || \'\'), bits);', 'return false;']]],
    ['purge-all', 'with only what is on screen deleted, older ones stay for a reader', [['/src/chat.js', 'for (let i = 0; i < mine.length; i += PURGE_BATCH) {', 'for (let i = 0; i < Math.min(1, mine.length); i += PURGE_BATCH) { mine.length = 1;']]],
  ];
  let all = true;
  for (const [expect, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page) }, expect }) && all;
  console.log(all ? 'VERIFICATION_RED_OK' : 'VERIFICATION_RED_FAIL');
  process.exit(all ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Forge');
  const ids = await rig.channelOf(owner);
  const member = await rig.joinServer(ids.server);
  const row = (page, text) => page.locator('.ds-g3-msg', { hasText: text }).first();
  const menu = (page, label) => page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) });
  const serverMenu = async (page) => { await page.keyboard.press('Escape'); await page.locator('.ca-rail-servers a[aria-label="Forge"]').first().click({ button: 'right' }); await page.locator('.ds-ep-ctxmenu').first().waitFor({ timeout: 8000 }); };
  const say = async (page, text) => { await wait(1100); await page.locator('.ds-g3-comp textarea').fill(text); await page.keyboard.press('Enter'); };
  const shown = (page, text) => eventually(async () => (await row(page, text).count()) === 1);
  const idOf = (text) => owner.evaluate((t) => window.state.chatMessages.find((m) => m.content === t)?.id || '', text);
  const setWork = async (level) => {
    await serverMenu(owner);
    await menu(owner, 'Who may take part').click();
    await owner.locator('#screenWork').selectOption(level);
    await owner.locator('#screenSave').click();
    await owner.locator('#screeningModal').waitFor({ state: 'detached', timeout: 30000 });
  };

  at = 'before';
  await say(member, 'cheap before');
  check('control: without verification a post needs no work', await shown(owner, 'cheap before'));
  await wait(2000);

  at = 'set';
  await setWork('2');
  await wait(4000);
  check('what was said before stays', (await row(owner, 'cheap before').count()) === 1);
  await say(member, 'paid for it');
  const arrived = await shown(owner, 'paid for it');
  const id = await idOf('paid for it');
  check('work-sender a post made by clicks carries the work and arrives', arrived && /^000[0-3]/.test(id), id.slice(0, 12));
  const pushed = await member.evaluate(async () => {
    const ww = window.__zellous.wireweave;
    const seen = ww.chat.messages.find((m) => m.content === 'paid for it');
    const model = await new Promise((resolve) => { const found = []; ww.pool.subscribe('model', [{ ids: [seen.id] }], (e) => found.push(e)); setTimeout(() => { ww.pool.unsubscribe('model'); resolve(found[0]); }, 2500); });
    if (!model) return false;
    let signed;
    for (let i = 0; i < 20; i++) { signed = await ww.auth.sign({ kind: 42, created_at: Math.floor(Date.now() / 1000), tags: model.tags.filter((t) => t[0] !== 'nonce'), content: 'free rider ' + i }); if (!signed.id.startsWith('000')) break; }
    ww.pool.publish(signed);
    return true;
  });
  await wait(5000);
  check('work-receive a post without the work is shown to nobody', pushed && (await row(owner, 'free rider').count()) === 0, 'published ' + pushed);
  await say(owner, 'owner pays nothing');
  check('the owner is not asked', await shown(member, 'owner pays nothing') && !/^000[0-3]/.test(await idOf('owner pays nothing')));

  at = 'off';
  await setWork('0');
  await wait(3000);
  await say(member, 'free again');
  check('turning it off lets cheap posts through', await shown(owner, 'free again'));

  at = 'purge';
  await say(member, 'sweep one');
  await say(member, 'sweep two');
  await say(owner, 'owner stays');
  await shown(owner, 'sweep two');
  await row(owner, 'sweep two').locator('.ds-g3-who').first().click({ button: 'right' }).catch(async () => { await row(owner, 'cheap before').locator('.ds-g3-who').first().click({ button: 'right' }); });
  await menu(owner, 'Delete recent messages').click({ timeout: 8000 });
  await menu(owner, '1 hour').click();
  await owner.locator('[role=alertdialog] button', { hasText: /^Delete messages$/ }).click();
  const swept = async (page) => eventually(async () => (await row(page, 'sweep one').count()) + (await row(page, 'sweep two').count()) + (await row(page, 'paid for it').count()) + (await row(page, 'cheap before').count()) === 0, 30000);
  check('purge-all every message of theirs in the hour goes, for a reader too', (await swept(owner)) && (await swept(member)));
  check('and nobody else’s', (await row(member, 'owner stays').count()) === 1);
  const late = await rig.joinServer(ids.server);
  await shown(late, 'owner stays');
  await wait(4000);
  check('someone arriving later never sees them', (await row(late, 'sweep one').count()) + (await row(late, 'sweep two').count()) === 0);
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'VERIFICATION_FAIL ' + failed.length : 'VERIFICATION_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
