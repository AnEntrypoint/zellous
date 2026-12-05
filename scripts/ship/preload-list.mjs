import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { answerRelays, launchOptions, startDevServer } from './rig.mjs';
import { waitFor } from './wait-for.mjs';

// What a first visit loads before the app is ready, in the order it is asked for. The deploy puts a preload hint for
// each into the page, so they are fetched at once instead of one import after another. A name that has gone is left
// out at deploy; a new one is only fetched later, as before. Without --check the list is written.
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const { WebSocketServer, WebSocket } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(wireweaveDir + '/src/ephemeral-relay.js');
const LIST = new URL('./preload.json', import.meta.url);
const free = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const port = await free();
const relayPort = await free();
const relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
const dev = startDevServer(port, { env: { WIREWEAVE_DIR: wireweaveDir } });
const browser = await chromium.launch(launchOptions);
let found = null;
try {
  const url = 'http://127.0.0.1:' + port + '/nostr-chat/?local=1';
  await waitFor(() => fetch(url).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server' });
  const context = await browser.newContext();
  await answerRelays(context, relayPort, WebSocket);
  const page = await context.newPage();
  const asked = [];
  page.on('request', (r) => { if (r.resourceType() === 'script') asked.push(new URL(r.url()).pathname); });
  await page.addInitScript(() => { document.addEventListener('zellous:app-ready', () => { window.__ready = true; window.__asked = performance.getEntriesByType('resource').length; }, { once: true }); });
  await page.goto(url);
  await page.waitForFunction(() => window.__ready, null, { timeout: 90000 });
  const count = asked.length;
  const classic = await page.evaluate(() => [...document.querySelectorAll('script[src]')].filter((s) => s.type !== 'module').map((s) => new URL(s.src).pathname));
  const inPage = await page.evaluate(() => fetch(location.href).then((r) => r.text()));
  const written = [...inPage.matchAll(/<script[^>]*\ssrc="\.\.\/([^"]+)"/g)].map((m) => '/' + m[1]);
  found = { module: [], classic: [], wireweave: [] };
  for (const path of [...new Set(asked.slice(0, count))]) {
    if (written.includes(path)) continue;
    if (path.startsWith('/deps/wireweave/src/')) found.wireweave.push(path.slice('/deps/wireweave/src/'.length));
    else if (/^\/(js|vendor)\//.test(path)) found[classic.includes(path) ? 'classic' : 'module'].push(path.slice(1));
  }
  await context.close();
} finally {
  await browser.close();
  dev.kill();
  relay.close?.();
}
for (const name of Object.keys(found)) found[name].sort();
const total = Object.values(found).reduce((n, l) => n + l.length, 0);
if (total < 100) { console.log('PRELOAD_FAIL the page asked for only ' + total + ' scripts'); process.exit(1); }
const red = process.argv.includes('--red');
if (!red && !process.argv.includes('--check')) {
  writeFileSync(LIST, JSON.stringify(found, null, 1) + '\n');
  console.log('PRELOAD_WRITTEN ' + total + ' (' + Object.entries(found).map(([k, v]) => k + ' ' + v.length).join(', ') + ')');
  process.exit(0);
}
const held = JSON.parse(readFileSync(LIST, 'utf8'));
if (red) { held.wireweave = held.wireweave.slice(1); held.module = [...held.module, 'js/gone.js']; }
let wrong = 0;
for (const name of Object.keys(found)) {
  const missing = found[name].filter((p) => !(held[name] || []).includes(p));
  const unused = (held[name] || []).filter((p) => !found[name].includes(p));
  wrong += missing.length + unused.length;
  if (missing.length) console.log('FAIL  preload-missing ' + name + ': ' + missing.join(' '));
  if (unused.length) console.log('FAIL  preload-unused ' + name + ': ' + unused.join(' '));
}
if (red) { console.log(wrong === 2 ? 'PRELOAD_RED_OK 2' : 'PRELOAD_RED_FAIL ' + wrong); process.exit(wrong === 2 ? 0 : 1); }
console.log(wrong ? 'PRELOAD_FAIL ' + wrong + ' (run node scripts/ship/preload-list.mjs)' : 'PRELOAD_OK ' + total);
process.exit(wrong ? 1 : 0);
