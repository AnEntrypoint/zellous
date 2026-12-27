import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { evalPoll, wait, failures, report, startRig, stopRig, reapBrowsers, spawnPeer, makeServerWithVoice, joinServer, joinVoice, closeAll, TONES, wireweaveDir, openVoicePage, closeVoicePage } from './voice-room-rig.mjs';
import { hostAddress, startTurnResponder } from './turn-responder.mjs';
import { startNat, behindRouter } from './natbox.mjs';

const parts = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const wanted = parts.length ? parts : ['steps', 'random', 'cone', 'turn'];

if (process.argv.includes('--red')) {
  const cases = [
    ['without port prediction the two behind stepping ports never connect', 'steps', [['port-predict.js', 'if (step > STEP_MAX) return [];', 'return [];']], 'nat-direct'],
    ['with forwarding off nobody is passed on', 'random', [['linkage.js', 'let forwarding = forward;', 'let forwarding = false;'], ['mesh/node.js', 'let forwarding = forward;', 'let forwarding = false;']], 'nat-forwarded'],
  ];
  let all = true;
  for (const [name, part, changes, expect] of cases) {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'nat-red-'));
    for (const entry of fs.readdirSync(wireweaveDir)) {
      if (entry === 'node_modules') fs.symlinkSync(path.join(wireweaveDir, entry), path.join(copy, entry));
      else if (!entry.startsWith('.')) fs.cpSync(path.join(wireweaveDir, entry), path.join(copy, entry), { recursive: true });
    }
    for (const [file, from, to] of changes) {
      const target = path.join(copy, 'src', file);
      const source = fs.readFileSync(target, 'utf8');
      if (!source.includes(from)) throw new Error('not found in ' + file + ': ' + from);
      fs.writeFileSync(target, source.replace(from, () => to));
    }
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
const room = async (firstKind, otherKind) => {
  const h = await arrive('h', firstKind);
  const sid = await makeServerWithVoice(h);
  const x = await arrive('x', otherKind, sid);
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
const pathTo = (peer, other) => peer.page.evaluate((pk) => window.nostrVoice.session().peerPath(pk), other.key);
const allPaths = (peer) => peer.page.evaluate(() => window.nostrVoice.session().peerPaths().map((p) => p.path));
const forwardedNote = (peer) => peer.page.evaluate(() => { const e = document.querySelector('#zl-forwarded-note'); return e && !e.hidden ? e.textContent : ''; });
const turnWarning = (peer) => peer.page.evaluate(() => { const e = document.querySelector('#zl-turn-warning'); if (!e || e.hidden) return null; const box = e.getBoundingClientRect(); return { text: e.textContent, width: Math.round(box.width), fontPx: parseFloat(getComputedStyle(e).fontSize) }; });
const setRelayServer = async (peer, line) => {
  await openVoicePage(peer.page);
  await peer.page.locator('#vx-turn-list').fill(line);
  await peer.page.locator('#vx-turn-save').click();
  await closeVoicePage(peer.page);
};
const shownNotice = (peer) => peer.page.evaluate(() => document.querySelector('.ds-g3-voice [role=alert]')?.textContent || '');

const run = {
  async steps() {
    const { h, x } = await room('cone', 'steps');
    const direct = await until(60000, async () => (await connectionTo(x, h)) === 'connected');
    report(!!direct, 'nat-direct stepping ports: x and h connect directly: ' + (await connectionTo(x, h)) + ', router passed ' + x.router.passed + ' dropped ' + x.router.dropped);
    if (!direct) {
      if (process.env.NAT_LOG) for (const p of [h, x]) console.log(p.tag, p.router.stun, p.router.next, p.router.maps.size, JSON.stringify(await p.page.evaluate(() => ({ debug: window.nostrVoice.session().debug(), log: (window.__voiceLog || []).filter((e) => e.type === 'dbg').slice(-60).map((e) => [e.t, e.k, e.peer, e.state, e.type, e.n, e.why, e.err].filter((v) => v !== undefined).join(' ')), patched: String(window.RTCPeerConnection).slice(0, 60) }))));
      return;
    }
    await hears('nat-direct', x, h);
    await hears('nat-direct', h, x);
    const predicted = await h.page.evaluate(() => (window.__voiceLog || []).filter((e) => e.k === 'predict').length);
    report(predicted > 0, 'nat-direct h tried ports ahead of those x showed: ' + predicted);
    report((await pathTo(x, h)).path === 'direct', 'nat-direct nothing is passed on: ' + JSON.stringify(await pathTo(x, h)));
  },
  async random() {
    const { h, x, sid } = await room('cone', 'random');
    const told = await until(75000, () => shownNotice(x));
    report(/cannot connect|No (direct )?connection/.test(told || ''), 'nat-alone x is told why: ' + JSON.stringify(told));
    report((await connectionTo(x, h)) !== 'connected', 'nat-alone x and h have no direct connection');
    const c = await arrive('c', 'open', sid);
    await talk(c);
    const forwarded = await until(150000, async () => { const there = await pathTo(x, h); return there.path === 'forwarded' && there.via === c.key && (await pathTo(h, x)).path === 'forwarded'; });
    report(!!forwarded, 'nat-forwarded the third person passes both ways on with nothing switched on: ' + JSON.stringify(await pathTo(x, h)));
    if (!forwarded) return;
    await hears('nat-forwarded', x, h);
    await hears('nat-forwarded', h, x);
    const note = await until(10000, () => forwardedNote(x));
    report(/passed on through/.test(note || ''), 'nat-forwarded the page notes it quietly: ' + JSON.stringify(note));
    report((await turnWarning(x)) === null, 'nat-forwarded no TURN warning');
    const cleared = await until(30000, async () => !(await shownNotice(x)));
    report(!!cleared, 'nat-forwarded the notice is gone: ' + JSON.stringify(await shownNotice(x)));
  },
  async turn() {
    const relay = await startTurnResponder({ username: 'witness', password: 'passphrase-one', relayIp: hostAddress() });
    try {
      const h = await arrive('h', 'random');
      const sid = await makeServerWithVoice(h);
      const x = await arrive('x', 'random', sid);
      for (const peer of [h, x]) await setRelayServer(peer, relay.url + ' witness passphrase-one');
      await talk(h);
      await talk(x);
      const onRelay = await until(150000, async () => (await pathTo(x, h)).path === 'turn');
      report(!!onRelay, 'nat-turn with nobody to pass it on, the pair falls back to the relay server: ' + JSON.stringify(await pathTo(x, h)) + ' ' + JSON.stringify(relay.seen));
      const warning = await until(10000, () => turnWarning(x));
      report(!!warning && /WARNING: NOT A DIRECT CONNECTION/.test(warning.text) && warning.fontPx >= 18 && warning.width >= 500, 'nat-turn the page warns in large print and says why: ' + JSON.stringify(warning));
      await hears('nat-turn', x, h);
    } finally { relay.close(); }
  },
  async cone() {
    const { h, x, sid } = await room('cone', 'cone');
    const c = await arrive('c', 'cone', sid);
    await talk(c);
    const direct = await until(60000, async () => (await connectionTo(x, h)) === 'connected' && (await connectionTo(c, h)) === 'connected');
    report(!!direct, 'nat-cone ordinary routers connect directly');
    await hears('nat-cone', x, h);
    await wait(25000);
    const paths = await Promise.all([h, x, c].map(allPaths));
    report(paths.every((list) => list.length === 2 && list.every((p) => p === 'direct')), 'nat-cone every pair is direct: ' + JSON.stringify(paths));
    report((await forwardedNote(x)) === '' && (await forwardedNote(h)) === '', 'nat-cone nothing is shown as passed on');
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
