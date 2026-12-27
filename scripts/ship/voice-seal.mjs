import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';
import { hostAddress } from './turn-responder.mjs';

if (process.argv.includes('--red')) {
  const unsealedContent = ['/src/voice.js', 'content: JSON.stringify(sealed.content) });', 'content: JSON.stringify({ ...sealed.content, type, data }) });'];
  const plainGoodbyeTaken = [
    ['/src/voice.js', 'if (data?.enc !== SEALED_VOICE) {', "if (data?.enc !== SEALED_VOICE && data?.type !== 'bye') {"],
    ['/src/voice.js', 'const opened = this.links.stay?.open(from, data);', "const opened = data.type === 'bye' ? data : this.links.stay?.open(from, data);"],
  ];
  const cases = [
    ['seal-clear', 'two', 'with signals sent readable', [unsealedContent]],
    ['seal-downgrade', 'two', 'with a plain goodbye taken from a key that seals', plainGoodbyeTaken],
  ];
  let all = true;
  for (const [expect, part, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page), SEAL_PART: part }, expect }) && all;
  console.log(all ? 'VOICE_SEAL_RED_OK ' + cases.length : 'VOICE_SEAL_RED_FAIL');
  process.exit(all ? 0 : 1);
}

const PART = process.env.SEAL_PART || 'all';
const wanted = (p) => PART === 'all' || PART === p;
const OWN = hostAddress();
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
    const sameConnectionKept = !(await eventually(() => owner.evaluate((pk) => !window.__held || window.nostrVoice._peers.get(pk) !== window.__held, mine), 5000));
    check('seal-downgrade a plain goodbye under a key that seals does not end the connection', two.up && sameConnectionKept, 'kept ' + sameConnectionKept);

    at = 'signer';
    const counted = await member.evaluate(() => ({ signals: new Set(window.__signed.filter((d) => d.startsWith('zellous-rtc:'))).size, encrypted: window.__encrypted }));
    const records = (await voiceRecords(t0));
    const own = records.signals.filter((e) => e.pubkey === mine).length;
    check('seal-signer nothing is encrypted with the person’s key and the signer is asked once for each signal and no more', counted.encrypted === 0 && own >= 1 && counted.signals === own, JSON.stringify({ ...counted, onRelays: own }));
    await leave(owner); await leave(member);
  }
  check('seal-errors no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('seal-run reached the end', false, at + ': ' + String(e && e.message).split('\n').slice(0, 4).join(' / '));
}
console.log(failed.length ? 'VOICE_SEAL_FAIL ' + failed.length : 'VOICE_SEAL_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
