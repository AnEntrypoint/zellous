import { evalPoll } from './eval-poll.mjs';

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const hostMapInit = ({ hosts, rest }) => {
  const W = window.WebSocket;
  window.WebSocket = function (url, protocols) {
    let host = '';
    try { host = new URL(url).hostname; } catch {}
    const port = hosts[host];
    if (port) return new W('ws://127.0.0.1:' + port, protocols);
    if (/^wss:/.test(url)) return new W('ws://127.0.0.1:' + rest, protocols);
    return new W(url, protocols);
  };
  window.WebSocket.prototype = W.prototype;
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
};

export const dump = (port, pubkey) => new Promise((resolve) => {
  const ws = new WebSocket('ws://127.0.0.1:' + port);
  const events = [];
  const timer = setTimeout(() => { try { ws.close(); } catch {} resolve(events); }, 4000);
  ws.onopen = () => ws.send(JSON.stringify(['REQ', 'dump', { authors: [pubkey], limit: 200 }]));
  ws.onmessage = (e) => {
    const f = JSON.parse(e.data);
    if (f[0] === 'EVENT') events.push(f[2]);
    if (f[0] === 'EOSE') { clearTimeout(timer); ws.close(); resolve(events); }
  };
  ws.onerror = () => { clearTimeout(timer); resolve(events); };
});
export const kindsOn = async (port, pubkey) => (await dump(port, pubkey)).map((e) => e.kind + (e.kind === 30078 ? ':' + (e.tags.find((t) => t[0] === 'd') || [])[1] : '')).sort();
export const untilTrue = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return Date.now() - t0; await wait(100); } return -1; };


export const bootAccountPage = async (browser, { port, hosts, rest = 9, key = null }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(hostMapInit, { hosts, rest });
  if (key) await ctx.addInitScript((k) => { if (!localStorage.getItem('zn_sk')) { localStorage.setItem('zn_sk', k.sk); localStorage.setItem('zn_pk', k.pk); } }, key);
  const page = await ctx.newPage();
  page.errs = []; page.on('pageerror', (e) => page.errs.push(e.message));
  await page.goto('http://127.0.0.1:' + port + '/nostr-chat/?local=1');
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 30000 });
  await page.getByText('Continue without a backup').click().catch(() => {});
  await page.evaluate(() => { window.stateSignals.setupOpen.value = false; });
  return { ctx, page };
};

export const snapshot = (page) => evalPoll(page, () => {
  const a = window.nostrAccount.core;
  return { pub: a.pub, priv: a.priv, relays: a.pool.relayList(), open: a.pool.status().filter((r) => r.status === 'connected').length, pk: window.state.nostrPubkey };
});

