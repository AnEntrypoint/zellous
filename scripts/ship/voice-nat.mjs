import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { evalPoll, wait, failures, report, startRig, stopRig, reapBrowsers, spawnPeer, makeServerWithVoice, joinServer, joinVoice, closeAll, TONES, wireweaveDir } from './voice-room-rig.mjs';
import { startNat, behindRouter } from './natbox.mjs';

// Voice between browsers behind simulated routers (natbox.mjs), with no setting touched.
//   steps  one person's router gives each destination the next port: the two connect directly.
//   random one person's router gives each destination a random port: two people alone are told why they cannot
//          hear each other; a third who can be reached joins and the sound is carried by itself.
//   cone   ordinary routers: direct, and nothing is carried.
// --red runs steps without port prediction and random with carrying off by default.
const parts = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const wanted = parts.length ? parts : ['steps', 'random', 'cone'];

if (process.argv.includes('--red')) {
  const cases = [
    ['without port prediction the two behind stepping ports never connect', 'steps', 'port-predict.js', [['if (step > STEP_MAX) return [];', 'return [];']], 'nat-direct'],
    ['with carrying never on nobody is carried', 'random', 'voice-carry.js', [['let on = true;', 'let on = false;'], ['on = !!value;', 'on = false;']], 'nat-carried'],
  ];
  let all = true;
  for (const [name, part, file, changes, expect] of cases) {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'nat-red-'));
    for (const entry of fs.readdirSync(wireweaveDir)) {
      if (entry === 'node_modules') fs.symlinkSync(path.join(wireweaveDir, entry), path.join(copy, entry));
      else if (!entry.startsWith('.')) fs.cpSync(path.join(wireweaveDir, entry), path.join(copy, entry), { recursive: true });
    }
    const target = path.join(copy, 'src', file);
    fs.writeFileSync(target, changes.reduce((source, [from, to]) => { if (!source.includes(from)) throw new Error('not found: ' + from); return source.replace(from, () => to); }, fs.readFileSync(target, 'utf8')));
    const run = spawnSync(process.execPath, [process.argv[1], part], { env: { ...process.env, WIREWEAVE_DIR: copy }, encoding: 'utf8', timeout: 400000 });
    const caught = String(run.stdout).split('\n').find((l) => l.startsWith('FAIL  ' + expect));
    all = !!caught && run.status === 1 && all;
    console.log((caught ? 'ok    ' : 'FAIL  ') + name + ': ' + (caught || String(run.stdout).split('\n').slice(-14).join('\n')));
    fs.rmSync(copy, { recursive: true, force: true });
  }
  console.log(all ? 'VOICE_NAT_RED_OK ' + cases.length : 'VOICE_NAT_RED_FAIL');
  process.exit(all ? 0 : 1);
}

const address = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
if (!address) throw new Error('no non-loopback address to put the routers on');
let nat = null;
const peers = [];
const keyOf = (peer) => peer.page.evaluate(() => window.__zellous.wireweave.auth.pubkey);
const arrive = async (tag, kind, sid) => {
  const peer = await spawnPeer(tag);
  peers.push(peer);
  peer.router = await nat.router(kind);
  await peer.page.evaluate(behindRouter, peer.router.stun);
  if (sid) await joinServer(peer, sid);
  return peer;
};
const talk = async (peer) => {
  await joinVoice(peer);
  await peer.page.evaluate(() => { window.nostrVoice.session().setPttMode(false); window.nostrVoice.setMuted(false); });
  peer.key = await keyOf(peer);
};
const room = async (hubKind, otherKind) => {
  const h = await arrive('h', hubKind);
  const sid = await makeServerWithVoice(h);
  const x = await arrive('x', otherKind, sid);
  await h.page.evaluate(() => { window.nostrVoice.session().stableRelay = true; });
  await talk(h);
  await talk(x);
  return { h, x, sid };
};
const until = async (ms, check) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await check(); if (last) return last; await wait(1500); } return last; };
const connectionTo = (peer, other) => peer.page.evaluate((pk) => window.nostrVoice.session().peers.get(pk)?.pc?.connectionState || 'none', other.key);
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
}, from.key);
const hears = async (label, peer, from) => {
  const heard = await until(30000, async () => { const h = await loudest(peer, from); return h && h.db > -60 && Math.abs(h.hz - from.hz) <= 12 ? h : null; });
  report(!!heard, label + ' ' + peer.tag + ' hears ' + from.tag + ': ' + JSON.stringify(heard));
};
const status = (peer) => peer.page.evaluate(() => window.nostrVoice.session().carry.status());
const shownNotice = (peer) => peer.page.evaluate(() => document.querySelector('.ds-g3-voice [role=alert]')?.textContent || '');

const run = {
  async steps() {
    const { h, x } = await room('cone', 'steps');
    const direct = await until(60000, async () => (await connectionTo(x, h)) === 'connected');
    report(!!direct, 'nat-direct stepping ports: x and h connect directly: ' + (await connectionTo(x, h)) + ', router passed ' + x.router.passed + ' dropped ' + x.router.dropped);
    if (!direct) {
      if (process.env.NAT_LOG) for (const p of [h, x]) console.log(p.tag, p.router.stun, p.router.next, p.router.maps.size, JSON.stringify(await p.page.evaluate(() => ({ debug: window.nostrVoice.session().debug(), log: (window.__hubLog || []).filter((e) => e.type === 'dbg').slice(-60).map((e) => [e.t, e.k, e.peer, e.state, e.type, e.n, e.why, e.err].filter((v) => v !== undefined).join(' ')), patched: String(window.RTCPeerConnection).slice(0, 60) }))));
      return;
    }
    await hears('nat-direct', x, h);
    await hears('nat-direct', h, x);
    const predicted = await h.page.evaluate(() => (window.__hubLog || []).filter((e) => e.k === 'predict').length);
    report(predicted > 0, 'nat-direct h tried ports ahead of those x showed: ' + predicted);
    report((await status(x)).links.length === 0, 'nat-direct nothing is carried');
  },
  async random() {
    const { h, x, sid } = await room('cone', 'random');
    const told = await until(75000, () => shownNotice(x));
    report(/cannot connect|No (direct )?connection/.test(told || ''), 'nat-alone x is told why: ' + JSON.stringify(told));
    report((await connectionTo(x, h)) !== 'connected', 'nat-alone x and h have no direct connection');
    const c = await arrive('c', 'open', sid);
    await talk(c);
    const carried = await until(150000, async () => (await status(x)).received > 50 && (await status(h)).received > 50);
    report(!!carried, 'nat-carried the third person carries both ways with nothing switched on: ' + JSON.stringify(await status(x)));
    if (!carried) return;
    await hears('nat-carried', x, h);
    await hears('nat-carried', h, x);
    const cleared = await until(30000, async () => !(await shownNotice(x)));
    report(!!cleared, 'nat-carried the notice is gone: ' + JSON.stringify(await shownNotice(x)));
  },
  async cone() {
    const { h, x, sid } = await room('cone', 'cone');
    const c = await arrive('c', 'cone', sid);
    await talk(c);
    const direct = await until(60000, async () => (await connectionTo(x, h)) === 'connected' && (await connectionTo(c, h)) === 'connected');
    report(!!direct, 'nat-cone ordinary routers connect directly');
    await hears('nat-cone', x, h);
    await wait(25000);
    const counts = await Promise.all([h, x, c].map(status));
    report(counts.every((s) => s.sent === 0 && s.forwarded === 0 && !s.asked && s.links.length === 0), 'nat-cone nothing is carried or asked for: ' + JSON.stringify(counts.map((s) => [s.sent, s.forwarded, s.links.length])));
    report((await shownNotice(x)) === '' && (await shownNotice(h)) === '', 'nat-cone no notice');
  },
};

try {
  await startRig();
  nat = await startNat(address);
  for (const part of wanted) {
    await run[part]();
    await closeAll(peers.splice(0));
  }
} catch (e) { report(false, 'nat-run reached the end: ' + String(e && e.message || e).split('\n')[0].slice(0, 300)); }
finally { try { await closeAll(peers); } catch {} nat?.stop(); stopRig(); reapBrowsers(); }
console.log(failures.length ? 'VOICE_NAT_FAIL ' + failures.length : 'VOICE_NAT_OK');
process.exit(failures.length ? 1 : 0);
