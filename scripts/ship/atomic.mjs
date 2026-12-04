import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import net from 'node:net';
import { launchOptions, mapWebSocketHosts, root } from './rig.mjs';
import { buildId, stamp } from './stamp.mjs';
import { waitFor, pause } from './wait-for.mjs';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || join(root, '../wireweave');
const { WebSocketServer } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(wireweaveDir + '/src/ephemeral-relay.js');

// The deploy of 2026-12-04 04:09Z and the one before it: the newer page code calls a method the older library pin lacks.
const BEFORE = process.env.ATOMIC_BEFORE || '6b4a567';
const AFTER = process.env.ATOMIC_AFTER || '554e698';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml' };
const scratch = join(process.env.OUT_DIR || join(root, '.ship'), 'atomic');

const site = (rev, name, stamped) => {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  execFileSync('tar', ['-x', '-C', dir, '--strip-components=1'], { input: execFileSync('git', ['archive', rev, '--', 'docs'], { cwd: root, maxBuffer: 256 * 1024 * 1024 }) });
  if (stamped) stamp(dir, rev);
  return dir;
};

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const serving = { files: '', page: '' };
const web = createServer((req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (path.endsWith('/')) path += 'index.html';
  const file = path === '/nostr-chat/sw.js' ? join(root, 'docs', path) : join(path === '/nostr-chat/index.html' ? serving.page : serving.files, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'max-age=600' });
  createReadStream(file).pipe(res);
});

const failed = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
let browser;
let relay;
let at = 'start';
try {
  rmSync(scratch, { recursive: true, force: true });
  const plain = { before: site(BEFORE, 'plain-before', false), after: site(AFTER, 'plain-after', false) };
  const marked = { before: site(BEFORE, 'before', true), after: site(AFTER, 'after', true), head: site('HEAD', 'head', true) };
  const relayPort = await freePort();
  relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
  const port = await freePort();
  await new Promise((resolve) => web.listen(port, '127.0.0.1', resolve));
  const APP = 'http://127.0.0.1:' + port + '/nostr-chat/';
  browser = await chromium.launch(launchOptions);

  const open = async (log, { query = '', context } = {}) => {
    const ctx = context || await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => log.errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') log.errors.push(m.text()); });
    page.on('response', (r) => { if (r.url().startsWith('http://127.0.0.1:' + port)) log.own.push([r.status(), new URL(r.url()).pathname]); });
    await page.addInitScript(mapWebSocketHosts, { hosts: {}, rest: relayPort });
    await page.addInitScript((url) => { if (!localStorage.getItem('zn_relays')) localStorage.setItem('zn_relays', JSON.stringify([url])); }, 'ws://127.0.0.1:' + relayPort);
    await page.goto(APP + query);
    await page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 }).catch(() => log.errors.push('the app never became ready'));
    await page.locator('#frSkip').click({ timeout: 4000 }).catch(() => {});
    return page;
  };

  const talk = async (name) => {
    const log = { errors: [], own: [] };
    const owner = await open(log);
    await owner.locator('.ca-rail-server-add:visible').first().click({ timeout: 8000 });
    const box = owner.getByRole('dialog', { name: /Create a server/i });
    await box.locator('input[type=text], input:not([type])').first().fill(name);
    await box.locator('input[type=text], input:not([type])').first().press('Enter');
    await owner.waitForFunction((n) => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === n) && (window.state.channels || []).some((c) => c.name === 'general'), name, { timeout: 30000 });
    const sid = await owner.evaluate(() => window.state.currentServerId);
    await owner.locator('.ca-rail-channels a', { hasText: 'general' }).first().click();
    const guest = await open(log, { query: '?room=' + encodeURIComponent(sid) });
    await guest.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click({ timeout: 20000 });
    await guest.getByRole('button', { name: 'Skip setup' }).click({ timeout: 4000 }).catch(() => {});
    await guest.locator('.ca-rail-channels a', { hasText: 'general' }).first().click({ timeout: 20000 });
    await guest.locator('.ds-g3-comp textarea').fill('hello from the guest');
    await guest.locator('.ds-g3-comp textarea').press('Enter');
    const seen = await owner.locator('.ds-g3-msg', { hasText: 'hello from the guest' }).first().waitFor({ timeout: 15000 }).then(() => true, () => false);
    await pause(1000);
    await owner.context().close();
    await guest.context().close();
    return { ...log, seen };
  };
  const said = (log) => 'seen=' + log.seen + ' errors=' + log.errors.length + ' ' + log.errors.slice(0, 3).join(' | ').slice(0, 400) + ' missing=' + log.own.filter(([s]) => s >= 400).slice(0, 3).join(' ');
  const clean = (log) => log.seen && !log.errors.length && !log.own.some(([s]) => s >= 400);
  const scripts = (log) => log.own.filter(([, p]) => /\.(m?js|css)$/.test(p) && !p.endsWith('/sw.js'));

  at = 'incident';
  Object.assign(serving, { page: plain.before, files: plain.after });
  const broken = await talk('Incident');
  check('control: without a folder per build, a cached page with the newer scripts fails as on 2026-12-04', broken.errors.some((e) => /hides is not a function/.test(e)), said(broken));

  at = 'cached page';
  Object.assign(serving, { page: marked.before, files: marked.after });
  const cached = await talk('Cached');
  check('atomic-cached a page cached from before a deploy loads and chats cleanly after it', clean(cached), said(cached));
  check('atomic-cached and every script and style it loads is from its own build', scripts(cached).length > 40 && scripts(cached).every(([, p]) => p.startsWith('/b/' + buildId(BEFORE) + '/')), scripts(cached).filter(([, p]) => !p.startsWith('/b/' + buildId(BEFORE))).slice(0, 4).join(' '));

  at = 'fresh page';
  Object.assign(serving, { page: marked.after, files: marked.after });
  const fresh = await talk('Fresh');
  check('atomic-fresh the new page loads its own build', clean(fresh) && scripts(fresh).every(([, p]) => p.startsWith('/b/' + buildId(AFTER) + '/')), said(fresh));

  at = 'today';
  Object.assign(serving, { page: marked.head, files: marked.head });
  const today = await talk('Today');
  check('atomic-head the page as committed now builds, loads and chats cleanly', clean(today), said(today));

  at = 'offline';
  Object.assign(serving, { page: marked.before, files: marked.after });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const log = { errors: [], own: [] };
  const first = await open(log, { context });
  await first.evaluate(() => navigator.serviceWorker.ready);
  await pause(4000);
  await context.clearCookies();
  Object.assign(serving, { page: marked.head, files: marked.head });
  const cdp = await context.newCDPSession(first);
  await cdp.send('Network.clearBrowserCache');
  await first.reload();
  await first.waitForFunction(() => window.appReady === true, null, { timeout: 60000 });
  const held = () => first.evaluate(async () => [...new Set((await (await caches.open('zellous-shell-v1')).keys()).map((r) => (new URL(r.url).pathname.match(/\/b\/([0-9a-f]{12})\//) || [])[1]).filter(Boolean))]);
  const only = await waitFor(async () => (await held()).join() === buildId('HEAD'), { timeout: 30000, interval: 500, what: 'old build dropped' }).then(() => true, () => false);
  check('atomic-cache the offline copy keeps only the build now running', only, (await held()).join());
  web.closeAllConnections();
  await new Promise((resolve) => web.close(resolve));
  await cdp.send('Network.clearBrowserCache');
  await first.reload();
  check('atomic-offline and it still starts with the server gone', await first.waitForFunction(() => window.appReady === true, null, { timeout: 45000 }).then(() => true, () => false));
  await context.close();
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 4).join(' / '));
}
console.log(failed.length ? 'ATOMIC_FAIL ' + failed.length : 'ATOMIC_OK');
await browser?.close().catch(() => {});
try { relay?.close?.(); } catch {}
web.close();
rmSync(scratch, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
