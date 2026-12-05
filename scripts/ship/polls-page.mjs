import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

// Polls and event reminders by clicks from the first screen, two browsers: an owner and a member.
if (process.argv.includes('--red')) {
  const results = [
    ['with closing not offered', ['/modules/polls/index.js', 'if (p) return closePoll(p)', 'if (!p) return closePoll(p)'], 'poll-ui-close'],
    ['with the place of a poll not told', ['/adapter/chat.js', 'pollPlace(m, serverId, window.state.currentChannelId, p.question)', 'null'], 'poll-ui-run'],
    ['with no reminder offered', ['/modules/events/index.js', 'if (going) offerEventReminder(', 'if (!going) offerEventReminder('], 'poll-ui-remind'],
    ['with notices drawn under an open panel', ['/features/reminders.js', 'onClick: keep, overPanel: true', 'onClick: keep'], 'poll-ui-remind'],
  ].map(([name, change, expect]) => redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change]) }, expect }));
  console.log(results.every(Boolean) ? 'POLLS_PAGE_RED_OK ' + results.length : 'POLLS_PAGE_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Poll house');
  const ids = await rig.channelOf(owner);
  await owner.evaluate((s) => window.__zellous.wireweave.roles.saveRole(s, { id: 'caller', name: 'Caller', position: 100, allow: [] }), ids.server);
  const member = await rig.joinServer(ids.server);
  const say = async (page, text) => { const box = page.locator('.ds-g3-comp textarea').first(); await box.fill(text); await box.press('Enter'); };
  const card = (page, q) => page.locator('.ds-g3-pollcard', { hasText: q }).first();
  const text = async (page, q) => (await card(page, q).innerText({ timeout: 2000 }).catch(() => '')).replace(/\s+/g, ' ');
  const reads = (page, q, re) => eventually(async () => re.test(await text(page, q)), 20000);

  at = 'make';
  await say(owner, '/poll Which bird | heron | owl');
  const shown = await reads(member, 'Which bird', /0 votes/) && await reads(owner, 'Which bird', /0 votes/);
  await card(member, 'Which bird').locator('.ds-g3-pollo', { hasText: 'owl' }).click();
  const counted = await reads(owner, 'Which bird', /owl 1 · 100% 1 vote/);
  check('poll-ui-vote a poll typed by one is voted on by another and counted for both, and says it is not a secret ballot', shown && counted && /Not a secret ballot/.test(await text(member, 'Which bird')) && !/Close poll/.test(await text(member, 'Which bird')), await text(member, 'Which bird'));

  at = 'close';
  await card(owner, 'Which bird').getByRole('button', { name: 'Close poll' }).click({ timeout: 8000 });
  await owner.getByRole('button', { name: 'Close poll' }).last().click({ timeout: 8000 }).catch(() => {});
  const closed = await reads(member, 'Which bird', /1 vote · Closed by .* final/);
  await card(member, 'Which bird').locator('.ds-g3-pollo', { hasText: 'heron' }).click({ force: true }).catch(() => {});
  await wait(2500);
  const after = await text(owner, 'Which bird');
  check('poll-ui-close its author closes it, both read the final result, and pressing an answer afterwards changes nothing', closed && /1 vote · Closed/.test(after) && /heron 0/.test(after), after);

  at = 'limit';
  await say(owner, '/poll Callers only | yes | no');
  await reads(member, 'Callers only', /0 votes/);
  await card(owner, 'Callers only').getByRole('button', { name: /Who may vote/ }).click({ timeout: 15000 });
  await owner.locator('#pollLimitModal label', { hasText: 'Caller' }).first().click();
  await owner.locator('#pollLimitModal').getByRole('button', { name: 'Limit the poll' }).click();
  const limited = await reads(member, 'Callers only', /your roles are not among those who vote.*Only these roles vote: Caller/);
  await card(member, 'Callers only').locator('.ds-g3-pollo', { hasText: 'yes' }).click({ force: true }).catch(() => {});
  await wait(2000);
  check('poll-ui-limit its author limits it to a role before anyone votes; a person without it is told so and not counted', limited && /^.*0 votes/.test(await text(owner, 'Callers only')), await text(member, 'Callers only'));

  at = 'remind';
  const open = async (page) => { await page.locator('a', { hasText: /^(\d+ )?Events?(LIVE)?$/ }).first().click(); await page.locator('.ds-g3-evm').waitFor({ timeout: 10000 }); };
  await open(owner);
  await owner.locator('input[data-evt="title"]').fill('heron supper');
  await owner.locator('.ds-g3-evc [role="button"]', { hasText: 'Schedule' }).click();
  await open(member);
  const event = member.locator('.ds-g3-ev', { hasText: 'heron supper' });
  await event.waitFor({ timeout: 20000 });
  const said = await member.locator('.ds-g3-evm').innerText();
  await event.locator('[role="button"]', { hasText: 'Interested' }).click();
  await member.locator('#uiToast').getByRole('button', { name: 'Remind me 15 min before' }).click({ timeout: 10000 }).catch(() => {});
  const kept = () => member.evaluate(() => JSON.parse(localStorage.getItem('zellous-reminders') || '[]').map((r) => ({ text: r.text, in: Math.round((r.at - Date.now()) / 60000) })));
  await wait(500);
  const list = await kept();
  check('poll-ui-remind saying you are interested offers a reminder kept on this device, and the panel says nothing reminds while the app is closed', /nothing reminds you while Zellous is closed/.test(said) && list.length === 1 && /heron supper/.test(list[0].text) && list[0].in >= 40 && list[0].in <= 46, JSON.stringify(list));
  at = 'phone';
  await member.setViewportSize({ width: 390, height: 780 });
  await event.locator('[role="button"]', { hasText: 'Interested' }).click();
  await wait(2500);
  await event.locator('[role="button"]', { hasText: 'Interested' }).click();
  const offer = member.locator('#uiToast');
  await offer.waitFor({ timeout: 10000 });
  await wait(600);
  const clear = await member.evaluate(() => { const at = (el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && (hit === el || el.contains(hit)); }; return { offer: at(document.querySelector('#uiToast button')), close: at(document.querySelector('.ds-g3-evx')) }; });
  check('poll-ui-phone on a phone the offer can be pressed and the panel can still be closed while it shows', clear.offer && clear.close, JSON.stringify(clear));
  check('poll-ui-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('poll-ui-run reached the end', false, 'at ' + at + ': ' + String(e && e.message || e).split('\n')[0].slice(0, 500));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'POLLS_PAGE_FAIL ' + failed.length : 'POLLS_PAGE_OK');
process.exit(failed.length ? 1 : 0);

