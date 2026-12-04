import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

if (process.argv.includes('--red')) {
  const cases = [
    ['slow-sender', 'with the sender not asking, a second post goes out at once and the writer is not told', [['/src/chat.js', 'if (slowed > 0) {\n      this._emit', 'if (false) {\n      this._emit']]],
    ['slow-receive', 'with receivers not asking, a post pushed out too soon is shown', [['/src/policy/slowmode.js', 'if (paced.get(m.userId)) hidden.add(m.id);', '']]],
    ['slow-lift', 'with readers not redrawing on a rule change, a lifted slowmode leaves messages hidden', [['/src/wireweave.js', 'chat.repace(); ', '']]],
  ];
  let all = true;
  for (const [expect, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page) }, expect }) && all;
  console.log(all ? 'SLOWMODE_RED_OK' : 'SLOWMODE_RED_FAIL');
  process.exit(all ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Pace');
  const ids = await rig.channelOf(owner);
  const member = await rig.joinServer(ids.server);
  const row = (page, text) => page.locator('.ds-g3-msg', { hasText: text }).first();
  const composer = (page) => page.locator('.ds-g3-comp textarea');
  const type = async (page, text) => { await wait(1100); await composer(page).fill(text, { timeout: 8000 }); await page.keyboard.press('Enter'); };
  const shown = (page, text) => eventually(async () => (await row(page, text).count()) === 1);
  const absent = async (page, text) => (await row(page, text).count()) === 0;
  const toast = (page) => page.evaluate(() => [...document.querySelectorAll('.toast, [role="status"], [role="alert"]')].map((e) => e.innerText).join(' | '));
  const setSlowmode = async (seconds) => {
    await owner.keyboard.press('Escape');
    await rig.general(owner).click({ button: 'right' });
    await owner.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { hasText: /Edit channel|Channel settings/ }).first().click({ timeout: 8000 });
    await owner.locator('#csSlowmode').selectOption(String(seconds), { timeout: 8000 });
    await owner.locator('#csSave').click();
    await owner.locator('#channelSettingsModal').waitFor({ state: 'detached', timeout: 30000 });
  };
  const forge = (page, text) => page.evaluate(async (content) => {
    const ww = window.__zellous.wireweave;
    const seen = window.state.chatMessages.find((m) => m.userId === window.state.nostrPubkey);
    const model = await new Promise((resolve) => { const found = []; ww.pool.subscribe('model', [{ ids: [seen.id] }], (e) => found.push(e)); setTimeout(() => { ww.pool.unsubscribe('model'); resolve(found[0]); }, 2500); });
    if (!model) return false;
    ww.pool.publish(await ww.auth.sign({ kind: 42, created_at: Math.floor(Date.now() / 1000), tags: model.tags, content }));
    return true;
  }, text);

  at = 'before';
  await type(member, 'quick one');
  await type(member, 'quick two');
  check('control: without slowmode two posts in a row both arrive', await shown(owner, 'quick one') && await shown(owner, 'quick two'));

  at = 'set';
  await wait(2000);
  await setSlowmode(30);
  await wait(4000);
  const rows = (page) => page.evaluate(() => [...document.querySelectorAll('.ds-g3-msg')].map((m) => m.innerText.replace(/\n/g, ' ').slice(-30)).join(' / '));
  const kept = await shown(owner, 'quick two') && await shown(member, 'quick two');
  check('what was said before slowmode stays', kept, kept ? '' : 'owner ' + (await rows(owner)) + ' member ' + (await rows(member)));
  await type(member, 'paced first');
  const first = await shown(owner, 'paced first');
  const why = () => member.evaluate(() => { const ww = window.__zellous.wireweave; const sid = window.state.currentServerId; const cid = window.state.currentChannelId; return JSON.stringify({ cid, wait: ww.chat.slowmodeWaitMs(sid, cid), set: ww.bans.slowmodeSet(sid, cid), since: ww.bans.slowmodeSince(sid, cid), now: Math.floor(Date.now() / 1000), posted: [...ww.chat._posted], mine: ww.chat.messages.filter((m) => m.userId === ww.auth.pubkey).map((m) => [m.content.slice(0, 20), m.timestamp / 1000]) }); });
  check('control: under slowmode a first post arrives', first, first ? '' : (await why()) + ' toast ' + (await toast(member)).slice(0, 120));
  await type(member, 'paced second');
  const told = await eventually(async () => /Slowmode: you can post again in \d+ s/.test(await toast(member)), 6000);
  await wait(3000);
  check('slow-sender a second post is held back and its writer is told how long', told && await absent(owner, 'paced second') && await absent(member, 'paced second'), (await toast(member)).slice(0, 160));
  const draft = await composer(member).inputValue();
  check('and keeps what they typed', draft === 'paced second', JSON.stringify(draft));
  await composer(member).fill('');

  at = 'forced';
  const pushed = await forge(member, 'pushed too soon');
  await wait(5000);
  check('slow-receive a post pushed out too soon by another client is shown to nobody', pushed && await absent(owner, 'pushed too soon'), 'published ' + pushed);
  await type(owner, 'staff one');
  await type(owner, 'staff two');
  check('whoever may delete messages is not slowed', await shown(member, 'staff one') && await shown(member, 'staff two'));

  at = 'wait';
  await wait(31000);
  await type(member, 'after the wait');
  check('after the interval the person posts again', await shown(owner, 'after the wait'));

  at = 'lift';
  await setSlowmode(0);
  check('slow-lift lifting slowmode shows what it hid', await eventually(async () => (await row(owner, 'pushed too soon').count()) === 1, 15000));
  await wait(2000);
  await type(member, 'free one');
  await type(member, 'free two');
  check('and posts flow again', await shown(owner, 'free one') && await shown(owner, 'free two'));
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'SLOWMODE_FAIL ' + failed.length : 'SLOWMODE_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
