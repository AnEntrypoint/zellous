import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startDevServer } from './rig.mjs';
import { align, features, medianF0, toRate16k, unionCoverage, missingRunPresent, HOP, HOP_MS } from './thread-catchup-align.mjs';

export const require = createRequire(new URL('../../package.json', import.meta.url));
export const { chromium } = require('playwright');
import { evalPoll } from './eval-poll.mjs';
import { pause, waitFor, waitInPage } from './wait-for.mjs';
export const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
export const { WebSocketServer } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
export const { EphemeralRelay } = await import(wireweaveDir + '/src/ephemeral-relay.js');
export const { generateSecretKey, getPublicKey } = await import(wireweaveDir + '/node_modules/nostr-tools/lib/esm/pure.js');

export const SPEECH_DIR = process.env.SPEECH_DIR;
if (!SPEECH_DIR || !fs.existsSync(SPEECH_DIR) || !fs.readdirSync(SPEECH_DIR).some((f) => f.endsWith('.wav'))) {
  console.log('THREAD_CATCHUP_NOT_RUN: SPEECH_DIR must name a directory of 48 kHz mono 16-bit wav speech clips (real recorded read speech: the corpus is LibriSpeech test-clean and dev-clean clips, held outside this repository by the owner). Given: ' + (SPEECH_DIR || 'nothing'));
  console.log('Without it only the metric mode can run, and it fails against stand-in tone files because tones have no voiced frames to plant gaps in.');
  process.exit(0);
}
export const WORK = fs.mkdtempSync(path.join(process.env.OUT_DIR || os.tmpdir(), 'thread-catchup-'));
export const PORT = Number(process.env.PORT || 5230);
export const RELAY_PORT = Number(process.env.RELAY_PORT || 7530);
export const RATE = 48000;
export const LEAD_S = 7;
export const REPEAT_WINDOW_MS = 1600;
export const MISSING_VOICED_LIMIT_MS = 40;
export const launchOptions = (mic) => ({
  headless: true,
  args: [...(process.env.CHROME_FLAGS ? process.env.CHROME_FLAGS.split(' ') : []), '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(mic ? ['--use-file-for-fake-audio-capture=' + mic + '%noloop'] : [])],
  ...(process.env.CHROME_EXE ? { executablePath: process.env.CHROME_EXE } : {})
});
export const APP_BOOT_RETRY_BACKOFF_MS = 1500;
export const JOIN_RETRY_BACKOFF_MS = 1500;
export const POST_JOIN_SETTLE_MS = 2000;
export const SCREENSHOT_SCAN_INTERVAL_MS = 300;
export const SCENARIO_SCAN_INTERVAL_MS = 1000;
export const PAGE_PACING = { streamWarmupMs: 3000, afterFinalOwnTalkMs: 1000, runPollMs: 200, tailRecordMs: 2500 };
export const CLIP_WITNESS_PACING = { positionPollMs: 20, ownTalkMs: 3000, drainMs: 7500 };

export const readWav = (file) => {
  const b = fs.readFileSync(file);
  const out = new Float32Array((b.length - 44) / 2);
  for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(44 + i * 2) / 32768;
  return out;
};

export const wavBytes = (samples) => {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  return b;
};

export const speechFiles = fs.readdirSync(SPEECH_DIR).filter((f) => f.endsWith('.wav')).sort();
export const speech = (seconds, offset, gapMs = 700) => {
  const out = new Float32Array(Math.round(seconds * RATE));
  let at = 0;
  for (let k = 0; at < out.length; k++) {
    const clip = readWav(path.join(SPEECH_DIR, speechFiles[(offset + k) % speechFiles.length]));
    const take = Math.min(clip.length, out.length - at);
    out.set(clip.subarray(0, take), at);
    at += take + Math.round((gapMs / 1000) * RATE);
  }
  return out;
};
export const silence = (seconds) => new Float32Array(Math.round(seconds * RATE));
export const join = (...parts) => { const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
export const writeMic = (name, samples) => { const file = path.join(WORK, name + '.wav'); fs.writeFileSync(file, wavBytes(samples)); return file; };

export const captureInit = () => {
  const cap = { ctx: null, elements: [], blocks: [] };
  window.__cap = cap;
  const ensureCtx = () => cap.ctx || (cap.ctx = new AudioContext({ sampleRate: 48000 }));
  const hook = (el) => {
    if (el.__capId !== undefined) return;
    el.__capId = cap.elements.length;
    const live = !!el.srcObject;
    cap.elements.push({ live, el });
    if (!live) watchElement(el);
    const ctx = ensureCtx();
    let source;
    try { source = live ? ctx.createMediaStreamSource(el.srcObject) : ctx.createMediaElementSource(el); } catch { return; }
    const proc = ctx.createScriptProcessor(2048, 1, 1);
    const id = el.__capId;
    proc.onaudioprocess = (e) => {
      if (!live && (el.muted || el.paused)) return;
      const input = e.inputBuffer.getChannelData(0);
      const down = new Float32Array(Math.floor(input.length / 3));
      for (let i = 0; i < down.length; i++) down[i] = (input[3 * i] + input[3 * i + 1] + input[3 * i + 2]) / 3;
      cap.blocks.push({ id, at: performance.now(), muted: el.muted, paused: el.paused, rate: el.playbackRate, data: down });
    };
    source.connect(proc);
    proc.connect(ctx.destination);
    if (!live) source.connect(ctx.destination);
  };
  window.__planned = [];
  window.__elLog = [];
  const nativeCreateUrl = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (obj) => {
    const url = nativeCreateUrl(obj);
    if (obj instanceof Blob && obj.type === 'audio/wav') {
      const rec = { url, at: performance.now(), bytes: null };
      window.__planned.push(rec);
      obj.arrayBuffer().then((b) => { rec.bytes = new Uint8Array(b); });
    }
    return url;
  };
  const watchElement = (el) => {
    for (const type of ['play', 'playing', 'pause', 'ended', 'waiting', 'stalled', 'seeked', 'error']) el.addEventListener(type, () => window.__elLog.push({ id: el.__capId, type, at: performance.now(), ct: el.currentTime, dur: el.duration, src: el.src }));
  };
  window.__tapLog = [];
  let tapNodes = 0;
  const NativeNode = window.AudioWorkletNode;
  window.AudioWorkletNode = class extends NativeNode {
    constructor(ctx, name, options) {
      super(ctx, name, options);
      const port = this.port;
      const nodeId = tapNodes++;
      const descriptor = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage');
      Object.defineProperty(port, 'onmessage', { configurable: true, get: () => descriptor.get.call(port), set: (fn) => descriptor.set.call(port, fn && ((e) => { let sum = 0; const d = e.data; for (let i = 0; i < d.length; i++) sum += d[i] * d[i]; const t0 = performance.now(); const result = fn(e); window.__tapLog.push([nodeId, t0, d.length, sum, performance.now() - t0]); return result; })) });
    }
  };
  const workerDescriptor = Object.getOwnPropertyDescriptor(Worker.prototype, 'onmessage');
  Object.defineProperty(Worker.prototype, 'onmessage', { configurable: true, get() { return workerDescriptor.get.call(this); }, set(fn) { workerDescriptor.set.call(this, fn && ((e) => { const t0 = performance.now(); const result = fn(e); window.__tapLog.push(['worker', t0, 0, 0, performance.now() - t0]); return result; })); } });
  const longTasks = [];
  try { new PerformanceObserver((list) => { for (const t of list.getEntries()) longTasks.push(Math.round(t.duration)); }).observe({ entryTypes: ['longtask'] }); } catch {}
  const lags = [];
  let lagAt = performance.now();
  setInterval(() => { const now = performance.now(); lags.push(now - lagAt - 10); lagAt = now; }, 10);
  const PROBE_SOURCE = 'class RenderProbe extends AudioWorkletProcessor { constructor() { super(); this.reset(); this.port.onmessage = () => this.reset(); } reset() { this.last = Date.now(); this.expected = currentFrame; this.calls = 0; this.jumps = 0; this.gaps = []; } process() { const now = Date.now(); const gap = now - this.last; this.last = now; if (this.calls && currentFrame !== this.expected) this.jumps++; this.expected = currentFrame + 128; this.calls++; if (this.calls > 1 && gap >= 12) this.gaps.push(gap); if (this.calls % 375 === 0) this.port.postMessage({ calls: this.calls, jumps: this.jumps, gaps: this.gaps }); return true; } } registerProcessor(\'render-probe\', RenderProbe);';
  let probeNode = null;
  window.__renderProbe = async (ctx) => {
    const url = URL.createObjectURL(new Blob([PROBE_SOURCE], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    probeNode = new NativeNode(ctx, 'render-probe', { numberOfInputs: 0, numberOfOutputs: 1 });
    const mute = ctx.createGain();
    mute.gain.value = 0;
    probeNode.connect(mute);
    mute.connect(ctx.destination);
    probeNode.port.onmessage = (e) => { window.__probeState = e.data; };
  };
  const statsOf = () => (window.__ctx && window.__ctx.playoutStats ? JSON.parse(JSON.stringify(window.__ctx.playoutStats)) : null);
  window.__perfReset = () => { window.__perfMarked = true; window.__tapLog.length = 0; lags.length = 0; longTasks.length = 0; window.__probeState = null; window.__statsStart = statsOf(); if (probeNode) probeNode.port.postMessage('reset'); };
  window.__perf = () => {
    const log = window.__tapLog;
    const durations = log.map((r) => r[4]).sort((a, b) => a - b);
    const sorted = [...lags].sort((a, b) => a - b);
    const q = (arr, p) => (arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] : 0);
    const nodes = new Set(log.map((r) => r[0])).size;
    const spanMs = log.length ? log[log.length - 1][1] - log[0][1] : 0;
    const stats = { start: window.__statsStart, end: statsOf() };
    const probe = window.__probeState;
    return { messages: log.length, nodes, handlerMsTotal: durations.reduce((a, b) => a + b, 0), handlerP50: q(durations, 0.5), handlerP99: q(durations, 0.99), handlerMax: durations[durations.length - 1] || 0, spanMs, longTasks, lagP50: q(sorted, 0.5), lagP99: q(sorted, 0.99), lagMax: sorted[sorted.length - 1] || 0, lagOver50: lags.filter((v) => v > 50).length, playoutStats: stats, probe };
  };
  const lockedRate = window.__lockedRate;
  if (lockedRate) {
    const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'playbackRate');
    Object.defineProperty(HTMLMediaElement.prototype, 'playbackRate', { configurable: true, get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v > 1 ? lockedRate : v); } });
  }
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { try { hook(this); } catch {} return play.apply(this, arguments); };
  window.__capHook = hook;
  const encode = (f) => { let s = ''; const u = new Uint8Array(f.buffer, f.byteOffset, f.byteLength); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  window.__plannedDump = () => JSON.stringify({ planLog: globalThis.__planLog || [], planned: window.__planned.map((p) => ({ url: p.url, at: p.at, bytes: p.bytes ? encode(p.bytes) : null })), elLog: window.__elLog });
  window.__capMeta = () => JSON.stringify({ elements: cap.elements.map((e) => ({ live: e.live, peer: e.el.__peerKey || null })), total: cap.blocks.length });
  window.__capSlice = (from, count) => JSON.stringify(cap.blocks.slice(from, from + count).map((b) => ({ id: b.id, at: b.at, muted: b.muted, paused: b.paused, rate: b.rate, data: encode(b.data) })));
};

export const rawAudioInit = () => {
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = (constraints) => {
    if (constraints && constraints.audio) constraints = { ...constraints, audio: { ...(typeof constraints.audio === 'object' ? constraints.audio : {}), echoCancellation: false, noiseSuppression: false, autoGainControl: false } };
    return gum(constraints);
  };
};

import { remapWebSockets as wsInit } from './rig.mjs';
export { wsInit };

export const pollerInit = (every) => {
  const timeline = [];
  window.__timeline = timeline;
  setInterval(() => {
    const own = document.querySelector('.ds-g3-vtstate');
    const lanes = [...document.querySelectorAll('.ds-g3-vtlane')].map((l) => ({ name: l.querySelector('.ds-g3-vtname')?.textContent, lag: l.querySelector('.ds-g3-vtlag')?.textContent || '', drop: l.querySelector('.ds-g3-vtdrop')?.textContent || '' }));
    let gate = null;
    try { gate = window.nostrVoice.session().livePlaybackOpen; for (const [key, p] of [...window.nostrVoice.session().peers, ...window.nostrVoice.session().relayed]) if (p.audioEl) { p.audioEl.__peerKey = key; if (window.__capHook) window.__capHook(p.audioEl); } } catch {}
    timeline.push({ at: performance.now(), status: own ? own.textContent : '', ownTalk: !!own && own.classList.contains('own'), gate, lanes });
  }, every);
};

export const uplinkInit = (kbps) => {
  const original = RTCPeerConnection.prototype.getStats;
  RTCPeerConnection.prototype.getStats = async function () {
    const report = await original.apply(this, arguments);
    const copy = new Map();
    report.forEach((value, key) => copy.set(key, value && value.type === 'candidate-pair' ? { ...value, availableOutgoingBitrate: kbps * 1000 } : value));
    return copy;
  };
};

export const eventLogInit = () => {
  const events = [];
  window.__voiceEvents = events;
  const nativeDispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function (e) {
    if (e && (e.type === 'clip-spliced' || e.type === 'stretch-interrupted' || e.type === 'clip-started')) events.push({ at: Math.round(performance.timeOrigin + performance.now()), perf: performance.now(), type: e.type, detail: JSON.stringify(e.detail) });
    return nativeDispatch.call(this, e);
  };
  const names = ['mic', 'transmit', 'segment-start', 'segment-finalized', 'segment-dropped', 'segment-received', 'speaker', 'live-playback', 'hub-changed', 'remote-stream'];
  const timer = setInterval(() => {
    let session = null;
    try { session = window.nostrVoice.session(); } catch {}
    if (!session || session.__logged) return;
    session.__logged = true;
    clearInterval(timer);
    const profile = async (segment, type) => {
      try {
        const ctx = new OfflineAudioContext(1, 48000, 48000);
        const buf = await ctx.decodeAudioData(segment.bytes.buffer.slice(segment.bytes.byteOffset, segment.bytes.byteOffset + segment.bytes.byteLength));
        const data = buf.getChannelData(0);
        const step = Math.round(buf.sampleRate * 0.1);
        const levels = [];
        for (let i = 0; i < data.length; i += step) { let sum = 0; const end = Math.min(data.length, i + step); for (let k = i; k < end; k++) sum += data[k] * data[k]; levels.push(Math.round(10 * Math.log10(sum / (end - i) + 1e-12))); }
        events.push({ at: Math.round(performance.timeOrigin + performance.now()), type: 'clip-levels-' + type, detail: JSON.stringify({ seq: segment.seq, durationMs: Math.round(buf.duration * 1000), levelsDb100ms: levels }) });
      } catch (err) { events.push({ at: Math.round(performance.timeOrigin + performance.now()), type: 'clip-levels-error', detail: err.message }); }
    };
    for (const name of names) session.addEventListener(name, (e) => {
      const d = e.detail || {};
      const seg = d.segment;
      if (seg && seg.bytes && (name === 'segment-received' || name === 'segment-finalized' || name === 'segment-dropped')) profile(seg, name);
      events.push({ at: Math.round(performance.timeOrigin + performance.now()), type: name, detail: JSON.stringify({ muted: d.muted, mode: d.mode, key: d.key, speaking: d.speaking, open: d.open, hub: d.hub && d.hub.slice(0, 8), peer: d.peerPubkey && d.peerPubkey.slice(0, 8), from: d.from && d.from.slice(0, 8), kind: d.kind, ts: seg && seg.ts, dur: seg && seg.dur, seq: seg && seg.seq, verdict: d.verdict && { keep: d.verdict.keep, reason: d.verdict.reason, voicedMs: Math.round(d.verdict.voicedMs), spanMs: Math.round(d.verdict.spanMs), frames: d.verdict.frames } }) });
    });
  }, 50);
};

export let relay = null;
export let dev = null;
export const failures = [];
export const report = (ok, label) => { console.log((ok ? 'ok    ' : 'FAIL  ') + label); if (!ok) failures.push(label); };

export const startRig = async () => {
  relay = new EphemeralRelay({ WebSocketServer, port: RELAY_PORT });
  dev = startDevServer(PORT, { detached: true });
  await waitFor(() => fetch('http://127.0.0.1:' + PORT + '/nostr-chat/').then((r) => r.ok).catch(() => false), { timeout: 20000, what: 'dev server answering' });
};

export const stopRig = () => { try { process.kill(-dev.pid); } catch {} try { relay?.close?.(); } catch {} };

export const boot = async (browser, { capture = false, poll = 0, key = null, role = '', uplink = null } = {}) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['microphone'] });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('      pageerror', e.message, (e.stack || '').split('\n').slice(1, 4).join(' | ')));
  if (process.env.DEBUG_PAGE) {
    page.on('crash', () => console.log('      PAGE_CRASH ' + role));
    page.on('framenavigated', (f) => { if (f === page.mainFrame()) console.log('      NAVIGATED ' + role + ' ' + f.url().slice(0, 80)); });
    page.on('console', (m) => { if (m.type() === 'error') console.log('      CONSOLE_ERROR ' + role + ' ' + m.text().slice(0, 200)); });
  }
  await page.addInitScript(wsInit, RELAY_PORT);
  await page.addInitScript(rawAudioInit);
  await page.addInitScript(eventLogInit);
  if (uplink) await page.addInitScript(uplinkInit, uplink);
  if (key) await page.addInitScript((k) => { try { if (!localStorage.getItem('zn_sk')) localStorage.setItem('zn_sk', k); } catch {} }, key);
  if (process.env.LOCK_RATE) await page.addInitScript((r) => { window.__lockedRate = r; }, Number(process.env.LOCK_RATE));
  if (capture) await page.addInitScript(captureInit);
  if (poll) await page.addInitScript(pollerInit, poll);
  await page.goto('http://127.0.0.1:' + PORT + '/nostr-chat/?local=1&cb=' + Date.now());
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await page.waitForFunction(() => window.appReady === true, null, { timeout: 40000 });
      await page.getByText('Continue without a backup').click({ timeout: 1500 }).catch(() => {});
      await page.evaluate(() => { window.stateSignals.setupOpen.value = false; });
      return page;
    } catch { await pause(APP_BOOT_RETRY_BACKOFF_MS); }
  }
  throw new Error('the app did not settle');
};

export const openThread = async (page, name) => {
  await waitInPage(page, (n) => [...document.querySelectorAll('.ca-rail-channels a')].some((x) => x.textContent.includes(n)), name, { timeout: 20000, what: 'rail lists ' + name });
  await page.evaluate((n) => { const a = [...document.querySelectorAll('.ca-rail-channels a')].find((x) => x.textContent.includes(n)); a && a.click(); }, name);
  await page.waitForSelector('.ds-g3-vt', { timeout: 10000 });
};

export const setupRoom = async (pages) => {
  const [first, ...rest] = pages;
  const sid = await evalPoll(first, async () => { await window.__zellous.servers.create('catchup-' + Date.now().toString(36)); return window.state.currentServerId; }).catch(async () => { await first.waitForFunction(() => window.appReady === true); await waitInPage(first, () => !!window.state.currentServerId, null, { what: 'first peer currentServerId' }); return first.evaluate(() => window.state.currentServerId); });
  await waitInPage(first, () => (window.state.channels || []).length > 0, null, { what: 'first peer channel list' });
  for (const p of rest) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await evalPoll(p, async (s) => { await window.__zellous.servers.join(s, { name: 'catchup' }); }, sid); break; } catch (e) {
        if (attempt === 2 || !/garbage collected|context was destroyed/i.test(e.message)) throw e;
        await p.waitForFunction(() => window.appReady === true, null, { timeout: 40000 });
        await pause(JOIN_RETRY_BACKOFF_MS);
      }
    }
    await waitInPage(p, (id) => (window.state.servers || []).some((x) => x && x.id === id), sid, { timeout: 20000, what: 'joined server listed' });
  }
  await evalPoll(first, () => window.channelManager.showCreateModal(null, null));
  await first.waitForSelector('#ccType', { timeout: 8000 });
  await first.selectOption('#ccType', 'voice-thread');
  await first.fill('#ccName', 'thread-one');
  await first.locator('#ccSubmit').click();
  await waitInPage(first, () => (window.state.channels || []).some((c) => c.name === 'thread-one'), null, { timeout: 20000, what: 'thread-one channel created' });
  for (const p of pages) await openThread(p, 'thread-one');
};

export const joinAll = (pages) => Promise.all(pages.map((p) => p.locator('.ds-g3-vtbar .ds-g3-evb', { hasText: 'Join thread' }).click()));

export const fetchCapture = async (page) => {
  const total = JSON.parse(await page.evaluate(() => window.__capMeta())).total;
  const blocks = [];
  for (let from = 0; from < total; from += 300) blocks.push(...JSON.parse(await page.evaluate(([f, n]) => window.__capSlice(f, n), [from, 300])));
  const elements = JSON.parse(await page.evaluate(() => window.__capMeta())).elements;
  return JSON.stringify({ elements, blocks });
};

export const decodeCapture = (dump) => {
  const parsed = JSON.parse(dump);
  const streams = new Map();
  for (const b of parsed.blocks) {
    const raw = Buffer.from(b.data, 'base64');
    const data = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
    const copy = Float32Array.from(data);
    if (!streams.has(b.id)) streams.set(b.id, []);
    streams.get(b.id).push({ at: b.at, audible: !b.muted && !b.paused, rate: b.rate, data: copy });
  }
  return { elements: parsed.elements, streams };
};

export const decodePlanned = (dump) => {
  const parsed = JSON.parse(dump);
  const stretches = parsed.planned.filter((p) => p.bytes).map((p) => {
    const raw = Buffer.from(p.bytes, 'base64');
    const rate = raw.readUInt32LE(24);
    const pcm = new Float32Array((raw.length - 44) / 2);
    for (let i = 0; i < pcm.length; i++) pcm[i] = raw.readInt16LE(44 + i * 2) / 32768;
    return { url: p.url, at: p.at, rate, samples: toRate16k(pcm, rate) };
  });
  return { stretches, elLog: parsed.elLog };
};

export const trimSilence = (samples) => {
  const block = 320;
  const level = (i) => { let e = 0; for (let k = i; k < Math.min(samples.length, i + block); k++) e += samples[k] * samples[k]; return Math.sqrt(e / block); };
  let peak = 0;
  for (let i = 0; i < samples.length; i += block) peak = Math.max(peak, level(i));
  const floor = Math.max(peak * 0.05, 0.004);
  let from = 0;
  while (from < samples.length && level(from) < floor) from += block;
  let to = samples.length;
  while (to > from && level(Math.max(0, to - block)) < floor) to -= block;
  return samples.subarray(Math.max(0, from - 1600), Math.min(samples.length, to + 1600));
};

export const receivedStream = ({ elements, streams }) => {
  const parts = [];
  for (const [id, blocks] of streams) if (elements[id].live) for (const b of blocks) parts.push(b);
  parts.sort((x, y) => x.at - y.at);
  return trimSilence(join(...parts.map((b) => b.data)));
};

export const audibleSegments = ({ elements, streams }, minSeconds = 0.8) => {
  const segments = [];
  for (const [id, blocks] of streams) {
    let current = null;
    let previous = null;
    for (const b of blocks) {
      if (b.audible) {
        if (current && previous && b.at - previous > 200) current = null;
        previous = b.at;
        if (!current) { current = { id, live: elements[id].live, peer: elements[id].peer, start: b.at, parts: [], rate: b.rate }; segments.push(current); }
        current.parts.push(b.data);
        current.end = b.at;
      } else current = null;
    }
  }
  return segments.map((s) => ({ ...s, samples: trimSilence(join(...s.parts)) })).filter((s) => s.samples.length >= 16000 * minSeconds).sort((a, b) => a.start - b.start);
};

export const lagSeconds = (text) => { const m = /(?:(\d+):)?([\d.]+)\s*s?\s*behind/.exec(text || ''); return m ? (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]) : null; };

export const analyseTimeline = (timeline) => {
  const edges = { ownStart: null, ownEnd: null };
  timeline.forEach((t, i) => {
    if (t.ownTalk && edges.ownStart === null) edges.ownStart = i;
    if (t.ownTalk) edges.ownEnd = i + 1;
  });
  const lagBefore = (() => { for (let i = (edges.ownEnd ?? timeline.length) - 1; i >= 0; i--) { const v = lagSeconds(timeline[i].lanes.map((l) => l.lag).join(' ')); if (v !== null) return v; } return null; })();
  const lagAfter = (() => { for (let i = edges.ownEnd ?? 0; i < Math.min(timeline.length, (edges.ownEnd ?? 0) + 6); i++) { const v = lagSeconds(timeline[i].lanes.map((l) => l.lag).join(' ')); if (v !== null) return v; } return null; })();
  let liveAt = null;
  for (let i = edges.ownEnd ?? 0; i < timeline.length; i++) if (timeline[i].gate === true && timeline[i].lanes.every((l) => !/behind|catching/.test(l.lag))) { liveAt = i; break; }
  const catchStart = (() => { for (let i = edges.ownEnd ?? 0; i < timeline.length; i++) if (timeline[i].gate === false || /catching/.test(timeline[i].lanes.map((l) => l.lag).join(' '))) return i; return null; })();
  const ms = (a, b) => (a === null || b === null ? null : Math.round(timeline[b].at - timeline[a].at));
  return { edges, ownTalkMs: ms(edges.ownStart, edges.ownEnd), lagBeforeS: lagBefore, lagAfterS: lagAfter, timeToLiveMs: ms(edges.ownEnd, liveAt), catchUpMs: ms(catchStart, liveAt), liveAt };
};

export const screenshots = async (page, name, seen) => {
  const states = [['own-talk', /You are talking/], ['catching-up', /catching up/]];
  for (const [label, pattern] of states) {
    if (seen.has(label)) continue;
    const text = await page.evaluate(() => document.querySelector('.ds-g3-vt')?.textContent || '').catch(() => '');
    if (!pattern.test(text)) continue;
    seen.add(label);
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await page.setViewportSize({ width: w, height: h });
      await waitInPage(page, (width) => window.innerWidth === width, w, { what: 'viewport applied' });
      const file = path.join(WORK, name + '-' + label + '-' + w + 'x' + h + '.png');
      await page.screenshot({ path: file });
      const lane = await page.evaluate(() => [...document.querySelectorAll('.ds-g3-vtlane')].map((l) => l.textContent.replace(/\s+/g, ' ').trim()).join(' | ')).catch(() => '');
      console.log('      screenshot ' + file + ' lanes: ' + lane.slice(0, 160));
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
};

export const runPair = async ({ name, mics, pollMs = 50, extraWaitS = 0, shots = false, keys = {}, uplinks = {} }) => {
  console.log('--- scenario ' + name);
  if (process.env.REANALYSE) {
    const dir = process.env.REANALYSE;
    return { timeline: JSON.parse(fs.readFileSync(path.join(dir, name + '-timeline.json'), 'utf8')), capture: decodeCapture(fs.readFileSync(path.join(dir, name + '-capture.json'), 'utf8')), identities: fs.existsSync(path.join(dir, name + '-identities.json')) ? JSON.parse(fs.readFileSync(path.join(dir, name + '-identities.json'), 'utf8')) : {} };
  }
  const files = Object.fromEntries(Object.entries(mics).map(([k, v]) => [k, writeMic(name + '-' + k, v)]));
  const browsers = {};
  for (const k of Object.keys(mics)) browsers[k] = await chromium.launch(launchOptions(files[k]));
  try {
    const pages = {};
    for (const k of Object.keys(mics)) pages[k] = await boot(browsers[k], { ...(k === 'R' ? { capture: true, poll: pollMs } : {}), key: keys[k] || null, role: k, uplink: uplinks[k] || null });
    const identities = {};
    for (const k of Object.keys(mics)) identities[k] = await pages[k].evaluate(() => ({ pubkey: window.state.nostrPubkey, short: window.auth.npubShort() }));
    fs.writeFileSync(path.join(WORK, name + '-identities.json'), JSON.stringify(identities));
    const order = ['R', ...Object.keys(mics).filter((k) => k !== 'R')];
    await setupRoom(order.map((k) => pages[k]));
    await joinAll(order.map((k) => pages[k]));
    await pause(POST_JOIN_SETTLE_MS);
    const total = Math.max(...Object.values(mics).map((m) => m.length / RATE)) + 4;
    const seen = new Set();
    const until = Date.now() + (total + 10 + extraWaitS) * 1000;
    while (Date.now() < until) { if (shots) await screenshots(pages.R, name, seen); await pause(shots ? SCREENSHOT_SCAN_INTERVAL_MS : SCENARIO_SCAN_INTERVAL_MS); }
    const timeline = await pages.R.evaluate(() => window.__timeline);
    fs.writeFileSync(path.join(WORK, name + '-timeline.json'), JSON.stringify(timeline));
    for (const k of Object.keys(mics)) fs.writeFileSync(path.join(WORK, name + '-events-' + k + '.json'), JSON.stringify(await pages[k].evaluate(() => window.__voiceEvents || [])));
    const tapLog = await pages.R.evaluate(() => window.__tapLog || []);
    fs.writeFileSync(path.join(WORK, name + '-taplog.json'), JSON.stringify(tapLog));
    const dump = await fetchCapture(pages.R);
    fs.writeFileSync(path.join(WORK, name + '-capture.json'), dump);
    const plannedDump = await pages.R.evaluate(() => window.__plannedDump());
    fs.writeFileSync(path.join(WORK, name + '-planned.json'), plannedDump);
    return { timeline, capture: decodeCapture(dump), identities, planned: decodePlanned(plannedDump) };
  } finally {
    for (const b of Object.values(browsers)) await b.close().catch(() => {});
  }
};

export const frameMs = (n) => Math.round(n / 16);

export const boundaries = (segments, r) => {
  const out = [];
  let frames = 0;
  const per = Math.round(HOP_MS * 16);
  for (let k = 0; k < segments.length - 1; k++) {
    frames += Math.floor(segments[k].samples.length / per);
    const before = r.path.filter(([i]) => i <= frames - 1).at(-1);
    const after = r.path.find(([i]) => i >= frames);
    if (before && after) out.push({ from: segments[k].live ? 'live' : 'clip', to: segments[k + 1].live ? 'live' : 'clip', sourceBeforeMs: Math.round(before[1] * HOP_MS), sourceAfterMs: Math.round(after[1] * HOP_MS) });
  }
  return out;
};

export const printHeard = (segments, r, t0) => {
  for (const seg of segments) console.log('      segment ' + (seg.live ? 'live ' : 'clip ') + 'start=' + Math.round(seg.start - t0) + 'ms dur=' + frameMs(seg.samples.length) + 'ms');
  console.log('      aligned to source ' + Math.round(r.startMs) + '..' + Math.round(r.endMs) + ' ms, mean voiced cost ' + r.meanVoicedCost.toFixed(2) + ', gap windows ' + JSON.stringify(r.gapWindows));
  if (process.env.DEBUG_ENERGY) for (const w of r.gapWindows) { const cells = r.path.filter(([, j]) => Math.floor((j * HOP_MS) / 1000) === w); if (!cells.length) continue; const i0 = cells[0][0] - 12; const i1 = cells.at(-1)[0] + 12; console.log('      heard dB ' + i0 + '..' + i1 + ': ' + Array.from(r.heardEnergy.slice(i0, i1)).map((v) => Math.round(v)).join(' ')); const j0 = cells[0][1] - 12; const j1 = cells.at(-1)[1] + 12; console.log('      source dB ' + j0 + '..' + j1 + ': ' + Array.from(r.sourceEnergy.slice(j0, j1)).map((v) => Math.round(v)).join(' ')); }
  for (const w of r.gapWindows) console.log('      gap window ' + w + ' path ' + r.path.filter(([, j]) => Math.floor((j * HOP_MS) / 1000) === w).map(([i, j]) => i + ':' + j).join(' '));
  console.log('      windows ' + r.windows.map((w) => w.second + ':' + w.voiced + '/' + (w.cost === null ? '-' : w.cost.toFixed(1))).join(' '));
};

export const timelineReport = (label, tl) => {
  console.log('      timeline ' + JSON.stringify({ ownTalkMs: tl.ownTalkMs, lagAtEndOfOwnTalkS: tl.lagBeforeS, lagJustAfterS: tl.lagAfterS, catchUpMs: tl.catchUpMs, timeToLiveMs: tl.timeToLiveMs }));
  report(tl.edges.ownStart !== null && tl.ownTalkMs > 3000, label + ': the receiver talked ' + tl.ownTalkMs + ' ms');
  report(tl.lagBeforeS !== null && tl.lagBeforeS > 2, label + ': lag shown at the end of own talk ' + tl.lagBeforeS + ' s');
  report(tl.timeToLiveMs !== null, label + ': live again ' + tl.timeToLiveMs + ' ms after own talk ended (catch-up ' + tl.catchUpMs + ' ms)');
};

export const chunkedContinuity = (heard, source, chunkSeconds = 30) => {
  const sourceFeatures = features(source);
  const chunk = chunkSeconds * 16000;
  const results = [];
  let lastEndFrame = null;
  for (let off = 0; off + 16000 * 5 <= heard.length; off += chunk) {
    const piece = heard.subarray(off, Math.min(heard.length, off + chunk));
    const lo = lastEndFrame === null ? 0 : Math.max(0, Math.floor(lastEndFrame * HOP - 16000 * 2));
    const region = source.subarray(lo, lastEndFrame === null ? source.length : Math.min(source.length, lo + (chunkSeconds * 3 + 10) * 16000));
    const r = align(piece, region);
    const startFrame = Math.round(lo / HOP + r.startMs / HOP_MS);
    const endFrame = Math.round(lo / HOP + r.endMs / HOP_MS);
    let skippedVoiced = 0;
    if (lastEndFrame !== null) for (let j = lastEndFrame + 1; j < startFrame; j++) if (!sourceFeatures.silent[j]) skippedVoiced++;
    results.push({ startMs: Math.round(startFrame * HOP_MS), endMs: Math.round(endFrame * HOP_MS), cost: r.meanVoicedCost, gapWindows: r.gapWindows.length, skippedVoiced });
    lastEndFrame = endFrame;
  }
  return results;
};

export const base64Parts = (samples, partBytes = 3 * 1024 * 1024) => {
  const bytes = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  const parts = [];
  for (let off = 0; off < bytes.length; off += partBytes) parts.push(bytes.subarray(off, Math.min(bytes.length, off + partBytes)).toString('base64'));
  return parts;
};

export const runInPage = async ({ sources, rate, own, endSpeakMs, minRunMs, maxRunMs, pollMs = 50 }) => {
  const browser = await chromium.launch(launchOptions(null));
  try {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(0);
    page.on('pageerror', (e) => console.log('      pageerror', e.message));
    if (process.env.LOCK_RATE) await page.addInitScript((r) => { window.__lockedRate = r; }, Number(process.env.LOCK_RATE));
    await page.addInitScript(captureInit);
    await page.goto('http://127.0.0.1:' + PORT + '/');
    for (const [key, samples] of Object.entries(sources)) {
      const parts = base64Parts(samples);
      for (let i = 0; i < parts.length; i++) await page.evaluate(([k, part]) => { (window.__parts ||= {})[k] = (window.__parts[k] || []).concat(part); }, [key, parts[i]]);
    }
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const metricsNow = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
    const running = evalPoll(page, async ({ rate, own, endSpeakMs, minRunMs, maxRunMs, pollMs, pacing }) => {
      window.__run = { done: false, error: null };
      const mod = await import('/deps/wireweave/src/modules/voice-thread.js');
      const vad = await import('/deps/wireweave/src/vad/index.js');
      const decode = (parts) => { const chunks = parts.map((x) => { const bin = atob(x); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }); const total = chunks.reduce((n, c) => n + c.length, 0); const all = new Uint8Array(total); let at = 0; for (const c of chunks) { all.set(c, at); at += c.length; } return new Float32Array(all.buffer); };
      const ctx = new AudioContext({ sampleRate: 48000 });
      window.__ctx = ctx;
      await window.__renderProbe(ctx);
      const voice = new EventTarget();
      const streams = {};
      const buffers = {};
      const monitors = {};
      for (const [key, parts] of Object.entries(window.__parts)) {
        const data = decode(parts);
        const buffer = ctx.createBuffer(1, data.length, rate);
        buffer.copyToChannel(data, 0);
        const dest = ctx.createMediaStreamDestination();
        streams[key] = dest.stream;
        buffers[key] = { buffer, dest };
        const el = new Audio();
        el.srcObject = dest.stream;
        el.__peerKey = key;
        monitors[key] = el;
      }
      window.__parts = null;
      voice.peers = new Map(Object.keys(streams).map((k) => [k, {}]));
      voice.participants = new Map();
      voice.getRemoteStream = (k) => streams[k];
      voice.audioContext = () => ctx;
      voice.requestTransmit = () => true;
      voice.releaseTransmit = () => {};
      voice.setLivePlayback = (open) => { for (const el of Object.values(monitors)) el.muted = !open; };
      const base = mod.createBlobPlayer();
      const player = { play(clip) { const h = base.play(clip); h.audio.__peerKey = clip.speaker; return h; } };
      const warnings = [];
      const bound = mod.createVoiceThread({ voice, player, vadLoader: vad.createRnnoiseLoader(() => import('/vendor/rnnoise/dist/generated/rnnoise-sync.js'), new URL('/vendor/rnnoise/dist/generated/rnnoise-sync.js', location.href).href), onWarning: (m) => warnings.push(m) });
      for (const el of Object.values(monitors)) el.play().catch(() => {});
      await new Promise((r) => setTimeout(r, pacing.streamWarmupMs));
      window.__perfReset();
      const start = performance.now();
      const timeline = [];
      const marks = [];
      const lanesOf = (s) => s.lanes.map((l) => ({ speaker: l.speaker, state: l.stretch && l.stretch.state, lagMs: l.stretch && l.stretch.lagMs, droppedVoicedMs: l.stretch && l.stretch.droppedVoicedMs, droppedMs: l.stretch && l.stretch.droppedMs }));
      const speak = (key, on) => voice.dispatchEvent(new CustomEvent('speaker', { detail: { key, isLocal: false, speaking: on } }));
      const ownEvent = (on) => {
        marks.push({ at: performance.now() - start, type: on ? 'own-talk-start' : 'own-talk-end', lanes: lanesOf(bound.thread.snapshot()) });
        voice.dispatchEvent(new CustomEvent('speaker', { detail: { key: 'local', isLocal: true, speaking: on } }));
      };
      const poll = setInterval(() => {
        const s = bound.thread.snapshot();
        timeline.push({ at: performance.now() - start, gate: s.gateOpen, mode: s.mode, lanes: lanesOf(s) });
      }, pollMs);
      for (const key of Object.keys(streams)) {
        buffers[key].node = ctx.createBufferSource();
        buffers[key].node.buffer = buffers[key].buffer;
        buffers[key].node.connect(buffers[key].dest);
        buffers[key].node.start(ctx.currentTime + 0.2);
        setTimeout(() => speak(key, true), 200);
        setTimeout(() => speak(key, false), endSpeakMs + 200);
      }
      for (const [on, off] of own) { setTimeout(() => ownEvent(true), on); setTimeout(() => ownEvent(false), off); }
      const finalOff = own[own.length - 1][1];
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(finalOff + pacing.afterFinalOwnTalkMs);
      for (let waited = 0; performance.now() - start < maxRunMs; waited += 200) {
        const s = bound.thread.snapshot();
        if (s.gateOpen && s.lanes.every((l) => !l.stretch || l.stretch.state === 'live') && performance.now() - start > minRunMs) break;
        await sleep(pacing.runPollMs);
      }
      await sleep(pacing.tailRecordMs);
      clearInterval(poll);
      window.__run = { done: true, timeline, marks, warnings };
    }, { rate, own, endSpeakMs, minRunMs, maxRunMs, pollMs, pacing: PAGE_PACING }, maxRunMs + 60000);
    await page.waitForFunction(() => window.__perfMarked, null, { polling: 100, timeout: 0 });
    const metricsStart = await metricsNow();
    await page.waitForFunction(() => window.__run && window.__run.done, null, { polling: 1000, timeout: 0 });
    const result = await page.evaluate(() => JSON.stringify(window.__run));
    const dump = await fetchCapture(page);
    fs.writeFileSync(path.join(WORK, 'in-page-capture.json'), dump);
    fs.writeFileSync(path.join(WORK, 'in-page-planned.json'), await page.evaluate(() => window.__plannedDump()));
    const capture = decodeCapture(dump);
    fs.writeFileSync(path.join(WORK, 'in-page-run.json'), result);
    const metricsEnd = await metricsNow();
    await running;
    const perf = await page.evaluate(() => window.__perf());
    perf.mainBusyPct = (100 * (metricsEnd.TaskDuration - metricsStart.TaskDuration)) / (metricsEnd.Timestamp - metricsStart.Timestamp);
    perf.mainScriptPct = (100 * (metricsEnd.ScriptDuration - metricsStart.ScriptDuration)) / (metricsEnd.Timestamp - metricsStart.Timestamp);
    return { ...JSON.parse(result), capture, perf };
  } finally { await browser.close().catch(() => {}); }
};


export const withoutRepeats = (segments, source) => {
  const parts = [];
  let previousEnd = null;
  for (const seg of segments) {
    if (previousEnd === null) {
      const first = align(seg.samples, source);
      parts.push(seg.samples);
      previousEnd = Math.round(first.endMs / HOP_MS);
      continue;
    }
    const lo = Math.max(0, previousEnd - Math.round(REPEAT_WINDOW_MS / HOP_MS));
    const region = source.subarray(lo * HOP, Math.min(source.length, (lo + Math.round((seg.samples.length / HOP) * 2.2) + 100) * HOP));
    const r = align(seg.samples, region);
    const firstNew = r.path.find(([, j]) => lo + j >= previousEnd);
    const cut = firstNew ? firstNew[0] * HOP : 0;
    parts.push(seg.samples.subarray(cut));
    previousEnd = Math.max(previousEnd, lo + Math.round(r.endMs / HOP_MS));
  }
  return join(...parts);
};

export const netMissing = (runs, floor) => {
  const kept = runs.filter(([x, y]) => !floor.some(([fx, fy]) => x <= fy + 30 && y >= fx - 30));
  return { runs: kept, ms: kept.reduce((n, [x, y]) => n + (y - x) + 10, 0) };
};

export const baselineInterrupt = async () => {
  const a = speech(20, 0, 0);
  const run = await runPair({ name: 'baseline-interrupt', shots: false, extraWaitS: 2, mics: { A: join(silence(LEAD_S), a, silence(8)), R: silence(LEAD_S + 30) } });
  const short = run.identities.A.pubkey.slice(0, 8);
  const own = audibleSegments(run.capture, 0.25).filter((seg) => seg.live && seg.peer && seg.peer.startsWith(short));
  const r = unionCoverage(own.map((seg) => seg.samples), toRate16k(a, RATE));
  console.log('      NOISE_FLOOR interrupt source ' + JSON.stringify(r.missingRuns) + ' over ' + Math.round(r.startMs) + '..' + Math.round(r.endMs) + ' ms');
  return r.missingRuns;
};

export const summariseRun = (result, keys, label) => {
  for (const m of result.marks) console.log('      ' + m.type + ' at ' + Math.round(m.at) + ' ms lanes ' + m.lanes.map((l) => l.speaker + ' ' + l.state + ' ' + Math.round(l.lagMs || 0) + 'ms').join(', '));
  if (result.warnings.length) console.log('      warnings ' + JSON.stringify(result.warnings));
  const ends = result.marks.filter((m) => m.type === 'own-talk-end');
  const starts = result.marks.filter((m) => m.type === 'own-talk-start');
  const finalEnd = ends[ends.length - 1].at;
  const liveAt = result.timeline.find((t) => t.at > finalEnd && t.gate && t.lanes.every((l) => l.state === 'live'));
  const lagOf = (m, key) => Math.round((m.lanes.find((l) => l.speaker === key) || {}).lagMs || 0);
  const peaks = Object.fromEntries(keys.map((key) => [key, Math.round(Math.max(...result.timeline.map((t) => (t.lanes.find((l) => l.speaker === key) || {}).lagMs || 0)))]));
  const dropped = Object.fromEntries(keys.map((key) => [key, Math.round(Math.max(...result.timeline.map((t) => (t.lanes.find((l) => l.speaker === key) || {}).droppedVoicedMs || 0)))]));
  const droppedAll = Object.fromEntries(keys.map((key) => [key, Math.round(Math.max(...result.timeline.map((t) => (t.lanes.find((l) => l.speaker === key) || {}).droppedMs || 0)))]));
  console.log('      lag at end of first own talk: ' + keys.map((k) => k + ' ' + lagOf(ends[0], k) + ' ms').join(', ') + '; at the last interruption: ' + keys.map((k) => k + ' ' + lagOf(starts[starts.length - 1], k) + ' ms').join(', ') + '; peak lag ' + JSON.stringify(peaks) + '; dropped voiced ' + JSON.stringify(dropped) + ', dropped in all ' + JSON.stringify(droppedAll));
  const trace = []; let lastAt = -1e9;
  for (const t of result.timeline) if (t.at - lastAt >= 30000) { lastAt = t.at; trace.push(Math.round(t.at / 1000) + 's:' + t.lanes.map((l) => (l.state || '-') + ' ' + Math.round((l.lagMs || 0) / 1000)).join('/') + (t.gate ? ' gate' : '')); }
  console.log('      lane trace ' + trace.join(' | '));
  console.log('      time to live after the final own talk ended: ' + (liveAt ? Math.round(liveAt.at - finalEnd) : null) + ' ms');
  return { ends, starts, finalEnd, liveAt, lagOf, peaks, dropped };
};
export { fs, path, align, features, medianF0, toRate16k, unionCoverage, missingRunPresent, HOP, HOP_MS, evalPoll };
