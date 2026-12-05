import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { waitFor } from './wait-for.mjs';

// Staged reading of history (wireweave relay-compare.js) over relays on this host: what a comparing relay is spared,
// and that no event is lost whoever alone holds it. Real sockets, NIP-77 on both sides.
const dir = path.resolve(process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname);
if (process.argv.includes('--red')) {
  const { mutated, redRun } = await import('./term-rig.mjs');
  const { rmSync } = await import('node:fs');
  const cases = [
    ['with nothing staged', ['src/relay-compare.js', 'return STAGED.test(subId) &&', 'return false &&'], 'compare-spared'],
    ['with what the others lack never fetched', ['src/relay-compare.js', 'const ids = job.need.splice(0, FETCH_CHUNK);', 'const ids = job.need.splice(0).slice(0, 0);'], 'compare-one'],
    ['with the live half asking only for new dates', ['src/relay-pool.js', '({ ...f, limit: 0 })', '({ ...f, limit: 0, since: Math.floor(Date.now() / 1000) })'], 'compare-late'],
    ['with a silent relay taken as having nothing more', ['src/relay-compare.js', 'job.timer = setTimeout(() => this._fallBack(job), this.answerMs);', 'job.timer = setTimeout(() => this._done(job), this.answerMs);'], 'compare-broken'],
    ['with a comparing relay counted as answered at once', ['src/relay-pool.js', 'if (this.compare?.pending(url, subId)) return;', ''], 'compare-answered'],
    ['with a comparison dropped when the same is asked again', ['src/relay-pool.js', 'if (changed) this.compare?.drop(url, subId);', 'if (previous) this.compare?.drop(url, subId);'], 'compare-again'],
    ['with authority staged too', ['src/relay-compare.js', 'return STAGED.test(subId) &&', 'return'], 'compare-authority'],
  ];
  let ok = true;
  for (const [name, change, expect] of cases) {
    const broken = mutated(dir, [change]);
    ok = redRun(process.argv[1], { name, env: { WIREWEAVE_DIR: broken }, expect }) && ok;
    rmSync(broken, { recursive: true, force: true });
  }
  console.log(ok ? 'COMPARE_RED_OK ' + cases.length : 'COMPARE_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const need = createRequire(dir + '/package.json');
const load = (file) => import(pathToFileURL(dir + '/' + file).href);
const NT = need('nostr-tools');
const { nip77 } = NT;
const own = createRequire(new URL('../../package.json', import.meta.url));
const { WebSocketServer, WebSocket } = own('ws');
const { createRelayPool } = await load('src/relay-pool.js');
const { EphemeralRelay } = await load('src/ephemeral-relay.js');

const failed = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const until = (fn, ms = 15000) => waitFor(fn, { timeout: ms, interval: 50, what: 'condition' }).then(() => true, () => false);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const key = NT.generateSecretKey();
let n = 0;
const note = (text, ago = 7200) => NT.finalizeEvent({ kind: 42, created_at: Math.floor(Date.now() / 1000) - ago + (n += 1), tags: [['e', 'a'.repeat(64)]], content: text }, key);

// kind: 'plain' cannot compare, 'able' can, 'errs' says no to a comparison, 'mute' never answers one.
const relayOf = (kind, { delay = 0, negDelay = 0 } = {}) => {
  const relay = new EphemeralRelay({ WebSocketServer, negentropy: kind === 'plain' ? null : nip77 });
  relay.asked = [];
  relay.sent = 0;
  const send = relay._send.bind(relay);
  relay._send = (ws, msg) => {
    if (msg[0] === 'EVENT') relay.sent += 1;
    const wait = delay + (msg[0] === 'NEG-MSG' && !relay.probing ? negDelay : 0);
    if (wait) setTimeout(() => send(ws, msg), wait); else send(ws, msg);
  };
  const neg = relay._handleNeg.bind(relay);
  relay._handleNeg = (ws, msg) => {
    relay.probing = msg[1].startsWith('np');
    if (!relay.probing && msg[0] === 'NEG-OPEN' && kind === 'errs') return send(ws, ['NEG-ERR', msg[1], 'blocked: too many']);
    if (!relay.probing && kind === 'mute') return undefined;
    return neg(ws, msg);
  };
  const req = relay._handleReq.bind(relay);
  relay._handleReq = (ws, id, filters) => { relay.asked.push({ id, filters }); return req(ws, id, filters); };
  return relay;
};
const put = (relay, ...events) => relay.events.push(...events);
const world = async (relays) => {
  await until(() => relays.every((r) => r.port));
  const pool = createRelayPool({ relays: relays.map((r) => r.url), verifyEvent: NT.verifyEvent, WebSocketImpl: WebSocket, negentropy: nip77, autoRotate: false, fallbackRelays: [], compareOptions: { firstWaitMs: 1500, answerMs: 2500 } });
  pool.connect();
  await until(() => pool.connectedCount() === relays.length);
  await pause(500);
  return pool;
};
const read = (pool, subId = 'chat-room', filters = [{ kinds: [42], '#e': ['a'.repeat(64)], limit: 200 }]) => {
  const got = new Set();
  const seen = new Set();
  const state = { got, done: null };
  const finish = pool.eoseFromAll(() => { state.done = new Set(got); }, 20000);
  pool.subscribe(subId, filters, (e) => got.add(e.content), (url, asked) => { seen.add(url); finish(url, asked); });
  state.eosed = seen;
  return state;
};
const closing = [];

try {
  const shared = Array.from({ length: 60 }, (_, i) => note('shared ' + i));
  {
    const [a, b, c] = [relayOf('plain'), relayOf('plain'), relayOf('able')];
    for (const r of [a, b, c]) put(r, ...shared);
    put(a, note('only a')); put(b, note('only b')); put(c, note('only c one'), note('only c two'));
    const pool = await world([a, b, c]);
    closing.push(pool, a, b, c);
    const state = read(pool);
    await until(() => state.done);
    check('compare-spared a relay that can compare sends only what the others did not', c.sent === 2 && a.sent === 61 && pool.compare.counts.compared === 1, 'sent by plain ' + a.sent + ' and ' + b.sent + ', by comparing ' + c.sent);
    const want = ['only a', 'only b', 'only c one', 'only c two'];
    check('compare-one an event held by only one relay arrives, whichever relay that is', state.got.size === 64 && want.every((w) => state.got.has(w)), state.got.size + ' events');
    check('compare-answered when every relay counts as having answered, everything is there', !!state.done && state.done.size === 64 && state.eosed.size === 3, 'at that moment ' + state.done?.size);
    const back = note('dated long ago, published now', 90000);
    c.events.push(back);
    for (const [ws, subs] of c.clients) for (const [id, filters] of subs) if (c._matches(back, filters)) c._send(ws, ['EVENT', id, back]);
    check('compare-late an event dated long ago that reaches only the comparing relay afterwards still arrives', await until(() => state.got.has(back.content), 4000));
    c.events.push(note('added while away', 5000));
    const before = c.sent;
    for (const ws of c.clients.keys()) ws.close();
    const returned = await until(() => state.got.has('added while away'), 20000);
    check('compare-return after a reconnection only what is new is sent again', returned && c.sent - before === 1, 'sent ' + (c.sent - before));
    c.events.push(note('wanted by the second listener', 4000));
    const first = read(pool, 'chat-twice', [{ kinds: [42], '#e': ['a'.repeat(64)], limit: 300 }]);
    const second = read(pool, 'chat-twice', [{ kinds: [42], '#e': ['a'.repeat(64)], limit: 300 }]);
    check('compare-again asking the same again while a comparison is under way loses nothing', await until(() => second.got.has('wanted by the second listener'), 8000), 'first ' + first.got.size + ', second ' + second.got.size);
    c.asked.length = 0;
    for (const [id, filters] of [['policy-x', [{ kinds: [30078], limit: 50 }]], ['chat-deleted-x', [{ kinds: [5], limit: 50 }]], ['chat-live-x', [{ kinds: [5] }]], ['chat-new', [{ kinds: [42], since: Math.floor(Date.now() / 1000) - 10 }]]]) pool.subscribe(id, filters, () => {});
    await pause(700);
    const spared = c.asked.filter((q) => q.filters.some((f) => f.limit === 0)).map((q) => q.id);
    check('compare-authority authority, deletions and what is only just happening are asked of every relay in full', c.asked.length === 4 && !spared.length, c.asked.length + ' asked, staged: ' + (spared.join() || 'none'));
  }
  {
    const [a, b, slow, errs, mute] = [relayOf('plain'), relayOf('plain', { delay: 4000 }), relayOf('able', { negDelay: 5000 }), relayOf('errs'), relayOf('mute')];
    for (const r of [a, b, slow, errs, mute]) put(r, ...shared);
    put(b, note('only the slow plain one')); put(slow, note('only the slow comparer')); put(errs, note('only the refusing one')); put(mute, note('only the silent one'));
    const pool = await world([a, b, slow, errs, mute]);
    closing.push(pool, a, b, slow, errs, mute);
    const state = read(pool);
    const all = await until(() => state.got.size === 64, 25000);
    check('compare-slow an event held only by a slow relay arrives, read in full or by comparison', state.got.has('only the slow plain one') && state.got.has('only the slow comparer'), state.got.size + ' events');
    check('compare-broken a relay that refuses or ignores a comparison is read in full', all && state.got.has('only the refusing one') && state.got.has('only the silent one'), state.got.size + ' events, fell back ' + pool.compare.counts.fellBack);
  }
  {
    const three = [relayOf('able'), relayOf('able'), relayOf('able')];
    for (const r of three) put(r, ...shared);
    const pool = await world(three);
    closing.push(pool, ...three);
    const state = read(pool);
    await until(() => state.done);
    check('compare-two two relays are always read in full', three.map((r) => r.sent).sort((x, y) => x - y).join() === '0,60,60' && state.got.size === 60, three.map((r) => r.sent).join());
  }
} catch (error) {
  check('compare-run the run finished', false, error.stack.split('\n').slice(0, 4).join(' / '));
}
console.log(failed.length ? 'COMPARE_FAIL ' + failed.length : 'COMPARE_OK');
process.exit(failed.length ? 1 : 0);
