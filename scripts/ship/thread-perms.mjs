import { createRequire } from 'node:module';
import net from 'node:net';
import { launchOptions, remapWebSockets, startDevServer } from './rig.mjs';
import { evalPoll } from './eval-poll.mjs';
import { waitFor } from './wait-for.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const toolDir = new URL('../../../wireweave', import.meta.url).pathname;
const { WebSocketServer } = await import(toolDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(toolDir + '/src/ephemeral-relay.js');
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const devPort = await freePort();
const relayPort = await freePort();
const relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
const dev = startDevServer(devPort, { env: { WIREWEAVE_DIR: wireweaveDir } });
const APP = 'http://127.0.0.1:' + devPort + '/nostr-chat/?local=1';
let browser;
let at = 'start';
const pages = [];
const failed = [];
const check = (name, ok, detail) => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const eventually = (fn, ms) => waitFor(fn, { timeout: ms, interval: 150, what: 'condition' }).then(() => true, () => false);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const open = async (query = '') => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['microphone'] });
  const page = await context.newPage();
  page.errs = [];
  page.on('pageerror', (e) => page.errs.push(e.message));
  await page.addInitScript(remapWebSockets, relayPort);
  await page.goto(APP + query);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await page.locator('#frSkip').click({ timeout: 8000 }).catch(() => {});
  pages.push(page);
  return page;
};
const say = async (page, text) => {
  // Under a send deny the composer is locked, so the post is pushed past it to reach the refusal underneath.
  if (await page.evaluate(() => { const t = document.querySelector('.ds-g3-comp textarea'); return !t || t.disabled || t.readOnly; })) return page.evaluate((words) => { window.chat.send(words); }, text);
  const box = page.locator('.ds-g3-comp textarea'); await box.fill(text); await box.press('Enter');
};
const message = (page, text) => page.locator('.ds-g3-msg', { hasText: text }).first();
const sees = (page, text, ms = 12000) => message(page, text).waitFor({ timeout: ms }).then(() => true, () => false);
const gone = (page, text, ms = 5000) => eventually(async () => (await page.locator('.ds-g3-msg', { hasText: text }).count()) === 0, ms);
const react = async (page, text, n) => { await message(page, text).hover(); await message(page, text).locator('.ds-g3-bar button[aria-label^="react "]').nth(n).click({ timeout: 4000 }); };
const pills = (page, text) => message(page, text).locator('.ds-g3-rx span[role="button"]:not([aria-label*="dd "])').count();
const toast = (page) => page.evaluate(() => document.getElementById('uiToast')?.textContent || '');
const toasted = (page, words) => eventually(async () => (await toast(page)).includes(words), 5000);
const clearToast = (page) => page.evaluate(() => document.getElementById('uiToast')?.remove());
const row = (page, id) => page.locator('.ca-rail-channels a[data-channel="' + id + '"]');
const go = (page, id) => row(page, id).first().click();
const threadsOf = (page) => page.evaluate(() => window.state.channels.filter((c) => c.parentChannelId).map((c) => c.id));
const moreMenu = async (page, text) => {
  await page.keyboard.press('Escape');
  await message(page, text).hover();
  await message(page, text).locator('.ds-g3-bar button[aria-label*="more" i]').first().click({ timeout: 4000 });
  await wait(400);
};
const offer = (page) => page.getByText('Reply in Thread', { exact: true });
const modified = (page, on) => page.evaluate((on) => {
  const ww = window.__zellous.wireweave;
  window.__gates ||= { r: ww.reactions.gate };
  ww.reactions.gate = on ? null : window.__gates.r;
  if (on) { ww.bans.sendRefusal = () => ''; ww.channels.canCreateThread = () => true; } else { delete ww.bans.sendRefusal; delete ww.channels.canCreateThread; }
}, on);

let A;
let sid;
let stamp = 0;
const rule = (target, who, { allow = [], deny = [] } = {}) => {
  stamp = Math.max(Math.floor(Date.now() / 1000), stamp + 1);
  return evalPoll(A, async ({ sid, target, who, allow, deny, at }) => {
    const ww = window.__zellous.wireweave;
    const signed = await ww.auth.sign({ kind: 30078, created_at: at, tags: [['d', 'zellous-override:' + sid + ':' + target + ':' + who], ['s', sid]], content: JSON.stringify({ allow, deny }) });
    ww.pool.publish(signed);
    ww.policy.ingest(sid, signed);
  }, { sid, target, who, allow, deny, at: stamp });
};
const settle = () => wait(1800);

try {
  await waitFor(() => fetch(APP).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  browser = await chromium.launch(launchOptions);
  at = 'create server';
  A = await open();
  await A.locator('.ca-rail-server-add:visible').first().click();
  const box = A.getByRole('dialog', { name: /Create a server/i });
  await box.locator('input[type=text], input:not([type])').first().fill('Branches');
  await box.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForFunction(() => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === 'Branches') && (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 });
  sid = await A.evaluate(() => window.state.currentServerId);
  const general = await A.evaluate(() => window.state.channels.find((c) => c.name === 'general').id);
  await go(A, general);
  at = 'member joins';
  const B = await open('&room=' + encodeURIComponent(sid));
  await B.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click();
  await B.waitForTimeout(1500);
  await B.getByRole('button', { name: 'Skip setup' }).click({ timeout: 4000 }).catch(() => {});
  await B.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.name === 'general'), sid, { timeout: 20000 });
  await go(B, general);
  const bKey = await B.evaluate(() => window.state.nostrPubkey);

  at = 'member starts a thread';
  await say(B, 'root words');
  check('both see the root message', await sees(A, 'root words'));
  await moreMenu(B, 'root words');
  await offer(B).click({ timeout: 5000 });
  await B.waitForFunction(() => !!window.state.currentChannel?.parentChannelId, null, { timeout: 20000 });
  const thread = await B.evaluate(() => window.state.currentChannel.id);
  await say(B, 'inside before');
  await eventually(async () => (await row(A, thread).count()) === 1, 15000);
  await go(A, thread);
  check('control: the owner reads the thread', await sees(A, 'inside before'));

  at = 'parent denies send';
  await wait(2500);
  await rule(general, bKey, { deny: ['send'] });
  await settle();
  await clearToast(B);
  await say(B, 'refused in thread');
  check('a send deny on the parent refuses writing in its thread and says why', (await toasted(B, 'permission')) && !(await sees(A, 'refused in thread', 3000)));
  await modified(B, true);
  await say(B, 'forced in thread');
  check('a modified client that writes there anyway is not shown', !(await sees(A, 'forced in thread', 4000)));
  await modified(B, false);
  check('what was written before the deny stays', (await message(A, 'inside before').count()) === 1);
  await A.reload();
  await A.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await A.locator('#frSkip').click({ timeout: 3000 }).catch(() => {});
  await A.waitForFunction((s) => (window.state.servers || []).some((v) => v.id === s), sid, { timeout: 20000 });
  if ((await A.evaluate(() => window.state.currentServerId)) !== sid) await A.locator('.ca-rail-servers a[aria-label="Branches"]').first().click();
  await eventually(async () => (await row(A, thread).count()) === 1, 20000);
  await go(A, thread);
  check('a freshly loaded owner reads the thread without the forced message', (await sees(A, 'inside before')) && !(await sees(A, 'forced in thread', 5000)));

  at = 'thread override';
  await rule(thread, bKey, { allow: ['send'] });
  await settle();
  await say(B, 'allowed in this thread');
  check('an allow on the thread itself reopens that thread', await sees(A, 'allowed in this thread'));
  await go(B, general);
  await clearToast(B);
  await say(B, 'still refused outside');
  check('while the parent stays refused', (await toasted(B, 'permission')) && !(await sees(A, 'still refused outside', 2000)));
  await rule(thread, bKey);
  await rule(general, bKey);
  await settle();

  at = 'parent denies react';
  await go(B, thread);
  await sees(B, 'allowed in this thread');
  await wait(1500);
  await rule(general, bKey, { deny: ['react'] });
  await settle();
  await clearToast(B);
  await react(B, 'inside before', 0);
  check('a react deny on the parent refuses reacting in the thread', (await toasted(B, 'permission to react')) && (await pills(B, 'inside before')) === 0);
  await rule(general, bKey);
  await settle();
  await react(B, 'inside before', 1);
  check('control: lifting it lets the member react there', await eventually(async () => (await pills(A, 'inside before')) >= 1, 8000));

  at = 'parent denies thread';
  await go(B, general);
  await go(A, general);
  await say(B, 'second root');
  await sees(B, 'second root');
  await wait(2000);
  await rule(general, bKey, { deny: ['thread'] });
  await settle();
  await moreMenu(B, 'second root');
  check('a thread deny takes the offer away', (await offer(B).count()) === 0);
  await B.keyboard.press('Escape');
  check('a thread started before the deny stays listed', (await threadsOf(A)).includes(thread));
  const before = (await threadsOf(A)).length;
  await modified(B, true);
  const forced = await evalPoll(B, async (parent) => {
    const ww = window.__zellous.wireweave;
    let sent = '';
    ww.pool.publish = (event) => { if (event.content.includes('forced branch')) sent = JSON.parse(event.content).id; return Object.getPrototypeOf(ww.pool).publish.call(ww.pool, event); };
    try { await ww.channels.createThread(parent, 'forced branch'); } finally { delete ww.pool.publish; }
    return sent;
  }, general);
  await wait(4000);
  check('a thread forced out by a modified client is not listed', !!forced && !(await threadsOf(A)).includes(forced) && (await threadsOf(A)).length === before, forced);
  await modified(B, false);
  await rule(general, bKey);
  await settle();
  await moreMenu(B, 'second root');
  check('control: lifting it brings the offer back', (await offer(B).count()) === 1);
  const errs = pages.flatMap((p) => p.errs);
  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 6).join(' / '));
  for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: (process.env.OUT_DIR || '.') + '/tp-' + i + '.png' }).catch(() => {});
}
console.log(failed.length ? 'THREAD_PERMS_FAIL ' + failed.length : 'THREAD_PERMS_OK');
try { await browser?.close(); } catch {}
try { dev.kill(); } catch {}
process.exit(failed.length ? 1 : 0);
