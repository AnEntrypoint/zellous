import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import net from 'node:net';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
import { evalPoll } from './eval-poll.mjs';
const repoRoot = new URL('../..', import.meta.url).pathname;
const docsDir = process.env.DOCS_DIR || repoRoot + 'docs';
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const { WebSocketServer } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs').catch(() => import(new URL('../../../wireweave/node_modules/ws/wrapper.mjs', import.meta.url).pathname));
const { EphemeralRelay } = await import(wireweaveDir + '/src/ephemeral-relay.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

const devPort = await freePort();
const relayPort = await freePort();
const relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
const dev = spawn('node', ['scripts/dev-server.mjs', docsDir], { cwd: repoRoot, env: { ...process.env, ZELLOUS_LOCAL_DEPS: '1', PORT: String(devPort), WIREWEAVE_DIR: wireweaveDir }, stdio: 'ignore' });
let browser;
const finish = async (code) => { try { await browser?.close(); } catch {} try { dev.kill(); } catch {} try { relay.close?.(); } catch {} process.exit(code); };

const instrument = (port) => {
  const probe = { gestureListeners: 0, sessionListeners: {}, timerCalls: {}, liveIntervals: new Map(), resumeCalls: 0, errors: [] };
  window.__probe = probe;
  const gestureTypes = ['click', 'keydown', 'touchstart'];
  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opts) {
    if (this === document && gestureTypes.includes(type)) probe.gestureListeners++;
    if (typeof this.getParticipants === 'function') probe.sessionListeners[type] = (probe.sessionListeners[type] || 0) + 1;
    return add.call(this, type, fn, opts);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, opts) {
    if (this === document && gestureTypes.includes(type)) probe.gestureListeners--;
    return remove.call(this, type, fn, opts);
  };
  const st = window.setTimeout;
  window.setTimeout = function (fn, ms, ...rest) { probe.timerCalls[ms] = (probe.timerCalls[ms] || 0) + 1; return st.call(window, fn, ms, ...rest); };
  const si = window.setInterval;
  const ci = window.clearInterval;
  window.setInterval = function (fn, ms, ...rest) { const id = si.call(window, fn, ms, ...rest); probe.liveIntervals.set(id, ms); return id; };
  window.clearInterval = function (id) { probe.liveIntervals.delete(id); return ci.call(window, id); };
  const ctxResume = AudioContext.prototype.resume;
  AudioContext.prototype.resume = function () { probe.resumeCalls++; return ctxResume.call(this); };
  const W = window.WebSocket;
  window.WebSocket = function (u, p) { return new W('ws://127.0.0.1:' + port, p); };
  window.WebSocket.prototype = W.prototype;
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
};

const out = {};
try {
  for (let i = 0; i < 40; i++) { const up = await fetch('http://127.0.0.1:' + devPort + '/nostr-chat/').then((r) => r.ok).catch(() => false); if (up) break; await wait(250); }
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--autoplay-policy=user-gesture-required'], ...(process.env.CHROME_EXE ? { executablePath: process.env.CHROME_EXE } : {}) });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const pageErrors = [];
  const consoleWarnings = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'warning' || m.type() === 'error') consoleWarnings.push(m.text().slice(0, 140)); });
  await page.addInitScript(instrument, relayPort);
  await page.addInitScript(() => { try { if (!sessionStorage.getItem('probe-seeded')) { sessionStorage.setItem('probe-seeded', '1'); localStorage.setItem('rnnoise', '0'); localStorage.setItem('forceRelay', '1'); localStorage.setItem('masterVolume', '0.4'); } } catch {} });
  await page.goto('http://127.0.0.1:' + devPort + '/nostr-chat/?local=1');
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await page.getByText('Continue without a backup').click().catch(() => {});
  await page.evaluate(() => { window.stateSignals.setupOpen.value = false; });

  out.bootTimers = await page.evaluate(() => ({ delay50: window.__probe.timerCalls[50] || 0, delay80: window.__probe.timerCalls[80] || 0 }));
  await wait(4000);
  out.idleTimers = await page.evaluate(() => ({ delay50: window.__probe.timerCalls[50] || 0, delay80: window.__probe.timerCalls[80] || 0, liveIntervalDelays: [...window.__probe.liveIntervals.values()].sort((a, b) => a - b), interval60000: [...window.__probe.liveIntervals.values()].filter((d) => d === 60000).length }));

  out.storedSettings = await page.evaluate(() => ({ signals: { rnnoiseEnabled: window.stateSignals.rnnoiseEnabled.value, forceTurnEnabled: window.stateSignals.forceTurnEnabled.value, masterVolume: window.stateSignals.masterVolume.value }, keys: Object.fromEntries(['rnnoise', 'rnnoiseEnabled', 'forceRelay', 'forceTurnEnabled', 'masterVolume'].map((k) => [k, localStorage.getItem(k)])) }));

  out.session = await page.evaluate(() => { const s = window.nostrVoice.session(); return { listeners: { state: window.__probe.sessionListeners.state || 0, disconnected: window.__probe.sessionListeners.disconnected || 0 }, hasToggleCameraStub: typeof window.nostrVoice.toggleCamera }; });

  out.stackedAudioListeners = await evalPoll(page, async () => {
    HTMLMediaElement.prototype.play = () => Promise.reject(new Error('NotAllowedError'));
    const ac = new AudioContext();
    const session = window.nostrVoice.session();
    const before = window.__probe.gestureListeners;
    for (let i = 0; i < 20; i++) session.onAudioTrack({ peerPubkey: 'peer' + i, stream: ac.createMediaStreamDestination().stream, peer: {} });
    await new Promise((r) => setTimeout(r, 800));
    return { added: window.__probe.gestureListeners - before, audioEls: document.querySelectorAll('audio[data-voice-peer]').length };
  });

  out.bloop = await evalPoll(page, async () => {
    window.stateSignals.pref_vcsounds.value = true;
    const realState = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state');
    Object.defineProperty(BaseAudioContext.prototype, 'state', { get: () => 'suspended', configurable: true });
    let oscillators = 0;
    const createOscillator = BaseAudioContext.prototype.createOscillator;
    BaseAudioContext.prototype.createOscillator = function () { oscillators++; return createOscillator.call(this); };
    const session = window.nostrVoice.session();
    const mk = (n) => Array.from({ length: n }, (_, i) => ({ key: 'k' + i, identity: 'id' + i, isMuted: false, isLocal: i === 0 }));
    session.dispatchEvent(new CustomEvent('participants', { detail: { list: mk(1) } }));
    session.dispatchEvent(new CustomEvent('participants', { detail: { list: mk(2) } }));
    await new Promise((r) => setTimeout(r, 300));
    Object.defineProperty(BaseAudioContext.prototype, 'state', realState);
    BaseAudioContext.prototype.createOscillator = createOscillator;
    return { bloopsPlayed: oscillators, resumeCalls: window.__probe.resumeCalls };
  });

  out.members = await evalPoll(page, async () => {
    const now = Date.now();
    window.state.chatMessages = [{ userId: 'f'.repeat(64), timestamp: now - 5 * 60 * 1000 + 2000 }];
    window.__zellous.wireweave.chat.dispatchEvent(new CustomEvent('profile'));
    const read = () => (window.state.roomMembers || []).filter((m) => m.id === 'f'.repeat(64)).map((m) => m.online);
    const first = read();
    await new Promise((r) => setTimeout(r, 4500));
    return { onlineAtStart: first, onlineAfter4500ms: read() };
  });

  const patches = [{ volume: 0.5 }, { outputId: '' }, { vadThreshold: 0.3 }, { forceTurn: true }, { rnnoise: false }, { autoGain: false }, { inputId: 'x' }, { bitrate: 32 }, { mode: 'vad' }];
  out.patches = await evalPoll(page, async (patches) => {
    const { buildVoice } = await import('/js/adapter/voice.js');
    const v = (n, d) => { const s = window.stateSignals[n]; return s ? s.value : d; };
    const api = buildVoice({ v, S: window.stateSignals, call: (f) => f() });
    const names = ['setAudioConstraints', 'setForceRelay', 'setMicSensitivity', 'setAudioBitrate', 'applyOutputSettings'];
    const counts = {};
    for (const n of names) { const orig = window.nostrVoice[n]; window.nostrVoice[n] = (...a) => { counts[n]++; return orig.apply(window.nostrVoice, a); }; }
    const rows = {};
    for (const patch of patches) {
      for (const n of names) counts[n] = 0;
      api.actions.voiceSettingsChange(patch);
      rows[JSON.stringify(patch)] = { ...counts };
    }
    return rows;
  }, patches);
  out.persisted = await page.evaluate(() => Object.fromEntries(['rnnoise', 'rnnoiseEnabled', 'autoGain', 'autoGainEnabled', 'forceRelay', 'forceTurnEnabled', 'masterVolume', 'voiceBitrate', 'vadThreshold'].map((k) => [k, localStorage.getItem(k)])));
  out.pageErrors = pageErrors;
  out.consoleWarnings = consoleWarnings.slice(0, 8);
  console.log(JSON.stringify(out, null, 1));
  await finish(0);
} catch (e) { console.log('AUDIT_PROBE_FAIL ' + e.message); await finish(1); }
