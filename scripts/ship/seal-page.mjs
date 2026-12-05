import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

// Sealed signalling in two real browsers over real WebRTC and a relay that keeps everything: between two sealing
// sessions the relay holds no address and no kind of signal; a session of the released library (loaded from the pin,
// before sealing existed) still connects both ways round; after a peer said it seals, a plain signal of its key is
// refused. Also prints what sealing costs in bytes and time.
const RELEASED = 'https://cdn.jsdelivr.net/gh/AnEntrypoint/wireweave@6aa5ffa4f46f6fb5ec7a935acd3e91ba83e5f8eb/src/data.js';
if (process.argv.includes('--red')) {
  const results = [
    ['with signals published in clear', ['/deps/wireweave/src/data.js', 'const sealed = this.sealers.has(toPubkey);', 'const sealed = false;'], 'seal-clear'],
    ['with plain taken from a peer that seals', ['/deps/wireweave/src/data.js', "if (this.sealers.has(from)) { this._emit('signal-refused', { peerPubkey: from }); return; }", ''], 'seal-downgrade'],
  ].map(([name, change, expect]) => redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change]) }, expect }));
  console.log(results.every(Boolean) ? 'SEAL_PAGE_RED_OK ' + results.length : 'SEAL_PAGE_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

const start = async ({ room, relays, sealing, released }) => {
  const ww = await import('wireweave');
  const NT = window.NostrTools;
  const auth = new ww.NostrAuth({ nostrTools: NT });
  auth.generateKey();
  const pool = new ww.RelayPool({ relays, verifyEvent: NT.verifyEvent, autoRotate: false, fallbackRelays: [] });
  pool.connect();
  const make = released ? (await import(released)).createDataSession : ww.createDataSession;
  const seal = sealing ? ww.sessionSeal({ nostrTools: NT, secretKey: auth.privkey, admits: () => true }) : null;
  const data = make({ fsm: window.__zellous.wireweave.fsm, xstate: { createMachine: window.XState.createMachine, createActor: window.XState.createActor }, relayPool: pool, auth, namespace: 'seal-page', iceServers: [], seal });
  const it = { auth, pool, data, got: [], refused: 0, openedAt: 0, began: 0 };
  data.addEventListener('peer-open', () => { it.openedAt ||= Date.now(); });
  data.addEventListener('data', (e) => it.got.push(new TextDecoder().decode(e.detail.data)));
  data.addEventListener('signal-refused', () => { it.refused += 1; });
  window.__seal = it;
  it.began = Date.now();
  await data.connect(room, { displayName: 'p' });
  return { pubkey: auth.pubkey, roomId: data.roomId, began: it.began };
};

let rig;
const ADDRESS = /candidate:|IN IP[46] |ice-pwd|fingerprint/;
const mine = (events, ids) => events.filter((e) => e.tags.some((t) => t[0] === 'p' && ids.includes(t[1])) && e.tags.some((t) => t[0] === 'd' && t[1].startsWith('wireweave-data-rtc:')));
try {
  rig = await createRig();
  const pageA = await rig.open();
  const pageB = await rig.open();
  let n = 0;
  const pair = async (a, b) => {
    const room = 'seal-' + process.pid + '-' + (n += 1);
    const A = await pageA.evaluate(start, { room, relays: rig.urls, ...a });
    const B = await pageB.evaluate(start, { room, relays: rig.urls, ...b });
    const open = await eventually(async () => (await pageA.evaluate(() => window.__seal.openedAt)) && (await pageB.evaluate(() => window.__seal.openedAt)), 30000);
    let crossed = false;
    if (open) {
      await pageA.evaluate((k) => window.__seal.data.send(k, new TextEncoder().encode('across')), B.pubkey);
      crossed = await eventually(async () => (await pageB.evaluate(() => window.__seal.got.join())).includes('across'), 8000);
    }
    const ms = open ? (await pageB.evaluate(() => window.__seal.openedAt)) - B.began : null;
    await wait(1200);
    const signals = mine(await rig.stored(rig.urls[0], { kinds: [30078] }), [A.pubkey, B.pubkey]);
    return { A, B, open, crossed, ms, signals, bytes: signals.reduce((s, e) => s + JSON.stringify(e).length, 0) };
  };
  const stop = async () => { for (const p of [pageA, pageB]) await p.evaluate(async () => { await window.__seal.data.disconnect(); window.__seal.data._stopHeartbeat(); window.__seal.pool.disconnect(); }); };

  const sealed = await pair({ sealing: true }, { sealing: true });
  const clear = sealed.signals.filter((e) => ADDRESS.test(e.content) || /:(offer|answer|ice):/.test(e.tags.find((t) => t[0] === 'd')[1]));
  check('seal-clear two sealing sessions connect and the relay holds no address, password, fingerprint or kind of their signals', sealed.open && sealed.crossed && sealed.signals.length >= 3 && !clear.length, 'signals ' + sealed.signals.length + ', in clear ' + clear.length + ', connected ' + sealed.crossed);

  await pageB.evaluate(async ([to, room]) => {
    const it = window.__seal;
    const signed = await it.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'wireweave-data-rtc:' + room + ':planted'], ['p', to], ['r', room]], content: JSON.stringify({ type: 'ice', data: [{ candidate: 'candidate:1 1 udp 1 203.0.113.9 9 typ host', sdpMid: '0' }] }) });
    it.pool.publish(signed);
  }, [sealed.A.pubkey, sealed.A.roomId]);
  check('seal-downgrade a plain signal under the key of a peer that seals is refused', await eventually(async () => (await pageA.evaluate(() => window.__seal.refused)) === 1, 8000), 'refused ' + (await pageA.evaluate(() => window.__seal.refused)));
  await stop();

  for (const [name, a, b] of [['a released session connects to a sealing one', { sealing: true }, { released: RELEASED }], ['a sealing session connects to a released one', { released: RELEASED }, { sealing: true }]]) {
    const got = await pair(a, b);
    check('seal-old ' + name, got.open && got.crossed && got.signals.some((e) => ADDRESS.test(e.content)), 'open ' + got.open + ', data ' + got.crossed + ', ' + got.ms + ' ms');
    await stop();
  }

  const runs = { plain: [], sealed: [] };
  for (let i = 0; i < 6; i++) {
    for (const [kind, side] of [['plain', { sealing: false }], ['sealed', { sealing: true }]]) {
      const got = await pair(side, side);
      if (got.open) runs[kind].push({ ms: got.ms, bytes: got.bytes, signals: got.signals.length });
      await stop();
    }
  }
  const middle = (list, key) => [...list].map((r) => r[key]).sort((x, y) => x - y)[Math.floor(list.length / 2)];
  for (const kind of ['plain', 'sealed']) console.log('INFO ' + kind + ': ' + runs[kind].length + ' joins, median ' + middle(runs[kind], 'ms') + ' ms (' + runs[kind].map((r) => r.ms).join(' ') + '), median ' + middle(runs[kind], 'bytes') + ' bytes in ' + middle(runs[kind], 'signals') + ' signals');
  check('seal-all every measured join connected', runs.plain.length === 6 && runs.sealed.length === 6, runs.plain.length + ' plain, ' + runs.sealed.length + ' sealed');
  check('seal-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('seal-run reached the end', false, String(e && e.message || e).split('\n').slice(0, 3).join(' / ').slice(0, 500));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'SEAL_PAGE_FAIL ' + failed.length : 'SEAL_PAGE_OK');
process.exit(failed.length ? 1 : 0);
