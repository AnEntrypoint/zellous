import fs from 'node:fs';
import path from 'node:path';
import { startRig, stopRig, bootRoom, closeAll, evalPoll, wait, WORK, TONES, failures, report } from './voice-room-rig.mjs';
import { RATE, segSnr, synthSpeech, synthNoise, mix, wavBytes, align, alignDirect, bandSnr, bandSep, metrics, separate, xcorrPeak } from './audio-lab.mjs';
const bandSnrSep = (rec, sp, nz, f0, f1) => bandSep(rec, sp, nz, f0, f1);

const recorded = process.env.SPEECH_F32 ? (() => { const b = fs.readFileSync(process.env.SPEECH_F32); const f = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice(); let pk = 0; for (const v of f) pk = Math.max(pk, Math.abs(v)); const g = 0.9 / pk; return f.map((v) => v * g); })() : null;
const speech = recorded || synthSpeech(10);
const SECS = speech.length / RATE;
const noise = synthNoise(Math.ceil(SECS));
const noisy = mix(speech, noise, Number(process.env.NOISE_SNR_DB || 10));
const scenario = process.env.SCENARIO || 'codec';
const tonePath = (i) => path.join(WORK, 'tone-' + TONES[i] + '.wav');
for (const i of scenario === 'hub' ? [0, 1, 2] : [0]) fs.writeFileSync(tonePath(i), wavBytes(scenario === 'noise' ? noisy.mixed : speech));

const S = (p, fn, arg) => evalPoll(p.page, fn, arg, 60000);
const b64f = (buf) => new Float32Array(Buffer.from(buf, 'base64').buffer.slice(0));
const tap = (p, what, seconds, from) => S(p, async ([what, seconds, from]) => {
  const s = window.nostrVoice.session();
  const ctx = new AudioContext({ sampleRate: 48000 });
  let stream;
  if (what === 'bus') stream = s._clipBus.stream;
  else stream = (document.querySelector('audio[data-voice-peer="' + from + '"]') || document.querySelector('audio[data-voice-peer]')).srcObject;
  const src = ctx.createMediaStreamSource(stream); const proc = ctx.createScriptProcessor(4096, 1, 1);
  const chunks = []; proc.onaudioprocess = (e) => { chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
  const mute = ctx.createGain(); mute.gain.value = 0; src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
  await new Promise((r) => setTimeout(r, seconds * 1000));
  proc.onaudioprocess = null; src.disconnect(); await ctx.close();
  const total = chunks.reduce((n, c) => n + c.length, 0); const all = new Float32Array(total); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  const bytes = new Uint8Array(all.buffer); let bin = ''; for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
  return btoa(bin);
}, [what, seconds, from || '']);
const both = async (A, B, label) => {
  const [pre, post] = await Promise.all([tap(A, 'bus', 9), tap(B, 'remote', 9, A.pubkey)]);
  const a = b64f(pre).subarray(RATE), r = b64f(post).subarray(RATE);
  const out = { label };
  const d = alignDirect(a, r.subarray(0, RATE * 7));
  const m = metrics(d.ref, d.rec);
  out.e2e = { lsd: m.lsd, bands: m.bands, bw: m.bw, preBw: m.refBw };
  out.pathDelayMs = Math.round((d.delaySamples / RATE) * 1000 * 10) / 10;
  if (scenario === 'noise') { out.pre = gapActive(a); out.post = gapActive(r); out.source = gapActive(noisy.mixed, true); out.clean = gapActive(speech, true); }
  return out;
};
const FR = 960;
const envOf = (x, hop = 480) => { const n = Math.floor(x.length / hop); const e = new Float32Array(n); for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < hop; k++) s += x[i * hop + k] * x[i * hop + k]; e[i] = Math.log10(s / hop + 1e-9); } let m = 0; for (const v of e) m += v; m /= n; return e.map((v) => v - m); };
const envLag = (x) => {
  const ref = envOf(speech); const tiled = new Float32Array(ref.length * 3); for (let k = 0; k < 3; k++) tiled.set(ref, k * ref.length);
  const seg = envOf(x.subarray(0, RATE * 6)); const lag = xcorrPeak(tiled, seg);
  return ((lag % ref.length) * 480);
};
const gapActive = (x, isSource) => {
  const len = isSource ? x.length : RATE * 6;
  const fr = []; 
  for (let p = 0; p + FR <= len; p += FR) { let e = 0, hi = 0, prev = 0; for (let i = 0; i < FR; i++) { const v = x[p + i]; e += v * v; const d = v - prev; hi += d * d; prev = v; } fr.push({ e, hi }); }
  const sorted = fr.slice().sort((a, b) => a.e - b.e);
  const nGap = Math.floor(fr.length * 0.3), nAct = Math.floor(fr.length * 0.12);
  const gap = sorted.slice(0, nGap), act = sorted.slice(-nAct);
  const avg = (l, k) => l.reduce((s, f) => s + f[k], 0) / (l.length * FR);
  const db = (v) => Math.round(10 * Math.log10(v + 1e-12) * 10) / 10;
  return { activeDb: db(avg(act, 'e')), gapDb: db(avg(gap, 'e')), snrDb: Math.round((db(avg(act, 'e')) - db(avg(gap, 'e'))) * 10) / 10, gapHfDb: db(avg(gap, 'hi')) };
};
const rmsOf = (v) => { let s = 0; for (const x of v) s += x * x; return Math.sqrt(s / v.length); };
const show = (o) => console.log('RESULT ' + JSON.stringify(o));

await startRig();
const peerCount = scenario === 'hub' ? 3 : (scenario === 'webcodecs' ? 1 : 2);
const { peers } = await bootRoom(peerCount);
const [A] = peers;
const listener = scenario === 'hub' ? null : peers[1];
try {
  if (scenario !== 'webcodecs') { for (const p of peers) await S(p, () => window.nostrVoice.setMuted(true)); await S(A, () => window.nostrVoice.setMuted(false)); await wait(2500); }
  if (scenario === 'codec') {
    for (const [kbps, label] of [[48, 'direct 48 kbps'], [96, 'direct 96 kbps'], [128, 'direct 128 kbps'], [510, 'direct 510 kbps']]) {
      await S(A, (k) => window.nostrVoice.settings.set({ bitrateKbps: k }), kbps); await wait(4000);
      show(await both(A, listener, label));
    }
    await S(A, () => window.nostrVoice.settings.set({ bitrateKbps: 96, dtx: true })); await wait(4000);
    show(await both(A, listener, 'direct 96 kbps, DTX on'));
    await S(A, () => window.nostrVoice.settings.set({ dtx: false, fec: false })); await wait(4000);
    show(await both(A, listener, 'direct 96 kbps, FEC off'));
  } else if (scenario === 'webcodecs') {
    const cfgs = [];
    for (const app of ['voip', 'audio']) for (const k of [24, 48, 64, 96, 128, 192, 256, 510]) cfgs.push([1, app, k]);
    for (const k of [96, 128, 510]) cfgs.push([2, 'audio', k]);
    const voicedOnly = synthSpeech(SECS, 7, { fricatives: false });
    for (const [sigName, sig] of recorded ? [['recorded', speech]] : [['voiced', voicedOnly], ['voiced+fricative', speech]]) for (const [ch, app, kbps] of cfgs) {
      const b64 = await S(A, async ([ch, app, kbps, src]) => {
        const bin = atob(src); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const pcm = new Float32Array(u.buffer);
        const decoded = []; let outCh = ch;
        const dec = new AudioDecoder({ output: (d) => { const f = new Float32Array(d.numberOfFrames); d.copyTo(f, { planeIndex: 0, format: 'f32-planar' }); decoded.push(f); d.close(); }, error: (e) => { throw e; } });
        dec.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: ch });
        const enc = new AudioEncoder({ output: (chunk) => { dec.decode(chunk); }, error: (e) => { throw e; } });
        enc.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: ch, bitrate: kbps * 1000, opus: { application: app === 'voip' ? 'voip' : 'audio', signal: 'voice', complexity: 10, useinbandfec: true, usedtx: false, frameDuration: 20000 } });
        const N = 960; for (let p = 0; p + N <= pcm.length; p += N) {
          const data = new Float32Array(N * ch); for (let c = 0; c < ch; c++) data.set(pcm.subarray(p, p + N), c * N);
          const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: N, numberOfChannels: ch, timestamp: Math.round(p / 48000 * 1e6), data });
          enc.encode(ad); ad.close();
        }
        await enc.flush(); await dec.flush();
        const total = decoded.reduce((n, c) => n + c.length, 0); const all = new Float32Array(total); let o = 0; for (const c of decoded) { all.set(c, o); o += c.length; }
        const bytes = new Uint8Array(all.buffer); let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s);
      }, [ch, app, kbps, Buffer.from(sig.buffer).toString('base64')]);
      const dec = b64f(b64);
      const d = alignDirect(sig.subarray(0, dec.length), dec.subarray(0, Math.min(dec.length, RATE * 20)), RATE / 2, 600);
      const m = metrics(d.ref, d.rec);
      show({ signal: sigName, segSnr: segSnr(d.ref, d.rec), label: 'Opus ' + ch + 'ch ' + app + ' ' + kbps + ' kbps', snr: m.snr, snr0_4k: bandSnr(d.ref, d.rec, 100, 4000), snr4_8k: bandSnr(d.ref, d.rec, 4000, 8000), snr8_16k: bandSnr(d.ref, d.rec, 8000, 16000), lsd: m.lsd, bands: m.bands, bw: m.bw, refBw: m.refBw, delayMs: Math.round(d.delaySamples / RATE * 1000 * 10) / 10 });
    }
  } else if (scenario === 'hub') {
    const hubPk = await S(A, () => window.nostrVoice.session().sfu.hub);
    const hub = peers.find((p) => p.pubkey === hubPk);
    const members = peers.filter((p) => p !== hub);
    const [speaker, listenerPeer] = members;
    console.log('HUBINFO hub ' + hub.tag + ', speaker ' + speaker.tag + ', listener ' + listenerPeer.tag);
    await S(A, () => window.nostrVoice.setMuted(true)); await S(speaker, () => window.nostrVoice.setMuted(false));
    for (const [sp, hubK, label] of [[96, 48, 'speaker 96, hub 48'], [96, 96, 'speaker 96, hub 96'], [96, 128, 'speaker 96, hub 128 (default)'], [96, 256, 'speaker 96, hub 256'], [510, 510, 'speaker 510, hub 510']]) {
      await S(speaker, (k) => window.nostrVoice.settings.set({ bitrateKbps: k }), sp);
      await S(hub, (k) => window.nostrVoice.settings.set({ hubBitrateKbps: k }), hubK); await wait(6000);
      show(await both(speaker, listenerPeer, label));
    }
  } else {
    for (const ns of ['off', 'browser', 'rnnoise']) {
      await S(A, (m) => window.nostrVoice.settings.set({ noiseSuppression: m, bitrateKbps: 96 }), ns); await wait(5000);
      show(await both(A, listener, 'noise suppression ' + ns + ' at 96 kbps'));
    }
  }
} finally { await closeAll(peers); stopRig(); }
process.exit(0);
