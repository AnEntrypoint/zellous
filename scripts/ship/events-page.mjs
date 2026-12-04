import { check, createRig, eventually, failed, redRun } from './term-rig.mjs';

// The Events panel by clicks, two browsers: one makes an event, the other answers it, a manager cancels it.
if (process.argv.includes('--red')) {
  const results = [
    ['with Cancel offered only to the author', ['/modules/events/index.js', 'mine: e.canCancel,', 'mine: e.author === state.nostrPubkey,'], 'ev-ui-cancel'],
    ['without asking the library for the list', ['/features/events-feed.js', 'return events.watch(serverId, [channelId], onList);', 'return () => {};'], 'ev-ui-listed'],
  ].map(([name, change, expect]) => redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change]) }, expect }));
  console.log(results.every(Boolean) ? 'EVENTS_PAGE_RED_OK ' + results.length : 'EVENTS_PAGE_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Event house');
  const ids = await rig.channelOf(owner);
  const member = await rig.joinServer(ids.server);
  const open = async (page) => { await page.locator('a', { hasText: /^(\d+ )?Events?(LIVE)?$/ }).first().click(); await page.locator('.ds-g3-evm').waitFor({ timeout: 10000 }); };
  const card = (page, title) => page.locator('.ds-g3-ev', { hasText: title });
  const make = async (page, title) => { await page.locator('input[data-evt="title"]').fill(title); await page.locator('.ds-g3-evc [role="button"]', { hasText: 'Schedule' }).click(); };
  at = 'make';
  await open(member);
  await open(owner);
  await make(member, 'heron supper');
  check('ev-ui-listed an event one member schedules is listed to the other', await eventually(async () => (await card(owner, 'heron supper').count()) === 1 && (await card(member, 'heron supper').count()) === 1, 20000));
  at = 'answer';
  await card(owner, 'heron supper').locator('[role="button"]', { hasText: 'Interested' }).click();
  check('ev-ui-answer an answer is counted for both', await eventually(async () => /2 interested/.test(await card(member, 'heron supper').innerText()), 20000), (await card(member, 'heron supper').innerText()).replace(/\s+/g, ' '));
  at = 'cancel';
  await make(owner, 'owls at dusk');
  await eventually(async () => (await card(member, 'owls at dusk').count()) === 1, 20000);
  const cancel = (page, title) => card(page, title).locator('[role="button"]', { hasText: 'Cancel' });
  const offered = { mineToOwner: await cancel(owner, 'heron supper').count(), owners: await cancel(member, 'owls at dusk').count() };
  if (offered.mineToOwner) await cancel(owner, 'heron supper').click();
  check('ev-ui-cancel the owner may cancel a member\u2019s event, a member is offered no Cancel on another\u2019s', offered.mineToOwner === 1 && offered.owners === 0 && await eventually(async () => (await card(member, 'heron supper').count()) === 0, 20000), JSON.stringify(offered));
  check('ev-ui-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('ev-ui-run reached the end', false, 'at ' + at + ': ' + String(e && e.message || e).split('\n')[0].slice(0, 500));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'EVENTS_PAGE_FAIL ' + failed.length : 'EVENTS_PAGE_OK');
process.exit(failed.length ? 1 : 0);
