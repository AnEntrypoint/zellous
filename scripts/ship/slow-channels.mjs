import { freshKey } from './rig.mjs';
import { createRequire } from 'node:module';
import net from 'node:net';
import { launchOptions, remapWebSockets, startDevServer } from './rig.mjs';
import { waitFor } from './wait-for.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const { WebSocketServer, WebSocket } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(wireweaveDir + '/src/ephemeral-relay.js');
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

const EOSE_DELAY_MS = Number(process.env.EOSE_DELAY_MS || 6000);
const devPort = await freePort();
const relayPort = await freePort();
const slowPort = await freePort();
const relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
const proxy = new WebSocketServer({ port: slowPort });
let held = 0;
proxy.on('connection', (client) => {
  const upstream = new WebSocket('ws://127.0.0.1:' + relayPort);
  const slow = new Set();
  const queued = [];
  upstream.on('open', () => { for (const m of queued.splice(0)) upstream.send(m); });
  client.on('message', (data) => {
    const text = String(data);
    if (text.startsWith('["REQ"') && text.includes('zellous-channels:')) slow.add(JSON.parse(text)[1]);
    if (upstream.readyState === WebSocket.OPEN) upstream.send(text); else queued.push(text);
  });
  upstream.on('message', (data) => {
    const text = String(data);
    const forward = () => { if (client.readyState === WebSocket.OPEN) client.send(text); };
    if (text.startsWith('["EOSE"') && slow.has(JSON.parse(text)[1])) { held++; setTimeout(forward, EOSE_DELAY_MS); } else forward();
  });
  client.on('close', () => upstream.close());
  upstream.on('close', () => client.close());
});

const dev = startDevServer(devPort);
let browser;
const failed = [];
const check = (name, ok, detail) => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const eventually = (fn, ms) => waitFor(fn, { timeout: ms, interval: 100, what: 'condition' }).then(() => true, () => false);

try {
  await waitFor(() => fetch('http://127.0.0.1:' + devPort + '/nostr-chat/').then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  browser = await chromium.launch(launchOptions);
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript(remapWebSockets, slowPort);
  await page.goto('http://127.0.0.1:' + devPort + '/nostr-chat/?local=1');
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await freshKey(page);

  const create = async (name) => {
    await page.locator('.ca-rail-server-add:visible').first().click();
    const box = page.getByRole('dialog', { name: /Create a server/i });
    await box.locator('input[type=text], input:not([type])').first().fill(name);
    await box.getByRole('button', { name: 'Create', exact: true }).click();
    await page.waitForFunction((n) => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === n), name, { timeout: 20000 });
  };
  const sendAndSee = async (label, text) => {
    const listed = await eventually(() => page.locator('.ca-rail-channels a:visible', { hasText: 'general' }).count().then((n) => n > 0), EOSE_DELAY_MS + 6000);
    check(label + ': the channel list appears', listed);
    await page.waitForTimeout(1000);
    const picked = await page.evaluate(() => ({ app: window.state.currentChannelId || null, protocol: window.__zellous.wireweave.currentChannelId || null }));
    check(label + ': a channel is selected once the list arrived', !!picked.protocol && picked.protocol === picked.app, JSON.stringify(picked));
    await page.screenshot({ path: (process.env.OUT_DIR || '.') + '/slow-' + label.replace(/ /g, '-') + '.png' });
    const composer = page.locator('.ds-g3-comp textarea');
    await composer.fill(text, { timeout: 8000 });
    await composer.press('Enter');
    const shown = await eventually(() => page.locator('.ds-g3-msg', { hasText: text }).count().then((n) => n > 0), 8000);
    const toast = await page.evaluate(() => document.querySelector('#uiToast')?.textContent || '');
    check(label + ': a message typed in the selected channel is sent and shown, with no channel click', shown, shown ? '' : 'toast ' + JSON.stringify(toast.slice(0, 120)));
  };

  await create('Slow One');
  await sendAndSee('first server', 'first words on a slow relay');
  await create('Slow Two');
  await sendAndSee('second server', 'words in the second server');
  check('the relay did hold the channel list answers', held > 0, held + ' held for ' + EOSE_DELAY_MS + ' ms');
  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, String(e && e.message).split('\n')[0]);
}
console.log(failed.length ? 'SLOW_CHANNELS_FAIL ' + failed.length : 'SLOW_CHANNELS_OK');
try { await browser?.close(); } catch {}
try { dev.kill(); } catch {}
process.exit(failed.length ? 1 : 0);
