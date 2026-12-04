import { createRequire } from 'node:module';
import net from 'node:net';
import { launchOptions, remapWebSockets, startDevServer } from './rig.mjs';
import { evalPoll } from './eval-poll.mjs';
import { waitFor } from './wait-for.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const { WebSocketServer, WebSocket } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(wireweaveDir + '/src/ephemeral-relay.js');
const NT = await import(wireweaveDir + '/node_modules/nostr-tools/lib/esm/pure.js');
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

const APP = 'https://anentrypoint.github.io';
const OTHER = 'https://elsewhere.example';
const SAME = APP + '/some-other-project/page.html';
const READER = '<!doctype html><body><script>let v; try { v = localStorage.getItem("zn_sk") ? "READ" : "EMPTY"; } catch (e) { v = "BLOCKED"; } document.body.textContent = "storage " + v;</script>';
const PAGES = { '/ok': READER, '/stranger': '<p>stranger</p>', '/banned': '<p>banned</p>', '/redirect': '<!doctype html><script>location.replace(' + JSON.stringify(SAME) + ')</script>' };

const devPort = await freePort();
const relayPort = await freePort();
const relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
const dev = startDevServer(devPort);
let browser;
let at = 'start';
const pages = [];
const failed = [];
const check = (name, ok, detail) => { console.log((ok ? 'ok    ' : RED && MUST_FAIL.includes(name) ? 'red   ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const eventually = (fn, ms) => waitFor(fn, { timeout: ms, interval: 150, what: 'condition' }).then(() => true, () => false);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const RED = process.argv.includes('--red');
const MUTANTS = [
  ['/deps/wireweave/src/modules/page-share.js', 'if (ownHost && bareHost', 'if (false && bareHost'],
  ['/deps/design/dist/247420.js', 'allow-scripts allow-forms allow-popups', 'allow-scripts allow-same-origin allow-forms allow-popups'],
  ['/deps/design/dist/247420.js', 'globalThis.location?.hostname', 'globalThis.nowhere?.hostname'],
  ['/nostr-chat/../js/modules/share-web/index.js', 'const bans = ctx.ww.bans;', 'return true; const bans = ctx.ww.bans;'],
];
const MUST_FAIL = ['sharing an address on the app origin from the dialog shows nothing', 'the frame has no allow-same-origin', 'a shared page that navigates itself to the app origin cannot read the stored key', 'a modified client publishing an app origin address: nobody renders it', 'and no frame on the app origin reads the key', 'a stranger who is not in the room cannot put a page in it', 'a timed-out member share disappears', 'and a timed-out member cannot put a new one'];
const applied = new Set();
const mutate = (pathname, body) => {
  let text = null;
  for (const [i, [path, from, to]] of MUTANTS.entries()) {
    if (!pathname.endsWith(path.replace('/nostr-chat/..', ''))) continue;
    text ??= body.toString('utf8');
    if (text.includes(from)) { text = text.split(from).join(to); applied.add(i); }
  }
  return text === null ? body : Buffer.from(text);
};

const serve = async (route) => {
  const url = new URL(route.request().url());
  if (url.pathname.startsWith('/some-other-project/')) return route.fulfill({ contentType: 'text/html', body: READER });
  const r = await fetch('http://127.0.0.1:' + devPort + url.pathname + url.search).catch(() => null);
  if (!r) return route.abort();
  return route.fulfill({ status: r.status, contentType: r.headers.get('content-type') || undefined, body: RED ? mutate(url.pathname, Buffer.from(await r.arrayBuffer())) : Buffer.from(await r.arrayBuffer()) });
};

const open = async (query = '') => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['microphone'] });
  await context.route(APP + '/**', serve);
  await context.route(OTHER + '/**', (route) => route.fulfill({ contentType: 'text/html', body: PAGES[new URL(route.request().url()).pathname] || '<p>nothing</p>' }));
  const page = await context.newPage();
  page.errs = [];
  page.on('pageerror', (e) => page.errs.push(e.message));
  await page.addInitScript((port) => { if (location.hostname !== 'anentrypoint.github.io') return; const W = window.WebSocket; window.WebSocket = function (u, p) { return new W('ws://127.0.0.1:' + port, p); }; window.WebSocket.prototype = W.prototype; Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 }); }, relayPort);
  await page.goto(APP + '/nostr-chat/?local=1' + query);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await page.locator('#frSkip').click({ timeout: 8000 }).catch(() => {});
  return page;
};

const joinVoice = async (page) => {
  await page.locator('.ca-rail-channels a', { hasText: /General/ }).first().click();
  const join = page.getByRole('button', { name: /^join/i }).first();
  await page.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 6000 }).catch(() => join.click());
  await page.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 20000 });
};
const frameSrc = (page) => page.evaluate(() => document.querySelector('iframe.ds-g3-shframe')?.getAttribute('src') || '');
const frameText = async (page, prefix) => {
  for (const f of page.frames()) if (f !== page.mainFrame() && f.url().startsWith(prefix)) return f.evaluate(() => document.body.textContent).catch((e) => 'unreadable ' + e.message);
  return '';
};
const shareByClicks = async (page, url) => {
  await page.locator('.ds-g3-shrow', { hasText: 'Share a page' }).first().click();
  await page.locator('#sh-page-url').fill(url);
  await page.locator('#sh-page-url').press('Enter');
};
const stopByClicks = async (page) => {
  const row = page.locator('.ds-g3-shrow', { hasText: 'Stop sharing a page' }).first();
  if (await row.count()) await row.click();
  await page.keyboard.press('Escape');
};
let stamp = 0;
const nextStamp = () => (stamp = Math.max(Math.floor(Date.now() / 1000) + 20, stamp + 2));
const rawShare = (page, sid, url) => evalPoll(page, async ({ sid, url, at }) => {
  const ww = window.__zellous.wireweave;
  const channel = window.state.channels.find((c) => c.type === 'voice');
  const signed = await ww.auth.sign({ kind: 30078, created_at: at, tags: [['d', 'zellous-pageshare:' + sid + ':' + channel.id]], content: JSON.stringify({ url }) });
  if (!(await ww.pool.publishAndWait(signed))) throw new Error('the local relay did not accept the raw share');
}, { sid, url, at: nextStamp() });
const never = async (page, url) => !(await eventually(async () => (await frameSrc(page)) === url, 5000));

try {
  await waitFor(() => fetch('http://127.0.0.1:' + devPort + '/nostr-chat/').then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  browser = await chromium.launch({ ...launchOptions, args: [...launchOptions.args, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--allow-running-insecure-content', '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessChecks', '--mute-audio'] });
  const A = await open();
  pages.push(A); at = 'create server';
  await A.locator('.ca-rail-server-add:visible').first().click();
  const box = A.getByRole('dialog', { name: /Create a server/i });
  await box.locator('input[type=text], input:not([type])').first().fill('Frames');
  await box.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForFunction(() => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === 'Frames') && (window.state.channels || []).some((c) => c.type === 'voice'), null, { timeout: 20000 });
  const sid = await A.evaluate(() => window.state.currentServerId);
  at = 'join server';
  const B = await open('&room=' + encodeURIComponent(sid));
  pages.push(B);
  await B.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click();
  await B.waitForTimeout(1500);
  await B.getByRole('button', { name: 'Skip setup' }).click({ timeout: 4000 }).catch(() => {});
  await B.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.type === 'voice'), sid, { timeout: 20000 });
  const bKey = await B.evaluate(() => window.state.nostrPubkey);
  at = 'join voice A';
  await joinVoice(A);
  at = 'join voice B';
  await joinVoice(B);
  at = 'checks';
  const met = await eventually(() => A.evaluate((pk) => window.nostrVoice.session().getParticipants().some((p) => p.pubkey === pk), bKey), 30000);
  check('two members are in one voice room', met);

  await shareByClicks(A, SAME);
  check('sharing an address on the app origin from the dialog shows nothing', (await never(A, SAME)) && (await never(B, SAME)));
  await stopByClicks(A);

  await shareByClicks(A, OTHER + '/ok');
  const seen = await eventually(async () => (await frameSrc(B)) === OTHER + '/ok', 12000);
  check('a page on another origin is shown to the room', seen);
  await wait(1500);
  const sandbox = await B.evaluate(() => document.querySelector('iframe.ds-g3-shframe')?.getAttribute('sandbox') || '');
  check('the frame has no allow-same-origin', !!sandbox && !sandbox.includes('allow-same-origin'), sandbox);
  await stopByClicks(A);
  await wait(1500);

  await shareByClicks(A, OTHER + '/redirect');
  await eventually(async () => (await frameText(B, SAME)).startsWith('storage'), 12000);
  const got = await frameText(B, SAME);
  check('a shared page that navigates itself to the app origin cannot read the stored key', got === 'storage BLOCKED', got || 'the frame never reached the app origin');
  await stopByClicks(A);
  await wait(1500);

  await rawShare(B, sid, SAME);
  check('a modified client publishing an app origin address: nobody renders it', await never(A, SAME));
  const text = await frameText(A, SAME);
  check('and no frame on the app origin reads the key', text !== 'storage READ', text);

  const stranger = NT.generateSecretKey();
  const vid = await A.evaluate(() => window.state.channels.find((c) => c.type === 'voice').id);
  const forged = NT.finalizeEvent({ kind: 30078, created_at: nextStamp(), tags: [['d', 'zellous-pageshare:' + sid + ':' + vid]], content: JSON.stringify({ url: OTHER + '/stranger' }) }, stranger);
  await new Promise((resolve, reject) => { const ws = new WebSocket('ws://127.0.0.1:' + relayPort); ws.on('open', () => ws.send(JSON.stringify(['EVENT', forged]))); ws.on('message', () => { ws.close(); resolve(); }); ws.on('error', reject); });
  check('a stranger who is not in the room cannot put a page in it', await never(A, OTHER + '/stranger'));

  await rawShare(B, sid, OTHER + '/ok');
  check('a member in the room can share (control)', await eventually(async () => (await frameSrc(A)) === OTHER + '/ok', 12000));
  await evalPoll(A, ({ sid, pk }) => window.__zellous.wireweave.bans.timeout(sid, pk, 10), { sid, pk: bKey });
  check('a timed-out member share disappears', await eventually(async () => (await frameSrc(A)) === '', 12000));
  await rawShare(B, sid, OTHER + '/banned');
  check('and a timed-out member cannot put a new one', await never(A, OTHER + '/banned'));
  check('no page errors', A.errs.length + B.errs.length === 0, A.errs.concat(B.errs).slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 6).join(' / '));
  for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: (process.env.OUT_DIR || '.') + '/ps-' + i + '.png' }).catch(() => {});
}
let good = !failed.length;
if (RED) {
  const missing = MUST_FAIL.filter((name) => !failed.includes(name));
  good = applied.size === MUTANTS.length && !missing.length && !failed.includes('harness');
  console.log(good ? 'PAGE_SHARE_RED_OK ' + MUST_FAIL.length : 'PAGE_SHARE_RED_FAIL safeguards removed ' + applied.size + '/' + MUTANTS.length + ', checks that stayed green: ' + (missing.join(' ; ') || 'none'));
} else console.log(failed.length ? 'PAGE_SHARE_FAIL ' + failed.length : 'PAGE_SHARE_OK');
try { await browser?.close(); } catch {}
try { dev.kill(); } catch {}
process.exit(good ? 0 : 1);
