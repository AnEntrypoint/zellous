import { execFileSync } from 'node:child_process';
import { check, createRig, eventually, failed, redRun, wait, wireweaveDir } from './term-rig.mjs';
import { hostAddress } from './turn-responder.mjs';

// Sealed voice signals, by clicks, on local relays: what relays hold of a call between two current clients, a client of
// the library as it was before joining them either way round and in a room of three, a plain signal under a key that
// seals, and that the signer is asked for nothing but the records themselves.
const BEFORE = 'c41aae47e263d591964c7170da27bcb0cbb278ca';
if (process.argv.includes('--red')) {
  const cases = [
    ['seal-clear', 'two', 'with nothing sealed', [['/src/voice.js', 'const sealed = this._stay?.seal(', 'const sealed = null && this._stay?.seal('], ['/src/voice.js', 'if (!sealed && this._stay?.seals(toPubkey)) return;', ''], ['/src/voice.js', "else if (this._stay?.seals(from)) {", 'else if (false) {']]],
    ['seal-downgrade', 'two', 'with a plain signal still taken from a key that seals', [['/src/voice.js', "else if (this._stay?.seals(from)) {", 'else if (false) {']]],
    ['seal-old', 'old', 'with every plain signal refused', [['/src/voice.js', "else if (this._stay?.seals(from)) {", 'else if (this._stay) {']]],
  ];
  let all = true;
  for (const [expect, part, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page), SEAL_PART: part }, expect }) && all;
  console.log(all ? 'VOICE_SEAL_RED_OK ' + cases.length : 'VOICE_SEAL_RED_FAIL');
  process.exit(all ? 0 : 1);
}

const PART = process.env.SEAL_PART || 'all';
const wanted = (p) => PART === 'all' || PART === p;
const OWN = hostAddress();
const before = execFileSync('git', ['-C', wireweaveDir, 'show', BEFORE + ':src/voice.js'], { encoding: 'utf8' });
let rig;
let at = 'start';

const join = async (page) => {
  await page.locator('.ca-rail-channels a:visible', { hasText: /^General$/ }).first().click({ timeout: 15000 });
  await page.getByRole('button', { name: /^join/i }).first().click({ timeout: 3000 }).catch(() => {});
};
const leave = async (page) => { await page.evaluate(() => window.nostrVoice.disconnect()); await wait(1500); };
const hears = (page) => page.evaluate(async () => {
  let streams = 0;
  for (const peer of window.nostrVoice._peers.values()) {
    if (peer.pc.connectionState !== 'connected') continue;
    streams += [...(await peer.pc.getStats()).values()].filter((s) => s.type === 'inbound-rtp' && s.kind === 'audio' && s.packetsReceived > 50).length;
  }
  return streams;
});
const call = async (pages) => {
  const started = Date.now();
  for (const page of pages) { await join(page); await wait(800); }
  const up = await eventually(async () => (await Promise.all(pages.map(hears))).every((n) => n >= pages.length - 1), 60000);
  return { up, ms: Date.now() - started, heard: await Promise.all(pages.map(hears)) };
};
const tag = (e, name) => String(e.tags.find((t) => t[0] === name)?.[1] || '');
const voiceRecords = async (since) => {
  const all = (await Promise.all(rig.urls.map((url) => rig.stored(url, { kinds: [30078], since, limit: 2000 })))).flat();
  const of = (head) => [...new Map(all.filter((e) => tag(e, 'd').startsWith(head)).map((e) => [e.id, e])).values()];
  return { signals: of('zellous-rtc:'), presence: of('zellous-voice:') };
};
const seconds = () => Math.floor(Date.now() / 1000);
const readable = /candidate|ice-pwd|ice-ufrag|fingerprint|"type"|:(offer|answer|ice|bye|relay):/;

try {
  rig = await createRig();
  const owner = await rig.createServer('Sealed line');
  const server = (await rig.channelOf(owner)).server;
  const member = await rig.joinServer(server);
  for (const page of [owner, member]) await page.context().grantPermissions(['microphone']);

  if (wanted('two')) {
    at = 'two';
    await member.evaluate(() => {
      const auth = window.nostrVoice.session().auth;
      window.__signed = []; window.__encrypted = 0;
      const sign = auth.sign.bind(auth);
      auth.sign = (t) => { window.__signed.push(String(t.tags.find((x) => x[0] === 'd')?.[1] || '')); return sign(t); };
      for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(auth))) if (/crypt/i.test(name) && typeof auth[name] === 'function') { const real = auth[name].bind(auth); auth[name] = (...a) => { window.__encrypted += 1; return real(...a); }; }
    });
    const t0 = seconds();
    const two = await call([owner, member]);
    await wait(4000);
    const said = await voiceRecords(t0);
    const both = said.signals.map((e) => e.content + ' ' + tag(e, 'd')).join('\n') + said.presence.map((e) => e.content).join('\n');
    const shown = [OWN, ...(both.match(readable) || [])].filter((s) => both.includes(s));
    const lived = said.signals.map((e) => Number(tag(e, 'expiration')) - e.created_at);
    check('seal-clear two current clients hear each other, and relays hold no address, password, fingerprint or kind of signal', two.up && said.signals.length >= 3 && said.signals.every((e) => JSON.parse(e.content).enc === 'nip44-stay') && !shown.length && said.presence.every((e) => { const c = JSON.parse(e.content); return !('reflexive' in c) && (c.action === 'leave' || /^[0-9a-f]{64}$/.test(c.vk)); }) && lived.every((s) => s > 86300 && s <= 86400), JSON.stringify({ heard: two.heard, ms: two.ms, signals: said.signals.length, bytes: said.signals.reduce((n, e) => n + e.content.length, 0), shown }));

    at = 'downgrade';
    const memberKey = (await rig.channelOf(member)).pubkey;
    await owner.evaluate((pk) => { window.__held = window.nostrVoice._peers.get(pk); }, memberKey);
    await member.evaluate(async () => {
      const s = window.nostrVoice.session();
      const [to, peer] = [...s.peers.entries()][0];
      const fp = /a=fingerprint:(\S+ \S+)/.exec(peer.pc.localDescription.sdp)[1];
      const d = 'zellous-rtc:' + s.roomId + ':' + s.auth.pubkey + ':' + to + ':bye:sdp';
      s.pool.publish(await s.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000) + 1, tags: [['d', d], ['p', to], ['r', s.roomId]], content: JSON.stringify({ type: 'bye', data: { fp }, since: s._joinTs }) }));
    });
    const mine = memberKey;
    // The same connection, not one made again after the first was closed.
    const kept = !(await eventually(() => owner.evaluate((pk) => !window.__held || window.nostrVoice._peers.get(pk) !== window.__held, mine), 5000));
    check('seal-downgrade a plain goodbye under a key that seals does not end the connection', two.up && kept, 'kept ' + kept);

    at = 'signer';
    const counted = await member.evaluate(() => ({ signals: new Set(window.__signed.filter((d) => d.startsWith('zellous-rtc:'))).size, encrypted: window.__encrypted }));
    const records = (await voiceRecords(t0));
    const own = records.signals.filter((e) => e.pubkey === mine).length;
    check('seal-signer nothing is encrypted with the person’s key and the signer is asked once for each signal and no more', counted.encrypted === 0 && own >= 1 && counted.signals === own, JSON.stringify({ ...counted, onRelays: own }));
    await leave(owner); await leave(member);
  }

  if (wanted('old')) {
    at = 'old';
    const old = await rig.joinServer(server);
    await old.context().grantPermissions(['microphone']);
    await old.context().route((url) => url.pathname.endsWith('/deps/wireweave/src/voice.js'), (route) => route.fulfill({ contentType: 'text/javascript', body: before }));
    await old.reload();
    await eventually(() => old.evaluate(() => !!window.nostrVoice && !!window.state.currentServerId), 60000);
    await wait(3000);
    const results = [];
    for (const [first, second] of [[owner, old], [old, owner]]) {
      await wait(1100);
      const t = seconds();
      const made = await call([first, second]);
      const said = await voiceRecords(t);
      results.push({ up: made.up, heard: made.heard, ms: made.ms, plain: said.signals.filter((e) => !JSON.parse(e.content).enc).length, sealed: said.signals.filter((e) => JSON.parse(e.content).enc).length });
      await leave(first); await leave(second);
    }
    check('seal-old a client of the library as it was joins a current one either way round and they hear each other, in plain', results.every((r) => r.up && r.plain > 2 && r.sealed === 0), JSON.stringify(results));

    at = 'three';
    await wait(1100);
    const t = seconds();
    const room = await call([owner, member, old]);
    const said = await voiceRecords(t);
    const sealed = said.signals.filter((e) => JSON.parse(e.content).enc).length;
    check('seal-three in a room of three with one old client everyone hears the other two', room.up, JSON.stringify({ heard: room.heard, ms: room.ms, sealed, plain: said.signals.length - sealed }));
    for (const page of [owner, member, old]) await leave(page);
  }
  check('seal-errors no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('seal-run reached the end', false, at + ': ' + String(e && e.message).split('\n').slice(0, 4).join(' / '));
}
console.log(failed.length ? 'VOICE_SEAL_FAIL ' + failed.length : 'VOICE_SEAL_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
