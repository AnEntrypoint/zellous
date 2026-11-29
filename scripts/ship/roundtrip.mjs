import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import net from 'node:net';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
import { evalPoll } from './eval-poll.mjs';
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const { WebSocketServer } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(wireweaveDir + '/src/ephemeral-relay.js');
const launchOptions = { headless: true, args: ['--no-sandbox'], ...(process.env.CHROME_EXE ? { executablePath: process.env.CHROME_EXE } : {}) };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const until = async (fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await wait(200); } return false; };

const devPort = await freePort();
const relayPort = await freePort();
const relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
const dev = spawn('node', ['scripts/dev-server.mjs'], { cwd: new URL('../..', import.meta.url).pathname, env: { ...process.env, ZELLOUS_LOCAL_DEPS: '1', PORT: String(devPort) }, stdio: 'ignore' });
let browser;
const finish = async (code) => { try { await browser?.close(); } catch {} try { dev.kill(); } catch {} try { relay.close?.(); } catch {} process.exit(code); };
const step = async (name, fn) => {
  const t = Date.now();
  let detail;
  try { detail = await fn(); } catch (e) { console.log('ROUNDTRIP_FAIL step=' + name + ' ' + String(e.message).split('\n')[0]); await finish(1); }
  console.log('ok   ' + name + ' (' + (Date.now() - t) + ' ms)' + (detail ? '  ' + detail : ''));
};
const need = (cond, message) => { if (!cond) throw new Error(message); };

try {
  for (let i = 0; i < 40; i++) { const up = await fetch('http://127.0.0.1:' + devPort + '/nostr-chat/').then((r) => r.ok).catch(() => false); if (up) break; await wait(250); }
  browser = await chromium.launch(launchOptions);
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript((port) => { const W = window.WebSocket; window.WebSocket = function (u, p) { return new W('ws://127.0.0.1:' + port, p); }; window.WebSocket.prototype = W.prototype; Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 }); }, relayPort);
  await page.goto('http://127.0.0.1:' + devPort + '/nostr-chat/?local=1');
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await page.getByText('Continue without a backup').click().catch(() => {});
  await page.evaluate(() => { window.stateSignals.setupOpen.value = false; });

  const name = 'rt-' + Date.now().toString(36);
  const renamed = name + '-b';
  const topic = 'topic ' + Date.now().toString(36);
  const serverRow = (id) => page.evaluate((sid) => { const s = (window.state.servers || []).find((x) => x && x.id === sid); return s ? { name: s.name } : null; }, id);
  const railHas = (n) => page.evaluate((label) => [...document.querySelectorAll('.ca-rail-servers a')].some((a) => a.getAttribute('aria-label') === label), n);
  let sid;

  await step('create', async () => {
    sid = await evalPoll(page, async (n) => { await window.__zellous.servers.create(n); return window.state.currentServerId; }, name);
    need(sid && sid.includes(':'), 'create returned no server id: ' + sid);
    need(await until(async () => (await serverRow(sid))?.name === name), 'window.state.servers never listed ' + name);
    need(await until(() => railHas(name)), 'rail never showed ' + name);
    return sid.slice(0, 12);
  });

  await step('open Server Settings', async () => {
    await page.click('.shead');
    await page.click('.ds-g3-smenu [role=menuitem]:has-text("Server Settings")');
    need(await until(() => page.locator('.ds-g3-sform input[aria-label="server name"]:visible').count().then((n) => n > 0)), 'Server Settings did not open');
    const fields = await page.evaluate(() => ({ name: document.querySelector('.ds-g3-sform input[aria-label="server name"]').value, text: document.querySelectorAll('.ds-g3-sform .ds-g3-srow input.ds-g3-tpc').length }));
    need(fields.name === name, 'Server Settings name field is ' + JSON.stringify(fields.name));
    need(fields.text > 0, 'Server Settings lists no text channel topic field');
    return JSON.stringify(fields);
  });

  await step('rename', async () => {
    const input = page.locator('.ds-g3-sform input[aria-label="server name"]');
    await input.fill(renamed);
    await input.press('Enter');
    need(await until(async () => (await serverRow(sid))?.name === renamed), 'window.state.servers kept the old name');
    need(await until(() => railHas(renamed)), 'rail kept the old name');
    need(await until(() => page.evaluate(() => document.querySelector('.shead span')?.textContent).then((t) => t === renamed)), 'server header kept the old name');
    return renamed;
  });

  await step('channel topic', async () => {
    const input = page.locator('.ds-g3-sform input.ds-g3-tpc').first();
    await input.fill(topic);
    await input.press('Enter');
    need(await until(() => page.evaluate((t) => (window.state.channels || []).some((c) => c && c.topic === t), topic)), 'window.state.channels never carried the new topic');
    return topic;
  });

  await step('delete for everyone', async () => {
    await page.click('.ds-g3-sform .ds-g3-srv-del');
    const field = page.locator('[role=alertdialog] input');
    await field.waitFor({ state: 'visible', timeout: 5000 });
    await field.fill(renamed);
    await page.click('[role=alertdialog] .ds-g3-evb-danger');
    need(await until(async () => !(await serverRow(sid))), 'window.state.servers still lists the deleted server');
    need(await until(async () => !(await railHas(renamed))), 'rail still shows the deleted server');
    const tombstoned = await evalPoll(page, (id) => window.__zellous.wireweave.servers.checkDeleted(id), sid);
    need(tombstoned, 'checkDeleted did not report the tombstone');
    return 'tombstone seen';
  });

  need(!errs.length, 'page errors: ' + errs.slice(0, 2).join(' | '));
  console.log('ROUNDTRIP_OK');
  await finish(0);
} catch (e) {
  console.log('ROUNDTRIP_FAIL step=setup ' + String(e.message).split('\n')[0]);
  await finish(1);
}
