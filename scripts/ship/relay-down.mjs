import { createRequire } from 'node:module';
import { startDevServer, mapWebSocketHosts, launchOptions } from './rig.mjs';
import { evalPoll } from './eval-poll.mjs';
import { waitFor, waitInPage, pause } from './wait-for.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const { WebSocketServer } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(wireweaveDir + '/src/ephemeral-relay.js');

const PORT = 5195;
const BASE = 7495;
const DEFAULTS = ['wss://relay.primal.net', 'wss://relay.snort.social', 'wss://relay.nostr.net', 'wss://nostr.sathoarder.com', 'wss://purplerelay.com', 'wss://relay.nostrcheck.me'];
const PREVIOUS_DEFAULTS = DEFAULTS.slice(0, 5);
const OLD_DEFAULTS = ['wss://relay.damus.io', 'wss://relay.primal.net', 'wss://nos.lol', 'wss://relay.snort.social'];
const failed = [];
const check = (ok, label, detail) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail ? '  ' + detail : '')); if (!ok) failed.push(label); };

const relays = { a: new EphemeralRelay({ WebSocketServer, port: BASE }), b: new EphemeralRelay({ WebSocketServer, port: BASE + 1 }), c: new EphemeralRelay({ WebSocketServer, port: BASE + 2 }), d: new EphemeralRelay({ WebSocketServer, port: BASE + 3 }), e: new EphemeralRelay({ WebSocketServer, port: BASE + 4 }) };
const DEAD = BASE + 50;
const hosts = { 'relay.primal.net': BASE, 'relay.snort.social': BASE + 1, 'relay.nostr.net': BASE + 2, 'nostr.sathoarder.com': DEAD, 'purplerelay.com': BASE + 3, 'relay.nostrcheck.me': BASE + 4 };
const dev = startDevServer(PORT);
const url = 'http://127.0.0.1:' + PORT + '/nostr-chat/?local=1';
const done = async (code) => { try { dev.kill(); } catch {} for (const r of Object.values(relays)) { try { r.close?.(); } catch {} } process.exit(code); };

const boot = async (browser, { seed = null } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(mapWebSocketHosts, { hosts, rest: DEAD });
  if (seed) await ctx.addInitScript((list) => { if (!localStorage.getItem('zn_relays')) localStorage.setItem('zn_relays', JSON.stringify(list)); }, seed);
  const page = await ctx.newPage();
  page.errs = [];
  page.on('pageerror', (e) => page.errs.push(e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 30000 });
  await page.locator('#frSkip').click().catch(() => {});
  await page.evaluate(() => { window.stateSignals.setupOpen.value = false; });
  return { ctx, page };
};
const statuses = (page) => page.evaluate(() => Object.fromEntries(window.__zellous.wireweave.pool.status().map((r) => [new URL(r.url).hostname, r.status])));
const relayList = (page) => page.evaluate(() => window.__zellous.wireweave.pool.relayList());
const count = (relay, text) => relay.events.filter((e) => e.kind === 42 && e.content === text).length;
const sendText = async (page, text) => {
  await page.fill('.ds-g3-comp textarea', text);
  await page.keyboard.press('Enter');
};

try {
  await waitFor(() => fetch('http://127.0.0.1:' + PORT + '/nostr-chat/').then((r) => r.ok).catch(() => false), { timeout: 15000, what: 'dev server up' });
  const browser = await chromium.launch(launchOptions);

  const A = await boot(browser, { seed: OLD_DEFAULTS });
  const listA = await relayList(A.page);
  check(JSON.stringify(listA) === JSON.stringify(DEFAULTS), 'a stored list equal to the old app default is replaced by the new defaults', listA.map((u) => new URL(u).hostname).join(','));
  check(!listA.some((u) => /damus|nos\.lol/.test(u)), 'neither damus.io nor nos.lol is in the list');

  await waitFor(async () => Object.values(await statuses(A.page)).filter((s) => s === 'connected').length >= 5, { timeout: 20000, what: 'five relays connected' });
  const st = await statuses(A.page);
  check(st['relay.primal.net'] === 'connected' && st['relay.snort.social'] === 'connected' && st['relay.nostr.net'] === 'connected' && st['purplerelay.com'] === 'connected' && st['relay.nostrcheck.me'] === 'connected' && st['nostr.sathoarder.com'] !== 'connected', 'one relay down (sathoarder refuses connections): the other five are connected', JSON.stringify(st));

  const sid = await evalPoll(A.page, async () => { await window.__zellous.servers.create('rd-' + Date.now().toString(36)); return window.state.currentServerId; });
  await waitInPage(A.page, () => !!window.state.currentServerId && !!document.querySelector('.ds-g3-comp textarea'), null, { what: 'server open with composer' });
  await sendText(A.page, 'one relay down message');
  await waitFor(() => [relays.a, relays.b, relays.c, relays.d, relays.e].reduce((n, r) => n + count(r, 'one relay down message'), 0) >= 5, { timeout: 15000, what: 'message on the five live relays' }).catch(() => {});
  const n1 = [relays.a, relays.b, relays.c, relays.d, relays.e].map((r) => count(r, 'one relay down message'));
  check(n1.every((n) => n === 1), 'the message reached all five live relays exactly once', JSON.stringify(n1));
  const readSend = () => A.page.evaluate(() => { const m = window.chat.messages.filter((x) => x.content === 'one relay down message').pop(); return m && m.send ? { state: m.send.state, ok: m.send.ok, total: m.send.total } : null; });
  await waitFor(async () => ((await readSend()) || {}).ok >= 5, { timeout: 10000, what: 'send acknowledged by five relays' }).catch(() => {});
  const send = await readSend();
  check(!!send && send.ok >= 5, 'the client reports the send as accepted by the live relays', JSON.stringify(send));

  const B = await boot(browser);
  await evalPoll(B.page, async (id) => { await window.__zellous.servers.join(id, { name: 'rd' }); await window.__zellous.servers.switchTo(id); }, sid);
  await waitInPage(B.page, () => (window.chat.messages || []).some((m) => m.content === 'one relay down message'), null, { timeout: 20000, what: 'second browser sees the history' });
  check(true, 'a second browser with the same relay down loads the history and the message');

  await relays.b.close();
  await waitFor(async () => (await statuses(A.page))['relay.snort.social'] !== 'connected', { timeout: 15000, what: 'second relay drop noticed' });
  await sendText(A.page, 'two relays down message');
  await waitInPage(B.page, () => (window.chat.messages || []).some((m) => m.content === 'two relays down message'), null, { timeout: 20000, what: 'live delivery with two relays down' });
  const n2 = [relays.a, relays.c, relays.d, relays.e].map((r) => count(r, 'two relays down message'));
  check(n2.every((n) => n === 1), 'with a second relay lost mid-session a new message still reaches the remaining four relays and the other browser live', JSON.stringify(n2));
  check((await statuses(A.page))['relay.primal.net'] === 'connected' && (await statuses(A.page))['relay.nostr.net'] === 'connected', 'the page keeps its remaining relays connected');

  const E = await boot(browser, { seed: PREVIOUS_DEFAULTS });
  const listE = await relayList(E.page);
  check(JSON.stringify(listE) === JSON.stringify(DEFAULTS), 'a stored list equal to the previous five defaults gains the sixth', listE.map((u) => new URL(u).hostname).join(','));

  const custom = 'wss://relay.example-user.test';
  const C = await boot(browser, { seed: [...OLD_DEFAULTS, custom] });
  const listC = await relayList(C.page);
  check(listC.includes(custom) && listC.includes('wss://relay.damus.io') && listC.length === 5, 'a saved list with a user-added relay is left exactly as it was (5 relays, custom and old defaults kept)', JSON.stringify(listC.map((u) => new URL(u).hostname)));
  await evalPoll(C.page, async (u) => { await window.__zellous.wireweave.account.core?.removeRelay?.(u).catch(() => {}); }, custom).catch(() => {});

  const errs = [A, B, C].flatMap((x) => x.page.errs);
  check(errs.length === 0, 'no page errors', JSON.stringify(errs.slice(0, 2)));
  await browser.close();
} catch (e) {
  console.log('FAIL harness ' + String(e.message).split('\n')[0]);
  failed.push('harness');
}
console.log(failed.length ? 'RELAY_DOWN_FAIL ' + failed.length : 'RELAY_DOWN_OK');
await done(failed.length ? 1 : 0);
