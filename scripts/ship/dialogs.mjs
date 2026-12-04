import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { launchOptions, root, startDevServer } from './rig.mjs';
import { waitFor } from './wait-for.mjs';

// Every dialog of the server menu and the channel menus, opened and closed by clicks, then the creating ones
// submitted. Any console error or page error fails. `--deployed` runs the same against the live page. In both,
// every relay socket the page asks for is answered from a relay on this host, so nothing is published elsewhere.
const require = createRequire(path.join(root, 'package.json'));
const { chromium } = require('playwright');
const { WebSocket, WebSocketServer } = require('ws');
const deployed = process.argv.includes('--deployed');

if (process.argv.includes('--red')) {
  const { mutated, redRun } = await import('./term-rig.mjs');
  const cases = [
    ['with a dialog that calls itself on close', ['/features/private-channels.js', 'const dismiss = () => overlay.remove();', 'const dismiss = () => dismiss();'], 'dialog About this private channel'],
    ['with a menu entry that throws', ['/features/place-menus.js', 'onSelect: () => showBots(serverId) }', "onSelect: () => { throw new Error('broken entry'); } }"], 'dialog Bots'],
  ];
  const ok = cases.map(([name, change, expect]) => redRun(process.argv[1], { name, env: { DIALOG_MUTATIONS: JSON.stringify([change]) }, expect })).every(Boolean);
  console.log(ok ? 'DIALOGS_RED_OK ' + cases.length : 'DIALOGS_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const wireweaveDir = path.resolve(process.env.WIREWEAVE_DIR || path.join(root, '..', 'wireweave'));
const { EphemeralRelay } = await import(pathToFileURL(wireweaveDir + '/src/ephemeral-relay.js').href);
const { createServer } = require('node:net');
const freePort = () => new Promise((resolve) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

const SERVER = 'Dialog house';
const NO_DIALOG = ['Mark as read', 'Mute server', 'Copy invite link', 'Copy link', 'Create invite', 'Mute channel', 'Notification settings'];
const failed = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };

const relayPort = await freePort();
const relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
let dev = null;
let browser = null;
let at = 'start';
try {
  let app = 'https://anentrypoint.github.io/zellous/nostr-chat/?cb=' + Date.now();
  if (!deployed) {
    const devPort = await freePort();
    dev = startDevServer(devPort, { env: { WIREWEAVE_DIR: wireweaveDir } });
    app = 'http://127.0.0.1:' + devPort + '/nostr-chat/?local=1';
    await waitFor(() => fetch(app).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  }
  browser = await chromium.launch(launchOptions);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  // The page never opens a relay socket of its own: each one it asks for is answered by this script, which
  // speaks for it to the relay on this host. The live page's own policy forbids it to dial that relay itself.
  const asked = new Set();
  await context.routeWebSocket(/^wss?:/, (socket) => {
    if (!deployed && socket.url().startsWith('ws://127.0.0.1:') && !socket.url().includes(':' + relayPort)) return socket.connectToServer();
    asked.add(socket.url());
    const relaySide = new WebSocket('ws://127.0.0.1:' + relayPort);
    const waiting = [];
    relaySide.on('open', () => { for (const m of waiting.splice(0)) relaySide.send(m); });
    relaySide.on('message', (data) => socket.send(String(data)));
    relaySide.on('error', () => socket.close());
    socket.onMessage((m) => { if (relaySide.readyState === 1) relaySide.send(m); else waiting.push(m); });
    socket.onClose(() => relaySide.close());
  });
  const page = await context.newPage();
  const dialled = [];
  page.on('websocket', (s) => dialled.push(s.url()));
  page.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
  page.on('console', (m) => { if (m.type() === 'error' && !/^WebSocket connection to /.test(m.text())) errors.push(m.text().split('\n')[0].slice(0, 200)); });
  const changes = JSON.parse(process.env.DIALOG_MUTATIONS || '[]');
  for (const [suffix, from, to] of changes) {
    await context.route((url) => url.pathname.endsWith(suffix), async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      if (!body.includes(from)) { console.log('MUTATION_MISSING ' + suffix); return route.abort(); }
      await route.fulfill({ response, body: body.replace(from, () => to) });
    });
  }
  await page.goto(app);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await page.locator('#frSkip').click({ timeout: 8000 }).catch(() => {});

  at = 'server';
  await page.locator('.ca-rail-server-add:visible').first().click();
  const made = page.getByRole('dialog', { name: /Create a server/i });
  await made.locator('input[type=text], input:not([type])').first().fill(SERVER);
  await made.locator('input[type=text], input:not([type])').first().press('Enter');
  await page.waitForFunction((n) => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === n) && (window.state.channels || []).some((c) => c.name === 'general'), SERVER, { timeout: 30000 });
  const channelRow = (name) => '.ca-rail-channels a:has-text("' + name + '")';
  await page.locator(channelRow('general')).first().click();
  await page.waitForTimeout(1500);

  const SERVER_ROW = '.ca-rail-servers a[aria-label="' + SERVER + '"]';
  const labels = '.ds-ep-ctxmenu .ds-ep-ctxmenu-label';
  const openMenu = async (target) => {
    await page.keyboard.press('Escape');
    await page.locator(target).first().click({ button: 'right', timeout: 8000 });
    await page.locator('.ds-ep-ctxmenu').first().waitFor({ timeout: 8000 });
    return page.locator(labels).allInnerTexts();
  };
  const choose = (label) => page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }) }).first().click({ timeout: 8000 });
  const shown = () => page.evaluate(() => [...document.querySelectorAll('[role=dialog], [role=alertdialog]')].filter((n) => n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden' && !n.closest('[inert]')).length);
  const settle = () => page.waitForTimeout(700);
  const closeTop = async () => {
    const top = page.locator('[role=dialog]:visible, [role=alertdialog]:visible').last();
    const button = top.locator('button', { hasText: /^(Close|Cancel|Done)$/ }).or(top.locator('button[aria-label^="Close"]')).first();
    if (await button.count()) await button.click({ timeout: 5000 }).catch((e) => errors.push('close button: ' + e.message.split('\n')[0]));
    else await page.keyboard.press('Escape');
    await settle();
  };
  const shut = async () => { for (let i = 0; i < 3 && await shown(); i++) await page.keyboard.press('Escape'), await settle(); };

  const visit = async (target, label, base) => {
    for (const way of ['button', 'escape']) {
      const before = errors.length;
      await openMenu(target);
      await choose(label);
      await settle();
      const opened = (await shown()) > base;
      if (opened) {
        if (way === 'button') await closeTop(); else { await page.keyboard.press('Escape'); await settle(); }
      }
      const left = (await shown()) - base;
      const expected = !NO_DIALOG.some((n) => label.startsWith(n));
      const said = errors.slice(before);
      check('dialog ' + label + ' (' + way + ')', !said.length && left <= 0 && (opened || !expected), said.length ? said.slice(0, 2).join(' | ') : !opened && expected ? 'nothing opened' : left > 0 ? 'still open' : opened ? 'opened and closed' : 'no dialog');
      await shut();
      if (!opened) return;
    }
  };
  const sweep = async (target, where) => {
    at = where;
    const items = (await openMenu(target)).filter((l) => !['Mark as read', 'Mute server', 'Mute channel', 'Notification settings'].includes(l));
    await page.keyboard.press('Escape');
    console.log(where + ' menu: ' + items.join(', '));
    const base = await shown();
    for (const label of items) await visit(target, label, base);
    return items;
  };

  const serverItems = await sweep(SERVER_ROW, 'server');
  check('dialogs-covered the owner menu has its dialogs', ['Create channel', 'Create private channel', 'Roles and permissions', 'Bots', 'Edit server', 'Delete server'].every((l) => serverItems.includes(l)), String(serverItems.length));

  const submit = async (label, fill, press, landed) => {
    at = 'submit ' + label;
    const before = errors.length;
    await openMenu(SERVER_ROW);
    await choose(label);
    await settle();
    await page.locator(fill[0]).fill(fill[1]);
    await page.locator(press).click({ timeout: 8000 });
    const ok = await waitFor(landed, { timeout: 30000, interval: 200, what: label }).then(() => true, () => false);
    await settle();
    const said = errors.slice(before);
    const status = ok ? '' : await page.locator('[role=dialog]:visible [role=status]').allInnerTexts().then((t) => t.join(' '), () => '');
    check('dialog ' + label + ' (submitted)', ok && !said.length && !(await shown()), said.slice(0, 2).join(' | ') || (ok ? 'made' : 'nothing was made ' + status));
    await shut();
  };
  const listed = (name) => () => page.evaluate((n) => (window.state.channels || []).some((c) => c.name === n) || (window.state.categories || []).some((c) => c.name === n), name);
  await submit('Create channel', ['#ccName', 'second-room'], '#ccSubmit', listed('second-room'));
  await submit('Create private channel', ['#privateName', 'quiet-room'], '#privateMake', listed('quiet-room'));

  await sweep(channelRow('quiet-room'), 'private channel');
  await sweep(channelRow('second-room'), 'channel');
  check('dialogs-quiet no console error or page error in the whole run', !errors.length, errors.slice(0, 3).join(' | '));
  console.log('relay sockets answered here: ' + [...asked].join(' ') + '; dialled by the browser: ' + dialled.join(' '));
  check('dialogs-contained every relay the page asked for was answered on this host', asked.size >= 4 && !dialled.some((u) => u.startsWith('wss:')), asked.size + ' answered, ' + dialled.filter((u) => u.startsWith('wss:')).length + ' dialled');
} catch (e) {
  check('dialogs-run reached the end', false, 'at ' + at + ': ' + String(e && e.message || e).split('\n')[0]);
} finally {
  await browser?.close().catch(() => {});
  dev?.kill();
  relay.close?.();
}
console.log(failed.length ? 'DIALOGS_FAIL ' + failed.length : 'DIALOGS_OK ' + (deployed ? 'deployed' : 'local'));
process.exit(failed.length ? 1 : 0);
