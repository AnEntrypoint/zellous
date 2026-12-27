import path from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = path.resolve(process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname);
if (process.argv.includes('--red')) {
  const { mutated, redRun } = await import('./term-rig.mjs');
  const { rmSync } = await import('node:fs');
  const cases = [
    ['with one stamp counter for every address', ['src/dtag.js', "export const replaceableTs = (address = '') => {", "export const replaceableTs = () => { const address = '';"], 'restart-stamp'],
    ['without holding back a presence that would run ahead', ['src/voice.js', 'lead > PRESENCE_LEAD_S', 'false'], 'restart-burst'],
    ['with every announced restart closing the connection', ['src/voice.js', 'if (stale && since && stale.since >= since) return;', ''], 'restart-rebirth'],
    ['with an event dropped once the open relays have it', ['src/relay-pool.js', '[...this.relays.keys()].every(', '[...this.relays].filter(([, r]) => r.ws?.readyState === 1).map(([u]) => u).every('], 'restart-later-relay'],
    ['with every waiting version sent', ['src/relay-pool.js', '    this._dropSuperseded(event);\n', ''], 'restart-newest'],
  ];
  let ok = true;
  for (const [name, change, expect] of cases) {
    const broken = mutated(dir, [change]);
    ok = redRun(process.argv[1], { name, env: { WIREWEAVE_DIR: broken }, expect }) && ok;
    rmSync(broken, { recursive: true, force: true });
  }
  console.log(ok ? 'VOICE_RESTART_RED_OK ' + cases.length : 'VOICE_RESTART_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const load = (file) => import(pathToFileURL(dir + '/' + file).href);
const { VoiceSession } = await load('src/voice.js');
const { RelayPool } = await load('src/relay-pool.js');
const { heldFor, offerOrder } = await load('src/voice-negotiation.js');
const failed = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const seconds = () => Math.floor(Date.now() / 1000);
const me = 'a'.repeat(64);
const other = 'b'.repeat(64);

const sent = [];
const session = (extra = {}) => Object.assign(Object.create(VoiceSession.prototype), {
  auth: { pubkey: me, isLoggedIn: () => true, sign: async (t) => t }, pool: { publish: (e) => sent.push({ ...e, lead: e.created_at - seconds() }) },
  _early: heldFor(), _orphans: heldFor(), _offers: offerOrder(), outcomes: { attempt: () => ({ local() {}, state() {}, closing() {} }), snapshot: () => ({}) }, roomId: 'room', channelName: 'one', serverId: 's', displayName: 'me', _joinTs: Date.now(), userMuted: false,
  links: {
    stay: { seal: (to, message, name) => ({ content: { v: 1, enc: 'nip44-stay', box: JSON.stringify(message) }, slot: name }), open: (from, content) => JSON.parse(content.box), hold() {}, take: () => [] },
    presence: () => ({}), offerFlags: () => ({}), learn() {}, admit() {}, takeOffer() {}, forget() {},
  },
  forward: { capable: false, forget() {} }, videoForward: { forget() {} }, seen: new Map(), participants: new Map(), pubkeyByShortId: new Map(), retrySchedule: {},
  _reflexiveAddrs: () => [], _dbg() {}, _emit() {}, _admits: () => true, _maybeConnect() {}, _cancelReconnect() {}, getParticipants: () => [],
  ...extra,
});

const voice = session();
for (let i = 0; i < 40; i++) await voice._publishSignal(other, 'ice', [{ n: i }]);
for (let i = 0; i < 10; i++) await voice._publishSignal(other, 'restart', null);
await voice._publishPresence('join');
const joined = sent.at(-1);
check('restart-stamp after a burst of signals presence is dated by the clock, so a reload is not refused', joined.lead <= 1, 'presence ' + joined.lead + ' s ahead after 50 signals');
sent.length = 0;
for (let i = 0; i < 20; i++) { voice.userMuted = i % 2 === 0; await voice._publishPresence('mute'); }
const burst = Math.max(...sent.map((e) => e.lead));
await wait(2600);
const last = sent.at(-1);
check('restart-burst twenty changes at once stay within three seconds of the clock, and the last state still goes out', burst <= 3 && sent.length < 20 && JSON.parse(last.content).muted === false, sent.length + ' sent, furthest ' + burst + ' s ahead, last muted ' + JSON.parse(last.content).muted);
clearTimeout(voice._leadTimer);

const rebirth = async (signalSince) => {
  const closed = [];
  const before = Date.now() - 60000;
  const after = Date.now();
  const held = { pc: { signalingState: 'stable', addIceCandidate: async () => {} }, fsm: {}, bufferedCandidates: [], remoteDescSet: false };
  const s = session({ _presenceOrder: new Map(), peers: new Map([[other, held]]), participants: new Map([['nostr-' + other.slice(0, 12), {}]]), seen: new Map([[other, { ts: before, since: before }]]), _closePeer: (pk) => closed.push(pk) });
  s._handleSignal({ pubkey: other, created_at: seconds(), content: JSON.stringify({ enc: 'nip44-stay', box: JSON.stringify({ type: 'ice', data: [], ...(signalSince ? { since: signalSince === 'new' ? after : before } : {}) }) }) });
  s._onPresence({ pubkey: other, content: JSON.stringify({ action: 'join', ts: after, since: after }) });
  return closed.length;
};
const kept = await rebirth('new');
const stale = await rebirth('old');
const unsaid = await rebirth('');
check('restart-rebirth a connection already built with the new session survives its announcement; an older one is replaced', kept === 0 && stale === 1 && unsaid === 1, 'new ' + kept + ', old ' + stale + ', no session named ' + unsaid + ' closed');

const sockets = new Map();
class Socket {
  constructor(url) { this.url = url; this.readyState = 0; this.got = []; sockets.set(url, this); }
  send(text) { const [kind, event] = JSON.parse(text); if (kind === 'EVENT') this.got.push(event.id); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen(); }
}
const pool = new RelayPool({ relays: ['wss://early.test', 'wss://late.test'], WebSocketImpl: Socket, fallbackRelays: [], autoRotate: false });
pool.connect();
await wait(50);
const event = (id, extra = {}) => ({ id: id.repeat(64), kind: 1, pubkey: me, created_at: seconds(), tags: [], content: '', sig: '0', ...extra });
const version = (id, at) => event(id, { kind: 30078, created_at: at, tags: [['d', 'one']] });
pool.publish(event('1'));
pool.publish(version('2', 100));
pool.publish(version('3', 101));
sockets.get('wss://early.test').open();
await wait(50);
sockets.get('wss://late.test').open();
await wait(50);
const late = sockets.get('wss://late.test').got.map((id) => id[0]);
check('restart-later-relay a relay that opens after the first is given what is waiting', late.includes('1') && late.includes('3'), 'late relay got ' + late.join(','));
check('restart-newest of a replaceable record only the newest version waits', !late.includes('2') && sockets.get('wss://early.test').got.length === 2, 'late relay got ' + late.join(','));
check('restart-drained nothing is left waiting once every relay has had it', pool.pending.length === 0, String(pool.pending.length));
pool.disconnect();

console.log(failed.length ? 'VOICE_RESTART_FAIL ' + failed.length : 'VOICE_RESTART_OK');
process.exit(failed.length ? 1 : 0);
