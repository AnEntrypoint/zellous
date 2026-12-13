import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { spawnFirefox } from './voice-firefox-rig.mjs';
import { evalPoll, wait, failures, report, startRig, stopRig, reapBrowsers, spawnPeer, makeServerWithVoice, joinServer, joinVoice, closeAll, TONES, wireweaveDir } from './voice-room-rig.mjs';

// Three people: the hub and one other can build no connection (every candidate between them is taken out of their
// signals), a third reaches both. With the switch on, each of the two hears the other by way of the third, which
// can neither read what it forwards nor make it. --red runs it with the switch off and with the sealing removed.
if (process.argv.includes('--red')) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'carry-red-'));
  for (const name of fs.readdirSync(wireweaveDir)) {
    if (name === 'node_modules') fs.symlinkSync(path.join(wireweaveDir, name), path.join(copy, name));
    else if (!name.startsWith('.')) fs.cpSync(path.join(wireweaveDir, name), path.join(copy, name), { recursive: true });
  }
  const file = path.join(copy, 'src', 'voice-carry.js');
  const source = fs.readFileSync(file, 'utf8');
  const changes = [
    ["const box = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, key, plain));", 'const box = plain;'],
    ["const plain = new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: frame.subarray(HEAD, HEAD + IV), additionalData: frame.subarray(0, HEAD) }, key, frame.subarray(HEAD + IV)));", 'const plain = frame.slice(HEAD + IV);'],
  ];
  fs.writeFileSync(file, changes.reduce((text, [from, to]) => { if (!text.includes(from)) throw new Error('not found: ' + from); return text.replace(from, () => to); }, source));
  const cases = [['with the switch off the two never hear each other', { CARRY_OFF: '1' }, 'carry-heard'], ['with the sealing removed the carrier reads and forges', { WIREWEAVE_DIR: copy }, 'carry-sealed']];
  let all = true;
  for (const [name, env, expect] of cases) {
    const run = spawnSync(process.execPath, [process.argv[1]], { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 400000 });
    const caught = String(run.stdout).split('\n').find((l) => l.startsWith('FAIL  ' + expect));
    all = !!caught && run.status === 1 && all;
    console.log((caught ? 'ok    ' : 'FAIL  ') + name + ': ' + (caught || String(run.stdout).split('\n').slice(-14).join('\n')));
  }
  fs.rmSync(copy, { recursive: true, force: true });
  console.log(all ? 'VOICE_CARRY_RED_OK ' + cases.length : 'VOICE_CARRY_RED_FAIL');
  process.exit(all ? 0 : 1);
}

const OFF = !!process.env.CARRY_OFF;
const peers = [];
const keyOf = (peer) => peer.page.evaluate(() => window.__zellous.wireweave.auth.pubkey);
const loudest = (peer, from) => evalPoll(peer.page, async (pk) => {
  const stream = window.nostrVoice.session().getRemoteStream(pk);
  if (!stream) return null;
  const context = new AudioContext();
  await context.resume();
  const analyser = context.createAnalyser();
  analyser.fftSize = 8192;
  context.createMediaStreamSource(stream).connect(analyser);
  await new Promise((r) => setTimeout(r, 1500));
  const bins = new Float32Array(analyser.frequencyBinCount);
  analyser.getFloatFrequencyData(bins);
  let best = 0;
  for (let i = 1; i < bins.length; i += 1) if (bins[i] > bins[best]) best = i;
  const out = { hz: Math.round((best * context.sampleRate) / analyser.fftSize), db: Math.round(bins[best]) };
  await context.close();
  return out;
}, from);
const toneOk = (heard, hz) => !!heard && Math.abs(heard.hz - hz) <= 12 && heard.db > -60;
try {
  await startRig();
  // h is the hub (it asks to be, as the bridge does), c reaches both, x cannot reach h.
  const FF = process.env.X_BROWSER === 'firefox';
  const h = await spawnPeer('h'), c = await spawnPeer('c'), x = FF ? await spawnFirefox('x') : await spawnPeer('x');
  const xHz = FF ? x.hz : TONES[2];
  peers.push(h, c, x);
  const sid = await makeServerWithVoice(h);
  await joinServer(c, sid);
  await joinServer(x, sid);
  const keys = { h: await keyOf(h), c: await keyOf(c), x: await keyOf(x) };
  for (const peer of peers) await peer.page.evaluate((on) => { if (on) localStorage.setItem('zellous-voice-carry', '1'); else localStorage.setItem('zellous-voice-carry', '0'); window.nostrVoice.session(); }, !OFF);
  await h.page.evaluate(() => { window.nostrVoice.session().stableRelay = true; });
  for (const [peer, other] of [[x, keys.h], [h, keys.x]]) await peer.page.evaluate((blocked) => {
    const session = window.nostrVoice.session();
    const publish = session._publishSignal.bind(session);
    const nowhere = (line) => line.replace(/(candidate:\S+ \d+ \S+ \d+ )\S+/g, (all, head) => head + '192.0.2.1');
    const bare = (d) => (d && d.sdp ? { type: d.type, sdp: nowhere(d.sdp) } : Array.isArray(d) ? d.map((c) => ({ ...c, candidate: nowhere(c.candidate || '') })) : d);
    session._publishSignal = (to, type, data, ...rest) => (to !== blocked ? publish(to, type, data, ...rest) : publish(to, type, bare(data), ...rest));
    session._reflexiveAddrs = () => [];
  }, other);
  await c.page.evaluate(() => {
    const carry = window.nostrVoice.session().carry;
    window.__seen = [];
    const frame = carry.frame.bind(carry);
    carry.frame = (from, bytes) => { if (window.__seen.length < 40) window.__seen.push({ from, bytes: Array.from(bytes) }); return frame(from, bytes); };
  });
  for (const peer of [h, c, x]) {
    await joinVoice(peer);
    await peer.page.evaluate(() => { window.nostrVoice.session().setPttMode(false); window.nostrVoice.setMuted(false); });
  }
  const carried = async () => (await x.page.evaluate(() => window.nostrVoice.session().carry.status().received)) > 50 && (await h.page.evaluate(() => window.nostrVoice.session().carry.status().received)) > 50;
  const until = Date.now() + (OFF ? 60000 : 90000);
  while (Date.now() < until && !(await carried())) await wait(1000);
  await wait(3000);

  const direct = await x.page.evaluate((hub) => window.nostrVoice.session().peers.get(hub)?.pc?.connectionState || 'none', keys.h);
  report(direct !== 'connected', 'carry-blocked x and h have no direct connection: ' + direct);
  const tally = await x.page.evaluate(() => window.nostrVoice.session().linkOutcomes());
  report(tally.pairs.direct >= 1 && tally.pairs.none >= 1 && Object.keys(tally.noPath).length > 0, 'carry-counted x counts a direct pair and one without: ' + JSON.stringify(tally));
  const hearsH = await loudest(x, keys.h), hearsX = await loudest(h, keys.x), cHearsX = await loudest(c, keys.x);
  report(toneOk(hearsH, TONES[0]), 'carry-heard x hears the tone of h: ' + JSON.stringify(hearsH));
  report(toneOk(hearsX, xHz), 'carry-heard h hears the tone of x: ' + JSON.stringify(hearsX));
  report(toneOk(cHearsX, xHz), 'carry-carrier c still hears x directly: ' + JSON.stringify(cHearsX));
  const sealed = await c.page.evaluate(([hub, person]) => {
    const hex = (list) => list.map((b) => b.toString(16).padStart(2, '0')).join('');
    const bodies = window.__seen.map((f) => hex(f.bytes.slice(66)));
    return { frames: bodies.length, readable: bodies.filter((b) => b.includes(hub) || b.includes(person)).length };
  }, [keys.h, keys.x]);
  report(sealed.frames > 0 && sealed.readable === 0, 'carry-sealed the carrier can read nothing in what it forwards: ' + JSON.stringify(sealed));
  const refusedAtH = () => h.page.evaluate(() => window.nostrVoice.session().carry.status().refused);
  const before = await refusedAtH();
  const forged = await c.page.evaluate(async (hub) => {
    const session = window.nostrVoice.session();
    const taken = window.__seen.find((f) => f.from !== hub);
    if (!taken) return null;
    const bytes = Uint8Array.from(taken.bytes);
    bytes[bytes.length - 20] ^= 255;
    session.peers.get(hub).carryDc.send(bytes);
    session.peers.get(hub).carryDc.send(Uint8Array.from(taken.bytes));
    return true;
  }, keys.h);
  await wait(1500);
  const after = await refusedAtH();
  report(!!forged && after >= before + 2, 'carry-sealed a changed frame and a replayed one are refused by h: ' + before + ' then ' + after);
  const d = await spawnPeer('d');
  peers.push(d);
  await joinServer(d, sid);
  await joinVoice(d);
  await d.page.evaluate(() => { window.nostrVoice.session().setPttMode(false); window.nostrVoice.setMuted(false); });
  const dKey = await keyOf(d);
  const there = async (peer, from) => { const end = Date.now() + 40000; let heard = null; while (Date.now() < end) { heard = await loudest(peer, from); if (heard && heard.db > -60) break; await wait(1500); } return heard; };
  const dHearsX = await there(d, keys.x), xHearsD = await there(x, dKey);
  report(toneOk(dHearsX, xHz), 'carry-forwarded a fourth person hears x through the hub: ' + JSON.stringify(dHearsX));
  report(toneOk(xHearsD, FF ? TONES[2] : TONES[3]), 'carry-forwarded x hears the fourth person: ' + JSON.stringify(xHearsD));
  const status = await x.page.evaluate(() => window.nostrVoice.session().carry.status());
  console.log('      x ' + JSON.stringify(status));

  await closeAll([c]);
  console.log('      after carrier closed: ' + JSON.stringify(await x.page.evaluate(() => { const s = window.nostrVoice.session(); return { status: s.carry.status(), peers: [...s.peers].map(([k, p]) => k.slice(0, 6) + ':' + (p.pc && p.pc.connectionState)), parts: s.getParticipants().map((p) => p.key || p.identity) }; })));
  const gone = Date.now() + 60000;
  while (Date.now() < gone && (await x.page.evaluate(() => window.nostrVoice.session().carry.status().links.length)) > 0) await wait(1000);
  report((await x.page.evaluate(() => window.nostrVoice.session().carry.status().links.length)) === 0, 'carry-ends when the carrier goes, the carried link is dropped');
} catch (e) { report(false, 'carry-run reached the end: ' + String(e && e.message || e).split('\n')[0].slice(0, 300)); }
finally { try { await closeAll(peers); } catch {} stopRig(); reapBrowsers(); }
console.log(failures.length ? 'VOICE_CARRY_FAIL ' + failures.length : 'VOICE_CARRY_OK');
process.exit(failures.length ? 1 : 0);
