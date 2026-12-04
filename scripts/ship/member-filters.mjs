import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

if (process.argv.includes('--red')) {
  const cases = [
    ['filter-channel', 'with the filter never applied to the channel, the words show', [['/features/word-filter.js', 'export const veil = (m) => (hiddenForMe(m.content, m.userId) ?', 'export const veil = (m) => (false ?']]],
    ['filter-preview', 'with the preview not asking, the words show in the list of conversations', [['/adapter/dm.js', 'preview: hiddenForMe(m.text, m.from) ? HIDDEN_TEXT :', 'preview: false ? HIDDEN_TEXT :']]],
    ['filter-saved', 'with the words never saved, nothing is covered', [['/src/account.js', 'if (p.hidden !== undefined) next.hidden =', 'if (false) next.hidden =']]],
  ];
  let all = true;
  for (const [expect, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page) }, expect }) && all;
  console.log(all ? 'FILTERS_RED_OK' : 'FILTERS_RED_FAIL');
  process.exit(all ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Quiet');
  const ids = await rig.channelOf(owner);
  const member = await rig.joinServer(ids.server);
  const ownerKey = ids.pubkey;
  const memberKey = (await rig.channelOf(member)).pubkey;
  const row = (page, text) => page.locator('.ds-g3-msg', { hasText: text }).first();
  const say = async (page, text) => { await wait(1100); await page.locator('.ds-g3-comp textarea').fill(text); await page.keyboard.press('Enter'); };
  const bodies = (page) => page.evaluate(() => [...document.querySelectorAll('.ds-g3-msg')].map((n) => n.innerText).join('\n'));
  const privacy = async (page) => {
    await page.locator('.ds-g3-ibtn[aria-label="user settings"]').click({ timeout: 8000 });
    await page.locator('.ds-g3-set-nav p', { hasText: /^Privacy$/ }).first().click({ timeout: 8000 });
  };

  at = 'before';
  await say(owner, 'the spoiler ending is here');
  await eventually(async () => (await row(member, 'spoiler ending').count()) === 1);
  check('control: without a filter the words show', /spoiler ending/.test(await bodies(member)));

  at = 'set';
  await privacy(member);
  await member.locator('#g3-hidden-words').fill('spoiler ending');
  await member.locator('#g3-hidden-words').blur();
  await wait(2500);
  await member.locator('.ds-g3-set-close').click();
  await wait(1500);
  check('filter-saved filter-channel what was already there is covered', await eventually(async () => { const text = await bodies(member); return !/spoiler ending/.test(text) && /Hidden by your word filter/.test(text); }), (await bodies(member)).replace(/\n/g, ' ').slice(0, 200));
  await say(owner, 'again: SPOILER ending, sorry');
  await say(owner, 'something harmless');
  await eventually(async () => (await row(member, 'something harmless').count()) === 1);
  check('filter-saved filter-channel so is what arrives after, and the rest reads normally', !/spoiler ending/i.test(await bodies(member)) && (await row(member, 'something harmless').count()) === 1);
  check('the writer and others see their words', /SPOILER ending/.test(await bodies(owner)));
  await say(member, 'my own spoiler ending note');
  check('your own messages are not covered', await eventually(async () => (await row(member, 'my own spoiler ending note').count()) === 1));

  at = 'dm';
  await owner.evaluate((k) => window.dm.send(k, 'psst, the spoiler ending'), memberKey);
  await wait(3000);
  await member.evaluate((k) => { window.state.homeMode = true; window.state.currentServerId = null; window.state.activeDmPeer = k; window.ui.render.all(); }, ownerKey);
  const covered = await eventually(async () => /Hidden by your word filter/.test(await bodies(member)));
  const page = await member.locator('body').innerText();
  check('filter-preview filter-saved a direct message and its preview are covered', covered && !/psst/.test(page), page.replace(/\n/g, ' ').slice(0, 300));

  at = 'reload';
  await member.reload({ waitUntil: 'load' });
  await wait(9000);
  check('filter-saved the filter is still there after a reload', await eventually(async () => member.evaluate(() => !!window.nostrAccount && window.nostrAccount.hides('the spoiler ending'))));
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'FILTERS_FAIL ' + failed.length : 'FILTERS_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
