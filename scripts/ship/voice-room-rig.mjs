import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startDevServer, guardLive } from './rig.mjs';
import { spawn, spawnSync } from 'node:child_process';

export const require = createRequire(new URL('../../package.json', import.meta.url));
export const { chromium } = require('playwright');
import { evalPoll } from './eval-poll.mjs';
export const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
export const { WebSocketServer } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
export const { EphemeralRelay } = await import(wireweaveDir + '/src/ephemeral-relay.js');
export const { generateSecretKey, getPublicKey } = await import(wireweaveDir + '/node_modules/nostr-tools/lib/esm/pure.js');
const bytesOf = (h) => Uint8Array.from(h.match(/../g).map((b) => parseInt(b, 16)));

export const WORK = fs.mkdtempSync(path.join(process.env.OUT_DIR || os.tmpdir(), 'voice-room-'));
export const PORT = Number(process.env.PORT || 5340);
export const RELAY_PORT = Number(process.env.RELAY_PORT || 7640);
export const RATE = 48000;
export const TONES = [523, 659, 784, 988, 1175, 1397];
export const REELECT_LIMIT_MS = Number(process.env.REELECT_LIMIT_MS || 15000);
export const HEAR_LIMIT_MS = Number(process.env.HEAR_LIMIT_MS || 30000);
export const SPEECH_DIR = process.env.SPEECH_DIR;
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');

export const openVoicePage = async (page) => { await page.locator('.ds-g3-ibtn[aria-label="user settings"]').first().click({ timeout: 8000 }); await page.locator('.ds-g3-set-nav [role=button]', { hasText: 'Voice & Audio' }).click({ timeout: 8000 }); await page.locator('.vx-page').waitFor({ timeout: 8000 }); };
export const closeVoicePage = async (page) => { await page.locator('.ds-g3-set-close').click({ timeout: 8000 }); await page.locator('.ds-g3-set').waitFor({ state: 'detached', timeout: 8000 }); };

export const failures = [];
export const report = (ok, label) => { console.log((ok ? 'ok    ' : 'FAIL  ') + label); if (!ok) failures.push(label); };

export const toneWav = (hz) => {
  const samples = RATE * 4;
  const b = Buffer.alloc(44 + samples * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / RATE) * 0.3 * 32767), 44 + i * 2);
  return b;
};


export const readWav = (file) => {
  const b = fs.readFileSync(file);
  const out = new Float32Array((b.length - 44) / 2);
  for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(44 + i * 2) / 32768;
  return out;
};
export const wavFrom = (samples) => {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  return b;
};
export const speechMic = (leadSeconds, speechSeconds, offset) => {
  const files = fs.readdirSync(SPEECH_DIR).filter((f) => f.endsWith('.wav')).sort();
  const out = new Float32Array(Math.round((leadSeconds + speechSeconds) * RATE));
  let at = Math.round(leadSeconds * RATE);
  for (let k = 0; at < out.length; k++) {
    const clip = readWav(path.join(SPEECH_DIR, files[(offset + k) % files.length]));
    const take = Math.min(clip.length, out.length - at);
    out.set(clip.subarray(0, take), at);
    at += take + Math.round(0.7 * RATE);
  }
  return out;
};

import { remapWebSockets as wsInit } from './rig.mjs';
export { wsInit };

export const rawAudioInit = () => {
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = (constraints) => {
    if (constraints && constraints.audio) constraints = { ...constraints, audio: { ...(typeof constraints.audio === 'object' ? constraints.audio : {}), echoCancellation: false, noiseSuppression: false, autoGainControl: false } };
    return gum(constraints);
  };
};

export const probeInit = () => {
  const taps = new WeakMap();
  let ctx = null;
  const tapOf = (el) => {
    ctx = ctx || new AudioContext({ sampleRate: 48000 });
    if (taps.has(el) && taps.get(el).stream === el.srcObject) return taps.get(el);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 16384;
    analyser.smoothingTimeConstant = 0;
    const source = ctx.createMediaStreamSource(el.srcObject);
    source.connect(analyser);
    const tap = { analyser, stream: el.srcObject, source };
    taps.set(el, tap);
    return tap;
  };
  window.__probe = async (ms) => {
    const els = [...document.querySelectorAll('audio[data-voice-peer]')].filter((el) => el.srcObject);
    const accum = els.map(() => ({ power: null, rms: 0, n: 0 }));
    const taps2 = els.map(tapOf);
    if (ctx.state !== 'running') await ctx.resume();
    const until = performance.now() + ms;
    while (performance.now() < until) {
      await new Promise((r) => setTimeout(r, 100));
      els.forEach((el, i) => {
        const a = taps2[i].analyser;
        const f = new Float32Array(a.frequencyBinCount);
        a.getFloatFrequencyData(f);
        const t = new Float32Array(a.fftSize);
        a.getFloatTimeDomainData(t);
        let s = 0; for (let k = 0; k < t.length; k++) s += t[k] * t[k];
        const acc = accum[i];
        if (!acc.power) acc.power = new Float64Array(f.length);
        for (let k = 0; k < f.length; k++) acc.power[k] += Math.pow(10, f[k] / 10);
        acc.rms += Math.sqrt(s / t.length);
        acc.n++;
      });
    }
    return els.map((el, i) => {
      const acc = accum[i];
      let best = 0;
      for (let k = 4; k < acc.power.length; k++) if (acc.power[k] > acc.power[best]) best = k;
      return { key: el.dataset.voicePeer, muted: !!el.muted, volume: el.volume, trackLive: el.srcObject.getAudioTracks().some((t) => t.readyState === 'live'), hz: Math.round(best * 48000 / 16384), rms: +(acc.rms / acc.n).toFixed(5) };
    });
  };
  window.__hubLog = [];
  const hookTimer = setInterval(() => {
    let session = null;
    try { session = window.nostrVoice.session(); } catch {}
    if (!session || session.__hubHooked) return;
    session.__hubHooked = true;
    if (!session.remoteKeys) session.remoteKeys = () => [...session.peers.keys()];
    clearInterval(hookTimer);
    session.addEventListener('dbg', (e) => window.__hubLog.push({ at: Date.now(), type: 'dbg', ...e.detail }));
    session.addEventListener('dc-open', (e) => window.__hubLog.push({ at: Date.now(), type: 'dc-open', peer: e.detail.peerPubkey.slice(0, 6) }));
    for (const type of ['hub-changed', 'hub-lost', 'route-retry', 'signal-drop', 'link-state', 'tombstone', 'peer-replaced']) session.addEventListener(type, (e) => window.__hubLog.push({ t: Math.round(performance.now()), at: Date.now(), type, hub: e.detail.hub && e.detail.hub.slice(0, 6), previous: e.detail.previous && e.detail.previous.slice(0, 6), silent: e.detail.silent, hb: e.detail.hbAgeMs, net: e.detail.netAgeMs, peer: (e.detail.peer || e.detail.from || '').slice(0, 6) || undefined, why: e.detail.why, state: e.detail.state, kind: e.detail.type }));
  }, 100);
  window.__upload = async (ms) => {
    const session = window.nostrVoice.session();
    const snap = async () => {
      let payload = 0, header = 0, transport = 0;
      for (const [, peer] of session.peers) {
        if (!peer.pc) continue;
        const stats = await peer.pc.getStats();
        stats.forEach((r) => {
          if (r.type === 'outbound-rtp') { payload += r.bytesSent || 0; header += r.headerBytesSent || 0; }
          if (r.type === 'candidate-pair' && (r.nominated || r.selected) && r.state === 'succeeded') transport += r.bytesSent || 0;
        });
      }
      return { payload, header, transport, peers: session.peers.size };
    };
    const a = await snap();
    await new Promise((r) => setTimeout(r, ms));
    const b = await snap();
    return { payload: b.payload - a.payload, header: b.header - a.header, transport: b.transport - a.transport, peersBefore: a.peers, peersAfter: b.peers };
  };
  window.__videoState = () => {
    const session = window.nostrVoice.session();
    const out = {};
    const vs = window.state.voiceVideos || {};
    for (const k of Object.keys(vs)) out[k] = vs[k].getVideoTracks().map((t) => ({ readyState: t.readyState, muted: t.muted }));
    const frames = {};
    for (const [pk, peer] of session.peers) { frames[pk.slice(0, 12)] = peer.pc ? peer.pc.getReceivers().filter((r) => r.track.kind === 'video').map((r) => r.track.readyState + (r.track.muted ? '/muted' : '/flowing')) : []; }
    return { videos: out, receivers: frames, participants: session.getParticipants().map((p) => ({ key: p.key, hasVideo: !!p.hasVideo })) };
  };
};

export let relay = null;
export let dev = null;

export const WITNESS_BASE = process.env.WITNESS_BASE || '';

export const startRig = async () => {
  if (WITNESS_BASE) return;
  relay = new EphemeralRelay({ WebSocketServer, port: RELAY_PORT });
  dev = startDevServer(PORT);
  await wait(2500);
};
export const spawnedBrowsers = new Set();
export const stopRig = () => { try { dev?.kill(); } catch {} try { relay?.close?.(); } catch {} };
export const reapBrowsers = () => {
  for (const child of spawnedBrowsers) { if (child.pid) { signalTree(child.pid, 'SIGCONT'); signalTree(child.pid, 'SIGKILL'); } }
  spawnedBrowsers.clear();
};
process.on('exit', () => { reapBrowsers(); stopRig(); });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130));

export const chromeArgs = (mic, dir, port) => ['--headless=new', '--no-sandbox', '--remote-debugging-port=' + port, '--user-data-dir=' + dir, '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream' + (process.env.FAKE_CAMERAS ? '=device-count=' + process.env.FAKE_CAMERAS : ''), '--auto-select-desktop-capture-source=Entire screen', '--enable-usermedia-screen-capturing', '--use-file-for-fake-audio-capture=' + mic, '--window-size=1440,900', '--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2', 'about:blank'];
export let cdpPort = Number(process.env.CDP_BASE || 9440);
export const launchChrome = async (mic, tag) => {
  let port = cdpPort++;
  while (await fetch('http://127.0.0.1:' + port + '/json/version').then((r) => r.ok, () => false)) port = cdpPort++;
  const dir = path.join(WORK, 'profile-' + tag);
  const child = spawn(process.env.CHROME_EXE || chromium.executablePath(), chromeArgs(mic, dir, port), { stdio: 'ignore' });
  spawnedBrowsers.add(child);
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch('http://127.0.0.1:' + port + '/json/version'); if (r.ok) break; } catch {}
    await wait(200);
  }
  const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port);
  return { browser, child };
};

export let seq = 0;
export const spawnPeer = async (tag, { silent = false, mesh = false, speechOffset = null, key: forcedKey = null, pubkey: forcedPubkey = null, noKey = false } = {}) => {
  const index = seq++;
  const hz = TONES[index % TONES.length];
  let mic = path.join(WORK, 'tone-' + hz + '.wav');
  if (speechOffset !== null) { mic = path.join(WORK, 'speech-' + tag + '.wav'); fs.writeFileSync(mic, wavFrom(speechMic(Number(process.env.THREAD_LEAD_S || 30), Number(process.env.THREAD_SPEECH_S || 24), speechOffset))); mic += '%noloop'; }
  else if (!silent && !fs.existsSync(mic)) fs.writeFileSync(mic, toneWav(hz));
  if (silent) { mic = path.join(WORK, 'silence.wav'); if (!fs.existsSync(mic)) { const quiet = toneWav(hz); quiet.fill(0, 44); fs.writeFileSync(mic, quiet); } }
  const { browser, child } = await launchChrome(mic, tag + '-' + index);
  const context = browser.contexts()[0];
  await context.grantPermissions(['microphone', 'camera']).catch(() => {});
  const page = context.pages()[0] || await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  page.on('pageerror', (e) => console.log('      pageerror ' + tag + ' ' + e.message));
  if (!WITNESS_BASE) await page.addInitScript(wsInit, RELAY_PORT);
  await page.addInitScript(rawAudioInit);
  await page.addInitScript(probeInit);
  const key = forcedKey || hex(generateSecretKey());
  if (!noKey) await page.addInitScript(([k, pk]) => { try { if (!localStorage.getItem('zn_sk')) { localStorage.setItem('zn_sk', k); localStorage.setItem('zn_pk', pk); } } catch {} }, [key, forcedPubkey || getPublicKey(bytesOf(key))]);
  await page.goto(WITNESS_BASE ? WITNESS_BASE + '?cb=' + Date.now() : 'http://127.0.0.1:' + PORT + '/nostr-chat/?local=1&cb=' + Date.now());
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await page.waitForFunction(() => window.appReady === true, null, { timeout: 40000 });
      if (!noKey) await page.locator('#frSkip').click({ timeout: 1500 }).catch(() => {});
      await page.evaluate(() => { window.stateSignals.setupOpen.value = false; });
      break;
    } catch { await wait(1500); }
  }
  const pubkey = await page.evaluate(() => window.state.nostrPubkey);
  if (mesh) await page.evaluate(() => { const s = window.nostrVoice.session(); s._sfuShouldHaveConnectionTo = () => true; s._sfuElect = () => {}; s._sfuRelayAll = () => {}; });
  const storedKey = await page.evaluate(() => { try { return localStorage.getItem('zn_sk'); } catch { return null; } });
  if (forcedKey && storedKey !== forcedKey) console.log('      key not applied for ' + tag + ' stored=' + (storedKey ? storedKey.slice(0, 6) : null) + ' wanted=' + forcedKey.slice(0, 6));
  return { tag, hz, browser, context, page, pubkey, key: noKey ? null : (storedKey || key), child, pid: child.pid, alive: true };
};

export const makeServerWithVoice = async (first) => {
  const sid = await evalPoll(first.page, async () => { await window.__zellous.servers.create('room-' + Date.now().toString(36)); return window.state.currentServerId; });
  await wait(3000);
  await evalPoll(first.page, () => window.channelManager.showCreateModal(null, null));
  await wait(400);
  await first.page.selectOption('#ccType', 'voice');
  await first.page.fill('#ccName', 'voice-one');
  await first.page.locator('#ccSubmit').click();
  await wait(4000);
  return sid;
};

export const joinServer = async (peer, sid) => {
  guardLive(sid, 'VOICE_ROOM');
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await peer.page.waitForFunction(() => window.appReady === true, null, { timeout: 40000 });
      await evalPoll(peer.page, async (s) => { await window.__zellous.servers.join(s, { name: 'room' }); }, sid);
      break;
    } catch (e) { console.log('      joinServer retry ' + peer.tag + ': ' + String(e.message).split('\n')[0]); await wait(2000); }
  }
  await wait(2500);
};

export const joinVoice = async (peer) => {
  await peer.page.evaluate(() => { const a = [...document.querySelectorAll('.ca-rail-channels a')].find((x) => x.textContent.includes('voice-one')); a && a.click(); });
  await peer.page.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 20000 });
  await wait(2500);
  await evalPoll(peer.page, () => window.nostrVoice.setMuted(false));
};

export const stateOf = (peer) => peer.page.evaluate(() => {
  const s = window.nostrVoice.session();
  return { hub: s.sfu.hub, peers: [...s.peers.entries()].map(([k, p]) => [k, p.pc && p.pc.connectionState]), relayed: s.relayed ? [...s.relayed.keys()] : [], participants: s.getParticipants().filter((p) => !p.isLocal).length, muted: s.muted, deafened: s.deafened };
});

export const diag = (peer) => evalPoll(peer.page, async () => {
  const session = window.nostrVoice.session();
  const out = [];
  for (const [pk, p] of session.peers) {
    const stats = await p.pc.getStats();
    const rtp = [];
    stats.forEach((r) => { if (r.type === 'inbound-rtp' || r.type === 'outbound-rtp') rtp.push(r.type[0] + ':' + r.kind + ':' + (r.bytesReceived ?? r.bytesSent) + ':mid' + r.mid); });
    out.push({ pk: pk.slice(0, 6), conn: p.pc.connectionState, sig: p.pc.signalingState, tx: p.pc.getTransceivers().map((t) => t.mid + ':' + t.direction + '/' + t.currentDirection + ':s=' + (t.sender.track ? t.sender.track.readyState + (t.sender.track.enabled ? '+' : '-') : 'none') + ':r=' + t.receiver.track.readyState + (t.receiver.track.muted ? 'M' : '')), rtp });
  }
  return out;
});

export const treePids = (root) => {
  const rows = spawnSync('ps', ['-eo', 'pid=,ppid=']).stdout.toString().trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const out = new Set([root]);
  let grew = true;
  while (grew) { grew = false; for (const [pid, ppid] of rows) if (out.has(ppid) && !out.has(pid)) { out.add(pid); grew = true; } }
  return [...out];
};
export const signalTree = (root, signal) => { if (!root) return; for (const pid of treePids(root)) { try { process.kill(pid, signal); } catch {} } };

export const live = (peers) => peers.filter((p) => p.alive);

export const failPeer = async (peer, kind) => {
  if (kind === 'close') { await peer.page.close(); }
  else if (kind === 'crash') { process.kill(peer.pid, 'SIGKILL'); }
  else if (kind === 'offline') { await peer.context.setOffline(true); if (process.env.OFFLINE_FREEZE !== '0') signalTree(peer.pid, 'SIGSTOP'); }
  peer.alive = false;
};

export const busyMainThread = (peer, ms) => peer.page.evaluate((n) => { setTimeout(() => { const end = performance.now() + n; while (performance.now() < end); }, 0); }, ms);

export const hubEvents = (peer) => peer.page.evaluate(() => window.__hubLog.map((e) => e.type + ':' + (e.hub || '')));
export const name = (peers, pubkey) => (peers.find((p) => p.pubkey === pubkey) || { tag: pubkey ? pubkey.slice(0, 8) : 'none' }).tag;

export const hearMatrix = async (peers, { ms = 1500, silent = new Set(), deaf = new Set() } = {}) => {
  const alive = live(peers);
  const results = await Promise.all(alive.map(async (l) => [l, await l.page.evaluate((t) => window.__probe(t), ms).catch(() => [])]));
  const rows = [];
  for (const [listener, els] of results) {
    for (const speaker of alive) {
      if (speaker === listener) continue;
      const mine = els.filter((e) => e.key === speaker.pubkey);
      const best = mine.sort((a, b) => b.rms - a.rms)[0] || null;
      const heard = !!best && !best.muted && best.volume > 0 && best.rms > 0.003 && Math.abs(best.hz - speaker.hz) <= 12;
      const wrong = els.filter((e) => e.key === speaker.pubkey && e.rms > 0.003 && Math.abs(e.hz - speaker.hz) > 12);
      const expectHeard = !silent.has(speaker.tag) && !deaf.has(listener.tag);
      rows.push({ listener: listener.tag, speaker: speaker.tag, expectHeard, heard, rms: best ? best.rms : 0, hz: best ? best.hz : 0, want: speaker.hz, muted: best ? best.muted : null, wrong: wrong.length, elements: mine.length });
    }
  }
  return rows;
};

export const printMatrix = (rows) => { for (const r of rows) console.log('      ' + r.listener + ' <- ' + r.speaker + ' heard=' + r.heard + ' rms=' + r.rms + ' hz=' + r.hz + ' (tone ' + r.want + ') elMuted=' + r.muted + ' elements=' + r.elements); };

export const matrixOk = (rows) => rows.every((r) => r.heard === r.expectHeard && r.wrong === 0 && r.elements <= 1);

export const settle = async (peers, label, opts = {}) => {
  if (process.env.QUICK_FAIL) opts = { ...opts, limit: Number(process.env.QUICK_FAIL) };
  const t0 = Date.now();
  let rows = [];
  while (Date.now() - t0 < (opts.limit || HEAR_LIMIT_MS)) {
    rows = await hearMatrix(peers, { ms: Number(process.env.SETTLE_MS || 1200), ...opts });
    if (matrixOk(rows)) { const ms = Date.now() - t0; return { ok: true, ms, rows }; }
  }
  printMatrix(rows);
  for (const [p, st] of await hubOf(peers)) console.log('      state ' + p.tag + ' ' + JSON.stringify({ hub: name(peers, st.hub), peers: st.peers.map(([k, c]) => name(peers, k) + ':' + c), relayed: st.relayed.map((k) => name(peers, k)), participants: st.participants }));
  if (process.env.DIAG) for (const p of live(peers)) console.log('      diag ' + p.tag + ' ' + JSON.stringify(await diag(p)));
  return { ok: false, ms: Date.now() - t0, rows };
};

export const bootRoom = async (count, { mesh = false } = {}) => {
  const peers = [];
  for (let i = 0; i < count; i++) peers.push(await spawnPeer('P' + (i + 1), { mesh }));
  const sid = await makeServerWithVoice(peers[0]);
  for (const p of peers.slice(1)) await joinServer(p, sid);
  for (const p of peers) { await evalPoll(p.page, () => window.channelManager && 0); await joinVoice(p); await wait(1500); }
  return { peers, sid };
};

export const closeAll = async (peers) => { for (const p of peers) { signalTree(p.pid, 'SIGCONT'); await p.browser.close().catch(() => {}); signalTree(p.pid, 'SIGKILL'); spawnedBrowsers.delete(p.child); } };

export const hubOf = async (peers) => {
  const states = await Promise.all(live(peers).map(async (p) => [p, await stateOf(p)]));
  return states;
};

export const waitHubAgreement = async (peers, { not = null, limit = 30000, pollMs = 300 } = {}) => {
  const t0 = Date.now();
  while (Date.now() - t0 < limit) {
    const states = await hubOf(peers);
    const hubs = new Set(states.map(([p, s]) => (s.hub === null ? '__null' : s.hub)));
    if (hubs.size === 1) { const h = [...hubs][0]; if (h !== '__null' && h !== not) return { hub: h, ms: Date.now() - t0 }; }
    await wait(pollMs);
  }
  return null;
};
export { evalPoll };
