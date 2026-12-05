import { createRequire } from 'node:module';
import { answerRelays, launchOptions } from './rig.mjs';

// A first visit on a slow connection: requests, bytes and the time until the app says it is ready. Relays are answered
// on this host and nothing is published. LOAD_URL names the page; the profile is 150 ms round trip, 1.6 Mbit/s down.
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const { WebSocketServer, WebSocket } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(wireweaveDir + '/src/ephemeral-relay.js');
const URL_ = process.env.LOAD_URL || 'https://anentrypoint.github.io/zellous/nostr-chat/';
const RUNS = Number(process.env.RUNS || 3);
const RPORT = Number(process.env.RELAY_PORT || 7713);
const LATENCY = Number(process.env.LATENCY_MS || 150);
const DOWN = Number(process.env.DOWN_KBIT || 1600);
const relay = new EphemeralRelay({ WebSocketServer, port: RPORT });
const browser = await chromium.launch(launchOptions);
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const rows = [];
try {
  for (let i = 0; i < RUNS; i += 1) {
    const context = await browser.newContext({ serviceWorkers: 'allow' });
    await answerRelays(context, RPORT, WebSocket, { dev: false });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: LATENCY, downloadThroughput: DOWN * 125, uploadThroughput: 750 * 125 });
    const seen = new Map();
    cdp.on('Network.requestWillBeSent', (e) => { if (/^https?:/.test(e.request.url)) seen.set(e.requestId, { url: e.request.url, bytes: 0, type: e.type, at: e.timestamp, by: e.initiator?.url || e.initiator?.stack?.callFrames?.[0]?.url || '' }); });
    cdp.on('Network.loadingFinished', (e) => { const r = seen.get(e.requestId); if (r) r.bytes = e.encodedDataLength; });
    await page.addInitScript(() => { document.addEventListener('zellous:app-ready', () => { window.__readyAt = performance.now(); }, { once: true }); });
    await page.goto(URL_, { waitUntil: 'commit', timeout: 120000 });
    await page.waitForFunction(() => window.__readyAt > 0, null, { timeout: 180000, polling: 200 });
    const ready = await page.evaluate(() => Math.round(window.__readyAt));
    const atReady = [...seen.values()];
    await page.waitForTimeout(5000);
    const paint = await page.evaluate(() => Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0));
    const all = [...seen.values()];
    const row = { ready, paint, requestsAtReady: atReady.length, requests: all.length, kb: Math.round(all.reduce((n, r) => n + r.bytes, 0) / 1024), errors: errors.slice(0, 3) };
    if (process.env.LIST && !i) for (const r of atReady) console.log('REQ ' + Math.round((r.at - atReady[0].at) * 1000) + ' ' + r.type + ' ' + r.bytes + ' ' + r.url + (r.by ? ' <- ' + r.by.split('/').slice(-2).join('/') : ''));
    rows.push(row);
    console.log('LOAD run ' + JSON.stringify(row));
    await context.close();
  }
  console.log('LOAD_MEDIAN ' + JSON.stringify({ url: URL_, ready: median(rows.map((r) => r.ready)), paint: median(rows.map((r) => r.paint)), requests: median(rows.map((r) => r.requests)), kb: median(rows.map((r) => r.kb)), latency: LATENCY, downKbit: DOWN }));
} finally {
  await browser.close();
  relay.close?.();
}
process.exit(0);
