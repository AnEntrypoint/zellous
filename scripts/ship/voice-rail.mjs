// The voice rail (who is in which voice room) on relays that hold fewer subscriptions than the app opens: a member
// is in a room, a newcomer joins the server, and the rail must name that member, with its subscriptions held on every
// relay and not waiting behind browsing ones.
import { createRequire } from 'node:module';
import net from 'node:net';
import { launchOptions, remapWebSockets, startDevServer } from './rig.mjs';
import { redRun } from './term-rig.mjs';
import { waitFor } from './wait-for.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const toolDir = new URL('../../../wireweave', import.meta.url).pathname;
const { WebSocketServer, WebSocket } = await import(toolDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(toolDir + '/src/ephemeral-relay.js');
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

if (process.argv.includes('--red')) {
  const old = [['voice-rooms-|edges-voice-rooms-|joined-server-', 'joined-server-'], ['pages-)/', 'pages-|voice-rooms-|edges-voice-rooms-)/']];
  const caught = redRun(process.argv[1], { name: 'with the voice rooms ranked among browsing subscriptions, some relays never hold them', env: { RAIL_MUTATIONS: JSON.stringify(old) }, expect: 'rail-held' });
  console.log(caught ? 'VOICE_RAIL_RED_OK 1' : 'VOICE_RAIL_RED_FAIL');
  process.exit(caught ? 0 : 1);
}

const CAP = Number(process.env.SUB_CAP || 12);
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
  const mutations = JSON.parse(process.env.RAIL_MUTATIONS || '[]');
  if (mutations.length) await context.route((url) => url.pathname.endsWith('/relay-pool.js'), async (route) => {
    const response = await route.fetch();
    let body = await response.text();
    for (const [from, to] of mutations) { if (!body.includes(from)) { console.log('MUTATION_MISSING ' + from); return route.abort(); } body = body.replace(from, () => to); }
    await route.fulfill({ response, body });
  });
  for (const [suffix, from, to] of mutations) await context.route((url) => url.pathname.endsWith(suffix), async (route) => { const response = await route.fetch(); const body = await response.text(); if (!body.includes(from)) { console.log('MUTATION_MISSING ' + suffix); return route.abort(); } await route.fulfill({ response, body: body.replace(from, () => to) }); });
  await page.goto(APP + query);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await page.locator('#frSkip').click({ timeout: 8000 }).catch(() => {});
  pages.push(page);
  return page;
};
const join = async (sid) => {
  const page = await open('&room=' + encodeURIComponent(sid));
  await page.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Skip setup' }).click({ timeout: 4000 }).catch(() => {});
  await page.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.name === 'general'), sid, { timeout: 25000 });
  return page;
};
let at2 = 'start';
try {
  await waitFor(() => fetch(APP).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  browser = await chromium.launch({ ...launchOptions, args: [...launchOptions.args, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--mute-audio'] });
  at2 = 'create';
  const A = await open();
  await A.locator('.ca-rail-server-add:visible').first().click();
  const box = A.getByRole('dialog', { name: /Create a server/i });
  await box.locator('input[type=text], input:not([type])').first().fill('Cap');
  await box.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForFunction(() => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === 'Cap') && (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 });
  const sid = await A.evaluate(() => window.state.currentServerId);
  at2 = 'voice';
  const B = await join(sid);
  await B.locator('.ca-rail-channels a[title="General"]').first().click();
  await B.getByRole('button', { name: /^join/i }).first().click({ timeout: 3000 }).catch(() => {});
  await B.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 25000 });
  await wait(6000);
  at2 = 'newcomer';
  const joined = Date.now();
  const C = await join(sid);
  const bKey = await B.evaluate(() => window.state.nostrPubkey);
  const name = (await C.evaluate((k) => window.chat.resolveProfile(k), bKey)).slice(0, 8);
  const listed = () => C.evaluate((n) => (document.querySelector('.ca-rail-channels').parentElement.innerText.split('VOICE CHANNELS')[1] || '').includes(n), name);
  const seen = await eventually(listed, 15000);
  check('rail-listed a newcomer sees who is in the voice room', seen, 'listed ' + (Date.now() - joined) + ' ms after following the invite, joining clicks included');
  await wait(3000);
  const relays = await C.evaluate(() => [...window.__zellous.wireweave.pool.relays.values()].map((r) => ({ held: [...r.subIds].filter((s) => /^(edges-)?voice-rooms-/.test(s)).length, queued: r.queue.length, max: r.maxReqs })));
  check('rail-held every relay holds the rail\u2019s subscriptions while browsing ones wait', relays.every((r) => r.held === 2) && relays.some((r) => r.queued > 0), JSON.stringify(relays));
  check('rail-capped the relay limit was exercised', stats.refused > 0, 'cap=' + CAP + ' most=' + stats.most + ' refused=' + stats.refused);
  check('rail-errors no page errors', !pages.flatMap((p) => p.errs).length, pages.flatMap((p) => p.errs).slice(0, 3).join(' | '));
} catch (e) {
  check('rail-run reached the end', false, at2 + ': ' + String(e && e.message || e).split('\n')[0].slice(0, 300));
} finally {
  await browser?.close();
  dev.kill?.();
}
console.log(failed.length ? 'VOICE_RAIL_FAIL ' + failed.length : 'VOICE_RAIL_OK');
process.exit(failed.length ? 1 : 0);
