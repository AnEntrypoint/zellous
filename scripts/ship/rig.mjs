import { spawn } from 'node:child_process';

export const root = new URL('../..', import.meta.url).pathname;

const LIVE_SERVER = /^988af764|discord-\d{6,}/;
export const guardLive = (serverId, who, { external = false } = {}) => {
  const id = String(serverId || '');
  const listed = (process.env.LIVE_SERVER_IDS || '').split(',').filter(Boolean).some((p) => id.startsWith(p));
  const live = LIVE_SERVER.test(id) || listed;
  if (!live && !external) return;
  if (process.env.LIVE_VOICE_OK === '1') { console.log(who + ' LIVE_VOICE_OK=1: target ' + id + (live ? ' is the live bridged server, its audio reaches Discord' : ' was supplied by the caller, not created by this script')); return; }
  console.log(who + '_REFUSED: ' + (live ? 'server ' + id + ' is the live bridged server (its voice room is heard in Discord)' : 'server ' + id + ' was supplied by the caller and cannot be proven throwaway') + '. Witnesses use a throwaway server on the local EphemeralRelay by default. Set LIVE_VOICE_OK=1 only after telling the owner.');
  process.exit(2);
};

export const launchOptions = { headless: true, args: ['--no-sandbox'], ...(process.env.CHROME_EXE ? { executablePath: process.env.CHROME_EXE } : {}) };

export const startDevServer = (port, { detached = false, args = [], env = {} } = {}) =>
  spawn('node', ['scripts/dev-server.mjs', ...args], { cwd: root, env: { ...process.env, ZELLOUS_LOCAL_DEPS: '1', PORT: String(port), DIES_WITH: String(process.pid), ...env }, stdio: 'ignore', detached });

export const remapWebSockets = (port) => {
  const W = window.WebSocket;
  window.WebSocket = function (u, p) { return new W('ws://127.0.0.1:' + port, p); };
  window.WebSocket.prototype = W.prototype;
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
};

export const mapWebSocketHosts = ({ hosts, rest }) => {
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

// Answers every relay socket a browser context asks for from a relay on this host, so that nothing is published
// elsewhere; the page itself never dials one. cut(n) leaves only the first n addresses answering.
export const answerRelays = async (context, relayPort, WebSocket, { dev = true } = {}) => {
  const asked = new Set();
  const open = new Set();
  let kept = Infinity;
  const answering = (url) => [...asked].indexOf(url) < kept;
  await context.routeWebSocket(/^wss?:/, (socket) => {
    if (dev && socket.url().startsWith('ws://127.0.0.1:') && !socket.url().includes(':' + relayPort)) return socket.connectToServer();
    asked.add(socket.url());
    if (!answering(socket.url())) return socket.close();
    const relaySide = new WebSocket('ws://127.0.0.1:' + relayPort);
    const waiting = [];
    const link = { url: socket.url(), drop: () => { relaySide.close(); socket.close(); } };
    open.add(link);
    relaySide.on('open', () => { for (const m of waiting.splice(0)) relaySide.send(m); });
    relaySide.on('message', (data) => socket.send(String(data)));
    relaySide.on('error', () => socket.close());
    socket.onMessage((m) => { if (relaySide.readyState === 1) relaySide.send(m); else waiting.push(m); });
    socket.onClose(() => { open.delete(link); relaySide.close(); });
  });
  return { asked, cut: (n) => { kept = n; for (const link of [...open]) if (!answering(link.url)) { open.delete(link); link.drop(); } }, mend: () => { kept = Infinity; } };
};

// A page with no identity opens the first-visit choice. A witness that needs an identity makes a new key through it and
// then skips the welcome steps it opens, as a witness did when a key was made on the first visit. A page that already
// has an identity is left as it is.
export const freshKey = async (page, { wizard = false } = {}) => {
  await page.waitForFunction(() => window.appReady === true && (!!window.state.nostrPubkey || !!document.querySelector('.ov-auth-panel')), null, { timeout: 40000 }).catch(() => {});
  const choice = await page.evaluate(() => !window.state.nostrPubkey && !!document.querySelector('.ov-auth-panel'));
  if (choice) {
    await page.locator('.ov-auth-tab', { hasText: 'Make a new key' }).click();
    await page.locator('.ov-auth-primary', { hasText: 'Generate new key' }).click();
  }
  if (!wizard) await page.locator('#frSkip').click({ timeout: choice ? 8000 : 2000 }).catch(() => {});
};
