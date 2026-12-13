import { createRequire } from 'node:module';
import { writeFileSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { launchOptions, startDevServer } from './rig.mjs';
import { waitFor } from './wait-for.mjs';

// The numbers the maturity pass is judged by, taken the same way before and after. "live" is the deployed page over
// the real network with every relay answered by a relay on this host (nothing is published elsewhere); "local" is a
// seeded server on the dev server and that relay, so relay traffic repeats exactly. Prints METRIC lines and writes
// MEASURE_OUT (.ship/measure.json).
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const root = new URL('../..', import.meta.url).pathname;
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const NT = createRequire(wireweaveDir + '/package.json')('nostr-tools');
const { WebSocketServer, WebSocket } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(wireweaveDir + '/src/ephemeral-relay.js');
const { hexChannelId } = await import(wireweaveDir + '/src/channel-hex.js');
const PORT = Number(process.env.PORT || 5397);
const RPORT = Number(process.env.RELAY_PORT || 7697);
const WINDOW_MS = Number(process.env.WINDOW_MS || 60000);
const parts = (process.env.PARTS || 'size,live,local').split(',');
const LIVE_URL = 'https://anentrypoint.github.io/zellous/nostr-chat/';
const metrics = {};
const destinations = { http: new Set(), ws: new Set() };
const metric = (name, value, unit = '') => { metrics[name] = value; console.log('METRIC ' + name + ' ' + value + (unit ? ' ' + unit : '')); };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const kb = (n) => Math.round(n / 102.4) / 10;

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(dir + '/' + d.name) : [dir + '/' + d.name]));
const weigh = (name, list) => {
  let raw = 0, gz = 0;
  for (const f of list) { const body = readFileSync(f); raw += body.length; gz += gzipSync(body).length; }
  metric('size.' + name + '.files', list.length);
  metric('size.' + name + '.raw', kb(raw), 'KB');
  metric('size.' + name + '.gzip', kb(gz), 'KB');
};

const relay = new EphemeralRelay({ WebSocketServer, port: RPORT, negentropy: NT.nip77 });
// Of the default relays these three answered NIP-77 on 2026-12-05; the others are answered here as not knowing it.
const COMPARING = /\/\/(relay\.nostr\.net|purplerelay\.com|x\.kojira\.io)/;
const relayUrl = 'ws://127.0.0.1:' + RPORT;

// Every relay address the page dials is answered by the relay here; each connection is counted.
const countedRelays = async (context, tally) => {
  await context.routeWebSocket(/^wss?:/, (socket) => {
    const url = socket.url();
    if (url.startsWith('ws://127.0.0.1:' + PORT)) return socket.connectToServer();
    if (!url.startsWith(relayUrl)) destinations.ws.add(new URL(url).host);
    const link = { open: new Set(), seen: new Set() };
    tally.links.push(link);
    const behind = new WebSocket(relayUrl);
    const waiting = [];
    behind.on('open', () => waiting.splice(0).forEach((m) => behind.send(m)));
    behind.on('message', (data) => {
      const text = String(data);
      tally.in += Buffer.byteLength(text); tally.framesIn++;
      if (text.startsWith('["EVENT"')) {
        const id = (text.match(/"id":"([0-9a-f]{64})"/) || [])[1];
        const kind = (text.match(/"kind":(\d+)/) || [])[1];
        tally.events++;
        tally.kinds[kind] = (tally.kinds[kind] || 0) + Buffer.byteLength(text);
        const family = text.slice(10, text.indexOf('"', 10)).replace(/[0-9a-f]{8,}.*$/, '*').replace(/(\.q)?\d+$/, '');
        const from = (tally.families ||= {})[family] ||= { all: 0, copies: 0, from: {} };
        from.all++; from.from[new URL(url).host.slice(0, 10)] = (from.from[new URL(url).host.slice(0, 10)] || 0) + 1;
        if (tally.ids.has(id)) { from.copies++; tally.dup++; tally.dupBytes += Buffer.byteLength(text); } else tally.ids.add(id);
      }
      socket.send(text);
    });
    behind.on('error', () => socket.close());
    socket.onMessage((m) => {
      const text = String(m);
      tally.out += Buffer.byteLength(text); tally.framesOut++;
      const type = text.slice(2, text.indexOf('"', 2));
      tally.sent[type] = (tally.sent[type] || 0) + 1;
      if (type === 'REQ') { const sub = JSON.parse(text)[1]; link.open.add(sub); const family = sub.replace(/[0-9a-f]{8,}.*$/, '*').replace(/-\d+$/, ''); tally.subIds.add(family); const by = tally.reqs[family] || (tally.reqs[family] = { n: 0, bytes: 0 }); by.n++; by.bytes += Buffer.byteLength(text); }
      if (type === 'CLOSE') link.open.delete(JSON.parse(text)[1]);
      if (type.startsWith('NEG-') && (process.env.MEASURE_NO_COMPARE || !COMPARING.test(url))) return socket.send(JSON.stringify(['NOTICE', 'unknown message type: ' + type]));
      if (behind.readyState === 1) behind.send(text); else waiting.push(text);
    });
    socket.onClose(() => { link.open.clear(); behind.close(); });
  });
};
const blank = () => ({ links: [], in: 0, out: 0, framesIn: 0, framesOut: 0, events: 0, dup: 0, dupBytes: 0, ids: new Set(), kinds: {}, sent: {}, reqs: {}, subIds: new Set() });
const reset = (t) => Object.assign(t, { in: 0, out: 0, framesIn: 0, framesOut: 0, events: 0, dup: 0, dupBytes: 0, ids: new Set(), kinds: {}, sent: {}, reqs: {} });
const traffic = (name, t, ms) => {
  const per = (n) => Math.round(n * 60000 / ms);
  metric(name + '.in', kb(per(t.in)), 'KB/min');
  metric(name + '.out', kb(per(t.out)), 'KB/min');
  metric(name + '.framesIn', per(t.framesIn), '/min');
  metric(name + '.framesOut', per(t.framesOut), '/min');
  metric(name + '.reqSent', per(t.sent.REQ || 0), '/min');
  metric(name + '.published', per(t.sent.EVENT || 0), '/min');
  metric(name + '.events', per(t.events), '/min');
  metric(name + '.duplicateShare', t.events ? Math.round(100 * t.dup / t.events) : 0, '% of events');
  metric(name + '.duplicateBytes', kb(per(t.dupBytes)), 'KB/min');
  console.log('INFO ' + name + ' requests ' + JSON.stringify(Object.entries(t.reqs).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 12).map(([k, v]) => [k, v.n, kb(v.bytes)])));
  console.log('INFO ' + name + ' bytes by kind ' + JSON.stringify(Object.fromEntries(Object.entries(t.kinds).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [k, kb(v)]))));
};
const subs = (name, t) => {
  const open = t.links.map((l) => l.open.size).filter((n) => n > 0);
  metric(name + '.relayConnections', open.length);
  metric(name + '.openSubscriptions', Math.max(0, ...open), 'per relay, most');
  metric(name + '.openSubscriptionsAll', open.reduce((a, b) => a + b, 0), 'all relays');
};

const countTimers = () => {
  const c = window.__timers = { fired: 0, frames: 0 };
  for (const name of ['setTimeout', 'setInterval']) { const real = window[name]; window[name] = (fn, ms, ...rest) => real(typeof fn === 'function' ? (...a) => { c.fired++; return fn(...a); } : fn, ms, ...rest); }
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (fn) => raf((t) => { c.frames++; fn(t); });
};
const cpuOf = async (cdp) => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
const heapOf = async (cdp) => { await cdp.send('HeapProfiler.collectGarbage'); const m = await cpuOf(cdp); return { heap: Math.round(m.JSHeapUsedSize / 104857.6) / 10, nodes: m.Nodes, listeners: m.JSEventListeners }; };
const probe = async (context, page) => { const cdp = await context.newCDPSession(page); await cdp.send('Performance.enable'); return cdp; };

const watchHttp = (context, tally) => {
  context.on('request', (r) => { const u = new URL(r.url()); if (/^https?:/.test(u.protocol) && u.hostname !== '127.0.0.1') destinations.http.add(u.host); });
  context.on('requestfinished', async (r) => { try { const s = await r.sizes(); const host = new URL(r.url()).host; tally.requests++; tally.bytes += s.responseBodySize + s.responseHeadersSize; tally.hosts[host] = (tally.hosts[host] || 0) + s.responseBodySize + s.responseHeadersSize; } catch {} });
};

const live = async (browser) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const tally = blank(); const http = { requests: 0, bytes: 0, hosts: {} };
  await countedRelays(context, tally);
  watchHttp(context, http);
  const page = await context.newPage();
  for (const pass of ['cold', 'warm']) {
    Object.assign(http, { requests: 0, bytes: 0, hosts: {} });
    const t0 = Date.now();
    if (pass === 'cold') await page.goto(LIVE_URL); else await page.reload();
    await page.waitForFunction(() => window.appReady === true, null, { timeout: 90000 });
    const readyMs = Date.now() - t0;
    await page.locator('.ds-g3-comp textarea').waitFor({ timeout: 30000 }).catch(() => {});
    const paint = await page.evaluate(() => ({ fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0), dcl: Math.round(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd) }));
    await pause(8000);
    metric('live.' + pass + '.ready', readyMs, 'ms');
    metric('live.' + pass + '.firstPaint', paint.fcp, 'ms');
    metric('live.' + pass + '.requests', http.requests);
    metric('live.' + pass + '.transferred', kb(http.bytes), 'KB');
    console.log('INFO live.' + pass + ' by host ' + JSON.stringify(Object.fromEntries(Object.entries(http.hosts).map(([h, n]) => [h, kb(n)]))));
  }
  await context.close();
};

const local = async (browser) => {
  const dev = devServer = startDevServer(PORT, { env: { WIREWEAVE_DIR: wireweaveDir } });
  const APP = 'http://127.0.0.1:' + PORT + '/nostr-chat/?local=1';
  await waitFor(() => fetch(APP).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server' });
  const open = async (query = '', tally = blank()) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await countedRelays(context, tally);
    watchHttp(context, { requests: 0, bytes: 0, hosts: {} });
    await context.addInitScript(countTimers);
    if (process.env.MEASURE_SAVER) await context.addInitScript(() => localStorage.setItem('zellous-pref-datasaver', '1'));
    const page = await context.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const t0 = Date.now();
    await page.goto(APP + query);
    await page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 });
    const readyMs = Date.now() - t0;
    await page.waitForFunction(() => !!window.state.nostrPubkey || !!document.querySelector('.ov-auth-panel'), null, { timeout: 30000 });
    await page.evaluate(() => { if (!window.state.nostrPubkey) { window.__zellous.firstVisit.make(); window.stateSignals.showAuthModal.value = false; } });
    await page.locator('#frSkip').click({ timeout: 8000 }).catch(() => {});
    return { context, page, tally, errors, readyMs };
  };
  const owner = await open();
  await owner.page.evaluate(async () => { await window.__zellous.servers.create('Measure den'); });
  await owner.page.waitForFunction(() => (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 30000 });
  const sid = await owner.page.evaluate(async () => { for (const n of ['alpha', 'beta', 'gamma', 'delta', 'epsilon']) await window.channelManager.create(n, 'text'); await window.channelManager.create('lounge', 'voice'); return window.state.currentServerId; });
  await pause(3000);
  const channels = await owner.page.evaluate(() => window.state.channels.map((c) => ({ id: c.id, name: c.name, type: c.type })));
  const general = channels.find((c) => c.name === 'general').id;

  const authors = Array.from({ length: 12 }, () => NT.generateSecretKey());
  const seeder = new WebSocket(relayUrl);
  await new Promise((r) => seeder.once('open', r));
  const send = (key, kind, tags, content, at = Math.floor(Date.now() / 1000)) => seeder.send(JSON.stringify(['EVENT', NT.finalizeEvent({ kind, created_at: at, tags, content }, key)]));
  authors.forEach((k, i) => send(k, 0, [], JSON.stringify({ name: 'author ' + i, about: 'a person who writes in the measured server' })));
  const now = Math.floor(Date.now() / 1000);
  const hexes = {};
  for (const c of channels.filter((x) => x.type !== 'voice')) {
    hexes[c.name] = await hexChannelId(c.id, sid);
    for (let i = 0; i < 80; i++) send(authors[i % 12], 42, [['e', hexes[c.name], '', 'root']], 'seeded line ' + i + ' in ' + c.name + ' with a sentence of ordinary length to carry', now - 3600 + i * 20);
  }
  await pause(4000);

  const member = await open('&room=' + encodeURIComponent(sid));
  await member.page.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click({ timeout: 30000 });
  await member.page.getByRole('button', { name: 'Skip setup' }).click({ timeout: 4000 }).catch(() => {});
  await member.page.locator('.ca-rail-channels a', { hasText: 'general' }).first().dispatchEvent('click', {}, { timeout: 20000 });
  await member.page.waitForFunction(() => (window.state.chatMessages || []).length >= 20, null, { timeout: 30000 });
  await pause(15000);
  metric('local.join.in', kb(member.tally.in), 'KB');
  metric('local.join.out', kb(member.tally.out), 'KB');
  metric('local.join.reqSent', member.tally.sent.REQ || 0);
  metric('local.join.events', member.tally.events);
  metric('local.join.duplicateShare', Math.round(100 * member.tally.dup / Math.max(1, member.tally.events)), '% of events');
  subs('local.join', member.tally);
  console.log('INFO join requests ' + JSON.stringify(Object.entries(member.tally.reqs).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 20).map(([k, v]) => [k, v.n, kb(v.bytes)])));
  console.log('INFO join events ' + JSON.stringify(Object.entries(member.tally.families || {}).sort((a, b) => b[1].all - a[1].all).slice(0, 14)));
  console.log('INFO join sent ' + JSON.stringify(member.tally.sent));
  console.log('INFO join subscriptions ' + [...member.tally.subIds].sort().join(' '));

  // The page as it is reloaded by someone who has been here.
  reset(member.tally); member.tally.links.length = 0;
  const t0 = Date.now();
  await member.page.reload();
  await member.page.waitForFunction(() => window.appReady === true && (window.state.chatMessages || []).length >= 20, null, { timeout: 60000 });
  metric('local.return.messagesShown', Date.now() - t0, 'ms');
  await pause(15000);
  metric('local.return.in', kb(member.tally.in), 'KB');
  metric('local.return.out', kb(member.tally.out), 'KB');

  const cdp = await probe(member.context, member.page);
  await pause(5000);
  const idle = async (name) => {
    reset(member.tally);
    const a = await cpuOf(cdp); const tm = await member.page.evaluate(() => ({ ...window.__timers }));
    await pause(WINDOW_MS);
    const b = await cpuOf(cdp); const tn = await member.page.evaluate(() => ({ ...window.__timers }));
    traffic(name, member.tally, WINDOW_MS);
    const per = (n) => Math.round(n * 60000 / WINDOW_MS);
    metric(name + '.cpu', per(Math.round((b.TaskDuration - a.TaskDuration) * 1000)), 'ms/min');
    metric(name + '.script', per(Math.round((b.ScriptDuration - a.ScriptDuration) * 1000)), 'ms/min');
    metric(name + '.timersFired', per(tn.fired - tm.fired), '/min');
    metric(name + '.frames', per(tn.frames - tm.frames), '/min');
    metric(name + '.layouts', per(b.LayoutCount - a.LayoutCount), '/min');
  };
  await idle('local.idle');
  const hide = (hidden) => member.page.evaluate((h) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  await hide(true);
  await pause(5000);
  await idle('local.hidden');
  await hide(false);
  await pause(3000);

  let said = 0;
  const talk = setInterval(() => { const k = authors[said % 12]; send(k, 20042, [['e', hexes.general]], ''); send(k, 42, [['e', hexes.general, '', 'root']], 'live line ' + said + ' with a sentence of ordinary length to carry'); said++; }, 3000);
  await idle('local.active');
  clearInterval(talk);

  const before = await heapOf(cdp);
  metric('local.memory.heap', before.heap, 'MB'); metric('local.memory.nodes', before.nodes); metric('local.memory.listeners', before.listeners);
  for (let round = 0; round < 4; round++) for (const name of ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'general']) { await member.page.locator('.ca-rail-channels a', { hasText: name }).first().dispatchEvent('click'); await pause(700); }
  for (let i = 0; i < 200; i++) send(authors[i % 12], 42, [['e', hexes.general, '', 'root']], 'burst line ' + i);
  await pause(8000);
  const after = await heapOf(cdp);
  metric('local.memory.heapAfterUse', after.heap, 'MB'); metric('local.memory.nodesAfterUse', after.nodes); metric('local.memory.listenersAfterUse', after.listeners);
  subs('local.afterUse', member.tally);
  // Is that growth kept? Back in a channel nothing was added to, then the same switching again, twice.
  const back = async (label) => {
    await member.page.locator('.ca-rail-channels a', { hasText: 'alpha' }).first().dispatchEvent('click');
    await pause(6000);
    const h = await heapOf(cdp);
    const shown = await member.page.evaluate(() => ({ messages: document.querySelectorAll('.ds-g3-msg').length, elements: document.getElementsByTagName('*').length }));
    metric('local.memory.nodes' + label, h.nodes); metric('local.memory.listeners' + label, h.listeners); metric('local.memory.heap' + label, h.heap, 'MB');
    metric('local.memory.messagesOnScreen' + label, shown.messages); metric('local.memory.elements' + label, shown.elements);
  };
  await back('Back');
  await member.page.locator('.ca-rail-channels a', { hasText: 'general' }).first().dispatchEvent('click');
  await pause(6000);
  const full = await member.page.evaluate(() => { const list = document.querySelectorAll('.ds-g3-msg'); return { messages: list.length, perMessage: list.length ? list[list.length - 2].getElementsByTagName('*').length : 0, elements: document.getElementsByTagName('*').length, held: (window.state.chatMessages || []).length }; });
  console.log('INFO general after use ' + JSON.stringify(full));
  // More arrives than the page draws or keeps: where does the open channel stop growing?
  for (let more = 0; more < 3; more++) { for (let i = 0; i < 200; i++) send(authors[i % 12], 42, [['e', hexes.general, '', 'root']], 'flood line ' + more + '.' + i); await pause(9000); }
  const flood = await heapOf(cdp);
  const top = await member.page.evaluate(() => ({ rows: document.querySelectorAll('.ds-g3-msg').length, held: (window.state.chatMessages || []).length }));
  metric('local.memory.rowsAtMost', top.rows); metric('local.memory.messagesKept', top.held); metric('local.memory.nodesFlooded', flood.nodes); metric('local.memory.listenersFlooded', flood.listeners); metric('local.memory.heapFlooded', flood.heap, 'MB');
  if (member.errors.length) console.log('INFO page errors ' + member.errors.slice(0, 3).join(' | '));
  seeder.close();
  await owner.context.close(); await member.context.close();
  dev.kill();
};

if (parts.includes('size')) {
  const docs = root + 'docs/';
  weigh('app-js', files(docs + 'js').filter((f) => f.endsWith('.js')));
  weigh('app-css', files(docs + 'css'));
  weigh('vendor', files(docs + 'vendor').filter((f) => /\.(m?js|css|wasm)$/.test(f)));
  weigh('wireweave', files(wireweaveDir + '/src').filter((f) => f.endsWith('.js')));
  weigh('design-bundle', [root + '../design/dist/247420.js', root + '../design/dist/247420.css']);
}
let browser;
let devServer;
let failedRun = false;
try {
  browser = await chromium.launch(launchOptions);
  if (parts.includes('live')) await live(browser);
  if (parts.includes('local')) await local(browser);
} catch (e) { failedRun = true; console.log('FAIL measure ' + String(e.stack || e).split('\n').slice(0, 4).join(' / ')); }
await browser?.close().catch(() => {});
devServer?.kill();
console.log('INFO destinations http ' + [...destinations.http].sort().join(' '));
console.log('INFO destinations ws ' + [...destinations.ws].sort().join(' '));
writeFileSync(process.env.MEASURE_OUT || root + '.ship/measure.json', JSON.stringify({ at: new Date().toISOString(), metrics, destinations: { http: [...destinations.http].sort(), ws: [...destinations.ws].sort() } }, null, 1));
console.log(failedRun ? 'MEASURE_FAIL' : 'MEASURE_OK');
process.exit(failedRun ? 1 : 0);
