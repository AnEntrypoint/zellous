import path from 'node:path';
import { createRequire } from 'node:module';
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import { waitFor } from './wait-for.mjs';

// A host that restarted, seen through a slow relay: it still holds the old goodbye and hands it over after another
// relay has handed over the new hello. Real data sessions over real WebRTC (node-datachannel, from the sharesies
// checkout), two relays on this host, one of them answering late.
const dir = path.resolve(process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname);
if (process.argv.includes('--red')) {
  const { mutated, redRun } = await import('./term-rig.mjs');
  const { rmSync } = await import('node:fs');
  const cases = [
    ['with data presence read as it arrives', ['src/data.js', 'if (outOfOrder(this.presenceSeen.get(event.pubkey), mark)) return;', ''], 'order-data'],
    ['with voice presence read as it arrives', ['src/voice.js', 'if (outOfOrder(this._presenceOrder.get(event.pubkey), mark)) return;', ''], 'order-voice'],
    ['with the end of a replaced connection closing the new one', ['src/data.js', 'if (this.peers.get(peerPubkey) !== peer) return;', ''], 'order-stale'],
    ['with signals of an earlier session applied', ['src/data.js', 'if (data.peerSince && data.peerSince !== this.sessionStart) return;', ''], 'order-again'],
    ['with an older session never heard again', ['src/presence-order.js', 'return next.at <= seen.at + OTHER_SESSION_S;', 'return true;'], 'order-rule'],
  ];
  let ok = true;
  for (const [name, change, expect] of cases) {
    const broken = mutated(dir, [change]);
    ok = redRun(process.argv[1], { name, env: { WIREWEAVE_DIR: broken }, expect }) && ok;
    rmSync(broken, { recursive: true, force: true });
  }
  console.log(ok ? 'PRESENCE_ORDER_RED_OK ' + cases.length : 'PRESENCE_ORDER_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const need = createRequire(dir + '/package.json');
const load = (file) => import(pathToFileURL(dir + '/' + file).href);
const nostrTools = need('nostr-tools');
const own = createRequire(new URL('../../package.json', import.meta.url));
const xstate = await import(pathToFileURL(own.resolve('xstate')).href);
const { WebSocketServer, WebSocket } = own('ws');
const sharesies = process.env.SHARESIES_DIR || new URL('../../../sharesies', import.meta.url).pathname;
const rtc = await import(pathToFileURL(path.join(sharesies, 'node_modules/node-datachannel/dist/esm/polyfill/index.mjs')).href);
Object.assign(globalThis, { RTCPeerConnection: rtc.RTCPeerConnection, RTCSessionDescription: rtc.RTCSessionDescription, RTCIceCandidate: rtc.RTCIceCandidate });
const { createWireweave } = await load('src/wireweave.js');
const { EphemeralRelay } = await load('src/ephemeral-relay.js');
const { outOfOrder } = await load('src/presence-order.js');
const { createDataSession } = await load('src/data.js');
const session = (ww) => createDataSession({ fsm: ww.fsm, xstate, relayPool: ww.pool, auth: ww.auth, namespace: 'order', createPeerConnection: (config) => new rtc.RTCPeerConnection({ ...config, iceServers: [] }) });

const prompt = new EphemeralRelay({ WebSocketServer, verifyEvent: nostrTools.verifyEvent });
const slow = new EphemeralRelay({ WebSocketServer, verifyEvent: nostrTools.verifyEvent });
// In front of the slow relay: what is sent to it goes at once, what it answers arrives late.
const LATE_MS = 3000;
const delayed = [];
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const latePort = await freePort();
const front = new WebSocketServer({ port: latePort, host: '127.0.0.1' });
front.on('connection', (client) => {
  const behind = new WebSocket(slow.url);
  const waiting = [];
  behind.on('open', () => waiting.splice(0).forEach((m) => behind.send(m)));
  client.on('message', (m) => (behind.readyState === 1 ? behind.send(String(m)) : waiting.push(String(m))));
  behind.on('message', (m) => setTimeout(() => { delayed.push(String(m)); if (client.readyState === 1) client.send(String(m)); }, LATE_MS));
  client.on('close', () => behind.close());
});
const late = 'ws://127.0.0.1:' + latePort;

const clients = [];
const noMicrophone = { getUserMedia: async () => { throw new Error('no microphone here'); } };
const person = (relays, secret = null) => {
  const kept = new Map();
  const ww = createWireweave({ nostrTools, xstate, relays, extension: null, mediaDevices: noMicrophone, WebSocketImpl: WebSocket, storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) } });
  ww.pool.autoRotate = false;
  ww.pool.fallbackRelays = [];
  if (secret) ww.auth.importKey(secret);
  else ww.auth.generateKey();
  ww.pool.connect();
  clients.push(ww);
  return ww;
};
const failed = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const until = (fn, ms = 20000) => waitFor(fn, { timeout: ms, interval: 100, what: 'condition' }).then(() => true, () => false);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  // The host's first session: its hello and goodbye reach the slow relay.
  const first = person([slow.url]);
  await until(() => first.pool.connectedCount() === 1);
  const secret = first.auth.nsecEncode();
  const room = 'order-' + Date.now();
  const before = session(first);
  await before.connect(room, { displayName: 'host' });
  await pause(600);
  await before.disconnect();
  await pause(600);
  first.pool.disconnect?.();
  // It starts again and reaches only the prompt relay: the slow one goes on holding the goodbye.
  await pause(1100);
  const again = person([prompt.url], secret);
  await until(() => again.pool.connectedCount() === 1);
  const host = session(again);
  const heard = [];
  host.addEventListener('data', (e) => heard.push(typeof e.detail.data === 'string' ? e.detail.data : new TextDecoder().decode(e.detail.data)));
  await host.connect(room, { displayName: 'host' });
  const visitor = person([prompt.url, late]);
  await until(() => visitor.pool.connectedCount() === 2);
  const guest = session(visitor);
  await guest.connect(room, { displayName: 'guest' });
  const up = await until(() => guest.send(again.auth.pubkey, 'before'), 15000);
  const arrived = await until(() => delayed.some((m) => m.includes('\\"action\\":\\"leave\\"')), LATE_MS * 3);
  await pause(1500);
  const sent = guest.send(again.auth.pubkey, 'after');
  const got = await until(() => heard.includes('after'), 5000);
  check('order-data a guest stays connected to a restarted host when a slow relay hands over the old goodbye afterwards', up && arrived && sent && got && guest.getPeers().includes(again.auth.pubkey), 'connected ' + up + ', goodbye delivered late ' + arrived + ', still sends ' + sent + ', heard ' + heard.join());

  // The host leaves and comes straight back: the connection that was closed for the goodbye reports its end late.
  await host.disconnect();
  await host.connect(room, { displayName: 'host' });
  const back = await until(() => guest.send(again.auth.pubkey, 'back'), 15000);
  await pause(1500);
  const still = guest.send(again.auth.pubkey, 'still') && await until(() => heard.includes('still'), 5000);
  check('order-again a guest reconnects to a host that leaves and comes straight back, and stays', back && still, 'reconnected ' + back + ', still there ' + still);

  // A goodbye and the hello after it read back to back: the closed connection reports its end after the new one exists.
  const hostSays = async (action, at) => again.auth.sign({ kind: 30078, created_at: at, tags: [['d', 'wireweave-data:' + guest.roomId], ['action', action]], content: JSON.stringify({ action, name: 'host', ts: Date.now(), since: host.sessionStart }) });
  const stamp = guest.presenceSeen.get(again.auth.pubkey).at;
  guest._onPresence(await hostSays('leave', stamp + 1));
  guest._onPresence(await hostSays('join', stamp + 2));
  const fresh = guest.peers.get(again.auth.pubkey);
  await pause(2000);
  check('order-stale the connection that replaced one is not closed by the end of the one before', !!fresh && guest.peers.get(again.auth.pubkey) === fresh, 'made ' + !!fresh + ', still there ' + (guest.peers.get(again.auth.pubkey) === fresh));

  // Voice reads presence by the same order: a goodbye of an earlier session after the hello of a later one.
  const listener = person([prompt.url]);
  const voice = listener.ensureVoice({ serverId: 'x', displayName: 'listener' });
  const speaker = nostrTools.generateSecretKey();
  const now = Math.floor(Date.now() / 1000);
  const said = (action, since, at) => nostrTools.finalizeEvent({ kind: 30078, created_at: at, tags: [['d', 'zellous-voice:x'], ['action', action]], content: JSON.stringify({ action, name: 'speaker', ts: at * 1000, since }) }, speaker);
  voice._onPresence(said('join', now * 1000, now));
  voice._onPresence(said('leave', (now - 20) * 1000, now - 2));
  const there = voice.getParticipants().some((p) => p.identity === 'speaker');
  voice._onPresence(said('leave', now * 1000, now + 1));
  const gone = !voice.getParticipants().some((p) => p.identity === 'speaker');
  check('order-voice voice keeps someone whose old goodbye arrives after their new hello, and lets them go on their own', there && gone, 'stayed ' + there + ', then left ' + gone);
  check('order-rule a second device with an older session is heard when it speaks later', outOfOrder({ since: 2000, at: 100 }, { since: 1000, at: 100 }) && !outOfOrder({ since: 2000, at: 100 }, { since: 1000, at: 160 }) && !outOfOrder({ since: 1000, at: 100 }, { since: 2000, at: 99 }));
} catch (error) {
  check('order-run the run finished', false, error.stack.split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'PRESENCE_ORDER_FAIL ' + failed.length : 'PRESENCE_ORDER_OK');
front.close();
prompt.wss.close();
slow.wss.close();
process.exit(failed.length ? 1 : 0);
