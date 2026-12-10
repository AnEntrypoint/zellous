import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

if (process.argv.includes('--red')) {
  const cases = [
    ['appeal-sealed', 'with the text published as written, a relay can read it', [['/src/appeals.js', 'boxes[reader] = await this._seal(reader, words);', 'boxes[reader] = words;']]],
    ['appeal-stranger', 'with any signer taken as the person acted on, a stranger fills the queue', [['/src/appeals.js', 'event.pubkey !== action.target || tagged', 'tagged'], ['/src/appeals.js', "const people = new Set(", "const people = new Set([...state.banned]); const unused = new Set("]]],
    ['appeal-forged', 'with anyone allowed to answer, a member empties the queue', [['/src/appeals.js', 'export const mayAnswer = (state, pubkey, action) => ', 'export const mayAnswer = (state, pubkey, action) => true || ']]],
    ['appeal-once', 'with answers not counted, a rewritten appeal comes back', [['/src/appeals.js', 'if (appeal && !answerOf(', 'if (appeal || !answerOf(']]],
    ['appeal-lift', 'with the lift left out, an accepted person stays banned', [['/src/appeals.js', "await this.bans.unban(serverId, action.target);", 'void 0;']]],
    ['appeal-audit', 'with nothing recorded, the audit log lacks the answer', [['/src/appeals.js', "await this.audit.record(serverId, 'appeal-answered'", "void ('appeal-answered'"]]],
  ];
  let all = true;
  for (const [expect, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page) }, expect }) && all;
  console.log(all ? 'APPEALS_RED_OK ' + cases.length : 'APPEALS_RED_FAIL');
  process.exit(all ? 0 : 1);
}

const WORDS = 'it was my cat on the keyboard';
let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Appeals');
  const ids = await rig.channelOf(owner);
  const member = await rig.joinServer(ids.server);
  const other = await rig.joinServer(ids.server);
  const memberKey = (await rig.channelOf(member)).pubkey;
  const menu = (page, label) => page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) });
  const serverMenu = async (page) => { await page.keyboard.press('Escape'); await page.locator('.ca-rail-servers a[aria-label="Appeals"]').first().click({ button: 'right' }); await page.locator('.ds-ep-ctxmenu').first().waitFor({ timeout: 8000 }); };
  const act = (page) => page.locator('.cm-composer-act');
  const rows = owner.locator('#appealQueueList [data-target]');
  const waiting = () => owner.evaluate((s) => window.__zellous.wireweave.appeals.queue(s).length, ids.server);
  const banned = () => owner.evaluate(([s, p]) => window.__zellous.wireweave.bans.isBanned(s, p), [ids.server, memberKey]);
  const ban = () => owner.evaluate(([s, p]) => window.nostrBans.ban(s, p), [ids.server, memberKey]);
  const openQueue = async () => { await serverMenu(owner); await menu(owner, 'Appeals \\(\\d+\\)').click(); };
  const shutQueue = () => owner.locator('#appealQueueModal button', { hasText: 'Close' }).click();
  const send = async (words) => {
    await act(member).click({ timeout: 20000 });
    await member.locator('#appealText').fill(words);
    await member.locator('#appealModal button', { hasText: /^Send/ }).click();
  };
  const forge = (page, head, body) => page.evaluate(async ([server, person, head, body]) => {
    const ww = window.__zellous.wireweave;
    const action = ww.roles.policy.state(server).actions.find((a) => a.target === person && a.type === 'ban');
    ww.pool.publish(await ww.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', head + ':' + server + ':' + action.id], ['s', server], ['t', 'zellous-appeal:' + server]], content: JSON.stringify(body) }));
  }, [ids.server, memberKey, head, body]);
  const onRelays = () => other.evaluate((server) => new Promise((resolve) => {
    const ww = window.__zellous.wireweave;
    const found = [];
    ww.pool.subscribe('witness-appeals', [{ kinds: [30078], '#t': ['zellous-appeal:' + server] }], (e) => found.push(e.content));
    setTimeout(() => { ww.pool.unsubscribe('witness-appeals'); resolve(found); }, 3000);
  }), ids.server);

  at = 'ban';
  check('a member who is not acted on is offered no appeal', (await act(member).count()) === 0);
  await ban();
  check('a banned member is told at the composer and offered an appeal', await eventually(async () => (await act(member).innerText().catch(() => '')) === 'Appeal') && /You are banned here/.test((await member.locator('.ds-g3-comp textarea').getAttribute('placeholder')) || ''));
  await other.waitForFunction(([s, p]) => window.__zellous.wireweave.bans.isBanned(s, p), [ids.server, memberKey], { timeout: 20000 });

  at = 'stranger';
  await forge(other, 'zellous-appeal', { v: 1, boxes: {} });
  await openQueue();
  await wait(4000);
  check('appeal-stranger an appeal from someone not acted on does not appear', (await rows.count()) === 0);

  at = 'send';
  await send(WORDS);
  check('the member is told it was sent', await eventually(async () => (await act(member).innerText().catch(() => '')) === 'Appeal sent'));
  check('a banned member appeals by clicks and the owner reads the text', await eventually(async () => (await rows.count()) === 1 && (await rows.first().innerText()).includes(WORDS)));
  const held = await onRelays();
  check('appeal-sealed no relay holds a readable text', held.length > 0 && !held.some((c) => c.includes('cat on the keyboard')), held.length + ' records');
  await serverMenu(other);
  check('a member without powers is offered no appeal queue', (await menu(other, 'Appeals.*').count()) === 0 && (await menu(other, 'Copy invite link').count()) === 1);
  await other.keyboard.press('Escape');

  at = 'forged';
  await forge(other, 'zellous-appeal-answer', { v: 1, answer: 'declined', upTo: Math.floor(Date.now() / 1000) });
  await wait(4000);
  check('appeal-forged an answer signed without the power is ignored', (await waiting()) === 1);

  at = 'decline';
  await rows.first().getByRole('textbox', { name: 'Note to the person' }).fill('ask again never');
  await rows.first().getByRole('button', { name: 'Decline' }).click();
  check('declining empties the queue and the ban stays', await eventually(async () => (await waiting()) === 0) && await banned());
  check('the member sees the answer and the note', await eventually(async () => (await act(member).innerText().catch(() => '')) === 'Appeal declined'));
  await act(member).click();
  check('the note is readable by the person', await eventually(async () => (await member.locator('#appealNote').innerText().catch(() => '')) === 'ask again never') && (await member.locator('#appealText').count()) === 0);
  await member.locator('#appealModal button', { hasText: 'Close' }).click();
  await wait(1100);
  await forge(member, 'zellous-appeal', { v: 1, boxes: {} });
  await wait(4000);
  check('appeal-once after an answer a second version does not return', (await waiting()) === 0);
  await shutQueue();

  at = 'accept';
  await owner.evaluate(([s, p]) => window.nostrBans.unban(s, p), [ids.server, memberKey]);
  await member.waitForFunction(([s, p]) => !window.__zellous.wireweave.bans.isBanned(s, p), [ids.server, memberKey], { timeout: 20000 });
  await wait(1100);
  await ban();
  check('a new ban may be appealed once more', await eventually(async () => (await act(member).innerText().catch(() => '')) === 'Appeal'));
  await send('second time');
  await openQueue();
  await eventually(async () => (await rows.count()) === 1);
  await rows.first().getByRole('button', { name: 'Accept and lift' }).click({ timeout: 8000 }).catch(() => {});
  check('appeal-lift accepting lifts the ban', await eventually(async () => !(await banned())));
  const back = await eventually(async () => (await member.locator('.ds-g3-comp textarea').isEnabled()));
  await member.locator('.ds-g3-comp textarea').fill('I am back', { timeout: 5000 }).catch(() => {});
  await member.keyboard.press('Enter');
  check('the person can post again', back && await eventually(async () => (await owner.locator('.ds-g3-msg', { hasText: 'I am back' }).count()) === 1));
  const types = () => owner.evaluate((s) => window.__zellous.wireweave.audit.read(s).then((r) => r.entries.filter((e) => e.standing === 'holds').map((e) => e.type)), ids.server);
  check('appeal-audit the lift and the answer are in the audit log', await eventually(async () => { const t = await types(); return t.includes('unban') && t.includes('appeal-answered'); }), (await types()).join(' '));
  at = 'expiry';
  await owner.evaluate(([s, p]) => window.nostrBans.timeout(s, p, 0.25), [ids.server, memberKey]);
  const locked = await eventually(async () => (await member.locator('.ds-g3-comp textarea').isDisabled()), 10000);
  const said = (await member.locator('.ds-g3-comp textarea').getAttribute('placeholder').catch(() => '')) || '';
  check('a timed out person is told when it ends', /timed out until \d/.test(said), said);
  check('a timeout locks the composer and it opens again when the time is up', locked && await eventually(async () => (await member.locator('.ds-g3-comp textarea').isEnabled()), 30000), 'locked ' + locked);
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'APPEALS_FAIL ' + failed.length : 'APPEALS_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
