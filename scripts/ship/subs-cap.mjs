import { createRequire } from 'node:module';
import net from 'node:net';
import { launchOptions, remapWebSockets, startDevServer } from './rig.mjs';
import { waitFor } from './wait-for.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const toolDir = new URL('../../../wireweave', import.meta.url).pathname;
const { WebSocketServer, WebSocket } = await import(toolDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(toolDir + '/src/ephemeral-relay.js');
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

const CAP = Number(process.env.SUB_CAP || 21);
const NOTICE = process.env.CAP_MODE === 'notice';
const devPort = await freePort();
const relayPort = await freePort();
const capPort = await freePort();
const relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
const stats = { refused: 0, most: 0, over: new Set() };
const capped = new WebSocketServer({ port: capPort, host: '127.0.0.1' });
capped.on('connection', (client) => {
  const open = new Set();
  const upstream = new WebSocket('ws://127.0.0.1:' + relayPort);
  const early = [];
  upstream.on('open', () => early.splice(0).forEach((m) => upstream.send(m)));
  upstream.on('message', (m) => { if (client.readyState === 1) client.send(m.toString()); });
  client.on('message', (data) => {
    const text = data.toString();
    const msg = JSON.parse(text);
    if (msg[0] === 'REQ') {
      if (!open.has(msg[1]) && open.size >= CAP) {
        stats.refused++;
        stats.over.add(msg[1].replace(/-[0-9a-f]{8,}.*$/, ''));
        return client.send(JSON.stringify(NOTICE ? ['NOTICE', 'ERROR: too many concurrent REQs'] : ['CLOSED', msg[1], 'rate-limited: too many concurrent subscriptions']));
      }
      open.add(msg[1]);
      stats.most = Math.max(stats.most, open.size);
    }
    if (msg[0] === 'CLOSE') open.delete(msg[1]);
    if (upstream.readyState === 1) upstream.send(text); else early.push(text);
  });
  client.on('close', () => upstream.close());
});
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
  await page.addInitScript(remapWebSockets, capPort);
  await page.goto(APP + query);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await page.locator('#frSkip').click({ timeout: 8000 }).catch(() => {});
  pages.push(page);
  return page;
};
const channel = (page, name) => page.locator('.ca-rail-channels a', { hasText: name }).first();
const serverMenu = async (page, name) => { await page.locator('.ca-rail-channels .shead').first().click(); await page.getByRole('menuitem', { name }).first().click(); };
const join = async (sid) => {
  const page = await open('&room=' + encodeURIComponent(sid));
  await page.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Skip setup' }).click({ timeout: 4000 }).catch(() => {});
  await page.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.name === 'topics'), sid, { timeout: 25000 });
  return page;
};
const post = async (page, title) => {
  await page.getByRole('button', { name: /new post/i }).first().click();
  await page.locator('#fpTitle').fill(title);
  await page.locator('#fpBody').fill('body of ' + title);
  await page.locator('#fpSubmit').click();
  await page.locator('#forumPostModal').waitFor({ state: 'detached', timeout: 15000 });
};
const shows = (page, text, ms) => page.locator('#app-main').getByText(text).first().waitFor({ timeout: ms }).then(() => true, () => false);
const subs = (page) => page.evaluate(() => window.__zellous.wireweave.pool.subs.size);

try {
  await waitFor(() => fetch(APP).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  browser = await chromium.launch({ ...launchOptions, args: [...launchOptions.args, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--mute-audio'] });
  at = 'create server and forum';
  const A = await open();
  await A.locator('.ca-rail-server-add:visible').first().click();
  const box = A.getByRole('dialog', { name: /Create a server/i });
  await box.locator('input[type=text], input:not([type])').first().fill('Cap');
  await box.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForFunction(() => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === 'Cap') && (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 });
  const sid = await A.evaluate(() => window.state.currentServerId);
  await serverMenu(A, /Create Channel/i);
  await A.selectOption('#ccType', 'forum');
  await A.locator('#ccName').fill('topics');
  await A.locator('#ccSubmit').click();
  await A.locator('#channelCreateModal').waitFor({ state: 'detached', timeout: 15000 });
  await channel(A, 'topics').click();
  await post(A, 'first forum post');
  check('the owner sees the post under the cap', await shows(A, 'first forum post', 10000));

  at = 'second member opens the forum once';
  const B = await join(sid);
  await wait(4000);
  await channel(B, 'topics').click();
  check('a member sees the post on first opening', await shows(B, 'first forum post', 8000), 'subscriptions held ' + (await subs(B)));

  at = 'third member in voice opens the forum once';
  const C = await join(sid);
  await C.locator('.ca-rail-channels a[title="General"]').first().click();
  await C.getByRole('button', { name: /^join/i }).first().click({ timeout: 3000 }).catch(() => {});
  await C.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 25000 });
  await wait(4000);
  await channel(C, 'topics').click();
  check('a member in a voice room sees the post on first opening', await shows(C, 'first forum post', 8000), 'subscriptions held ' + (await subs(C)));

  at = 'live under cap';
  await post(A, 'second forum post');
  check('a new post arrives live', await shows(C, 'second forum post', 8000));
  const cKey = await C.evaluate(() => window.state.nostrPubkey);
  await A.evaluate(([s, p]) => window.nostrBans.timeout(s, p, 10), [sid, cKey]);
  check('a timeout reaches the member under the cap', await eventually(() => C.evaluate(([s, p]) => window.nostrBans.isTimedOut(s, p), [sid, cKey]), 8000));
  check('the relay cap was exercised', stats.refused > 0 || stats.most >= CAP, 'most=' + stats.most + ' refused=' + stats.refused + ' ' + [...stats.over].join(','));
  const errs = pages.flatMap((p) => p.errs);
  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 6).join(' / '));
  for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: (process.env.OUT_DIR || '.') + '/sc-' + i + '.png' }).catch(() => {});
}
console.log('relay cap ' + CAP + (NOTICE ? ' (notice)' : ' (closed)') + ': most=' + stats.most + ' refused=' + stats.refused + ' over=' + [...stats.over].join(','));
console.log(failed.length ? 'SUBS_CAP_FAIL ' + failed.length : 'SUBS_CAP_OK');
try { await browser?.close(); } catch {}
try { dev.kill(); } catch {}
process.exit(failed.length ? 1 : 0);
