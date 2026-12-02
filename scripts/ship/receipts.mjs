import { startRig, stopRig, spawnPeer, closeAll, evalPoll, wait, report, failures, WITNESS_BASE } from './voice-room-rig.mjs';

if (WITNESS_BASE) { console.log('RECEIPTS_NOT_RUN: local rig only'); process.exit(0); }
const until = async (fn, limit = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < limit) { if (await fn()) return true; await wait(200); } return false; };

await startRig();
const peers = [await spawnPeer('A', { silent: true }), await spawnPeer('B', { silent: true })];
const [A, B] = peers;
try {
  await evalPoll(A.page, async () => { await window.__zellous.servers.create('Receipt Room'); });
  await wait(2000);
  const key = (p) => p.page.evaluate(() => window.state.nostrPubkey);
  const [a, b] = [await key(A), await key(B)];
  for (const p of peers) await evalPoll(p.page, async () => { await window.__zellous.wireweave.account.setPrivate({ privacy: { receipts: true } }); });
  report(await until(async () => (await Promise.all(peers.map((p) => p.page.evaluate(() => window.nostrAccount.receiptsOn())))).every(Boolean)), 'receipts: both have read receipts on');
  const send = (text) => evalPoll(B.page, async ([to, t]) => { await window.dm.send(to, t); }, [a, text]);
  const got = (text) => A.page.evaluate((t) => window.dm.messages.some((m) => m.text === t), text);
  const readThrough = (text) => B.page.evaluate(([to, t]) => { const m = window.dm.messages.find((x) => x.text === t); return !!m && window.dm.seenUpTo(to) >= Math.floor(m.timestamp / 1000) * 1000; }, [a, text]);
  const home = () => A.page.locator('.ca-rail-servers a:visible').first().click();
  await send('first private line');
  report(await until(() => got('first private line')), 'receipts: the message arrives');
  await home(); await wait(500);
  await A.page.locator('.ca-rail-channels a, .ca-rail-channels button', { hasText: /npub/ }).first().click();
  report(await until(() => readThrough('first private line')), 'receipts: reading the open conversation tells the sender');
  await A.page.locator('.ca-rail-servers a[title="Receipt Room"]:visible, .ca-rail-servers a[aria-label="Receipt Room"]:visible').first().click();
  await until(() => A.page.evaluate(() => window.state.homeMode === false));
  await wait(1500);
  await send('second line while away');
  report(await until(() => got('second line while away')), 'receipts: a message arrives while the reader is on a server');
  await wait(6000);
  report(!(await readThrough('second line while away')), 'receipts: no read receipt is sent for a conversation that is not on screen');
  await home();
  report(await until(() => readThrough('second line while away')), 'receipts: going back to direct messages sends it');
} finally { await closeAll(peers); stopRig(); }
console.log(failures.length ? 'RECEIPTS_FAIL ' + failures.length : 'RECEIPTS_OK');
process.exit(failures.length ? 1 : 0);
