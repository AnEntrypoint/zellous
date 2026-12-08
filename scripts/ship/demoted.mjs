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
  return page;
};
const general = async (page) => { await page.locator('.ca-rail-channels a', { hasText: 'general' }).first().click(); };
const say = async (page, text) => { const box = page.locator('.ds-g3-comp textarea'); if (await box.fill(text, { timeout: 8000 }).then(() => true, () => false)) await box.press('Enter'); };
const message = (page, text) => page.locator('.ds-g3-msg', { hasText: text }).first();
const sees = (page, text, ms = 15000) => message(page, text).waitFor({ timeout: ms }).then(() => true, () => false);
const author = (page, text) => message(page, text).locator('.ds-g3-who').first();
const item = (page, name) => page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + name + '$') }) });
const menuOn = async (page, text) => {
  await page.keyboard.press('Escape');
  await author(page, text).click({ button: 'right', timeout: 8000 });
  await page.locator('.ds-ep-ctxmenu').waitFor({ timeout: 5000 });
};
const setRole = async (page, text, role) => { await menuOn(page, text); await item(page, 'Roles').click(); await item(page, role).click(); await page.keyboard.press('Escape'); };
const timeoutByClicks = async (page, text) => {
  await menuOn(page, text);
  await item(page, 'Timeout').click();
  await item(page, '10 minutes').click();
  await page.getByRole('button', { name: 'Timeout', exact: true }).click();
};
const join = async (sid) => {
  const page = await open('&room=' + encodeURIComponent(sid));
  pages.push(page);
  await page.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Skip setup' }).click({ timeout: 4000 }).catch(() => {});
  await page.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.name === 'general'), sid, { timeout: 20000 });
  await general(page);
  return page;
};
const timedOut = (page, sid, pk) => page.evaluate(([s, p]) => window.nostrBans.isTimedOut(s, p), [sid, pk]);

try {
  await waitFor(() => fetch(APP).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  browser = await chromium.launch({ ...launchOptions, args: [...launchOptions.args, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--mute-audio'] });
  at = 'create server';
  const A = await open();
  pages.push(A);
  await A.locator('.ca-rail-server-add:visible').first().click();
  const box = A.getByRole('dialog', { name: /Create a server/i });
  await box.locator('input[type=text], input:not([type])').first().fill('Ranks');
  await box.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForFunction(() => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === 'Ranks') && (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 });
  const sid = await A.evaluate(() => window.state.currentServerId);
  await general(A);
  await A.evaluate(() => { window.__audit = []; window.__zellous.wireweave.bans.addEventListener('audit', (e) => window.__audit.push(e.detail.entry.ns)); window.__updates = 0; window.__zellous.wireweave.bans.addEventListener('updated', () => window.__updates++); });
  at = 'members join';
  const B = await join(sid);
  const C = await join(sid);
  const bKey = await B.evaluate(() => window.state.nostrPubkey);
  const cKey = await C.evaluate(() => window.state.nostrPubkey);
  await say(B, 'hello from the second member');
  await say(C, 'hello from the third member');
  at = 'owner sees both';
  check('the owner sees both members post', (await sees(A, 'hello from the second member')) && (await sees(A, 'hello from the third member')));

  at = 'make admin';
  await setRole(A, 'hello from the second member', 'Admin');
  check('the second member becomes an admin on their own screen', await eventually(() => B.evaluate((s) => window.serverRoles.isAdmin(s), sid), 10000));

  at = 'admin times out the member';
  await sees(B, 'hello from the third member');
  await timeoutByClicks(B, 'hello from the third member');
  check('the admin timeout reaches the member and the owner', (await eventually(() => timedOut(C, sid, cKey), 10000)) && (await eventually(() => timedOut(A, sid, cKey), 10000)));
  await say(C, 'sent while timed out');
  check('the timed-out member cannot get a message to the owner', !(await sees(A, 'sent while timed out', 4000)));

  at = 'owner demotes the admin';
  await menuOn(A, 'hello from the second member');
  await item(A, 'Roles').click();
  await item(A, 'Member').click();
  await A.locator('#keepActionsModal').getByRole('button', { name: 'Let them lapse', exact: true }).click({ timeout: 8000 });
  const t0 = Date.now();
  const lifted = (await eventually(async () => !(await timedOut(C, sid, cKey)), 5000)) && (await eventually(async () => !(await timedOut(A, sid, cKey)), 5000));
  check('within 5 s of the demotion the admin timeout no longer holds', lifted, (Date.now() - t0) + ' ms');
  await say(C, 'sent after the demotion');
  check('and the member message reaches the owner again', await sees(A, 'sent after the demotion', 8000));
  at = 'demoted menu';
  await sees(B, 'sent after the demotion');
  await menuOn(B, 'hello from the third member');
  const offered = await B.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-label').allInnerTexts();
  await B.keyboard.press('Escape');
  check('the demoted admin is offered no moderator actions', !offered.some((l) => /^(Timeout|Ban|Roles|Kick from server)$/.test(l.trim())), offered.join(', '));
  await evalPoll(B, async ({ sid, pk }) => {
    const ww = window.__zellous.wireweave;
    const at = Math.floor(Date.now() / 1000) + 30;
    await ww.pool.publishAndWait(await ww.auth.sign({ kind: 30078, created_at: at, tags: [['d', 'zellous-timeout:' + sid + ':' + pk], ['s', sid]], content: JSON.stringify({ action: 'timeout', pubkey: pk, expiry: at + 600 }) }));
  }, { sid, pk: cKey });
  check('a modified client of the demoted admin cannot time anyone out', !(await eventually(() => timedOut(A, sid, cKey), 4000)));

  const told = await A.evaluate(() => ({ audit: window.__audit.join(), updates: window.__updates }));
  check('the owner app was told of the timeout (update and audit entry)', told.updates > 0 && told.audit.includes('timeout'), JSON.stringify(told));

  at = 'fresh load';
  await A.reload();
  await A.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await A.locator('#frSkip').click({ timeout: 3000 }).catch(() => {});
  await A.waitForFunction((s) => (window.state.servers || []).some((v) => v.id === s), sid, { timeout: 20000 });
  if ((await A.evaluate(() => window.state.currentServerId)) !== sid) await A.locator('.ca-rail-server[title="Ranks"], [aria-label="Ranks"]').first().click();
  await general(A);
  check('a freshly loaded owner agrees', (await sees(A, 'sent after the demotion')) && !(await timedOut(A, sid, cKey)));

  at = 'owner times out the member';
  await timeoutByClicks(A, 'hello from the third member');
  check('the owner timeout holds', await eventually(() => timedOut(C, sid, cKey), 10000));
  await C.locator('.ca-rail-channels a[data-channel^="general-voice"], .ca-rail-channels a[title="General"]').first().click();
  await C.getByRole('button', { name: /^join/i }).first().click({ timeout: 3000 }).catch(() => {});
  await wait(4000);
  const inVoice = await C.evaluate(() => window.state.voiceConnected === true);
  const offers = await C.locator('.ds-g3-shrow', { hasText: 'Share a page' }).count();
  check('a timed-out member cannot stay in voice or start a page share', !inVoice && offers === 0, 'voice=' + inVoice + ' share rows=' + offers);
  const errs = pages.flatMap((p) => p.errs);
  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 6).join(' / '));
  for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: (process.env.OUT_DIR || '.') + '/dm-' + i + '.png' }).catch(() => {});
}
console.log(failed.length ? 'DEMOTED_FAIL ' + failed.length : 'DEMOTED_OK');
try { await browser?.close(); } catch {}
try { dev.kill(); } catch {}
process.exit(failed.length ? 1 : 0);
