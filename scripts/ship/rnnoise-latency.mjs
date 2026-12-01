import { startRig, stopRig, spawnPeer, evalPoll, closeAll } from './voice-room-rig.mjs';
import { synthSpeech, RATE, xcorrPeak } from './audio-lab.mjs';
const OLD = "const FRAME = 480;\n\nconst createRnnoiseNode = async (ctx, loader, channels = 1) => {\n  if (!ctx || ctx.sampleRate !== 48000) return null;\n  const lanes = [];\n  for (let c = 0; c < channels; c++) lanes.push({ dn: await loader(), inq: [], outq: new Float32Array(0), buf: new Float32Array(0) });\n  const node = ctx.createScriptProcessor(1024, channels, channels);\n  node.frames = 0;\n  const push = (a, b) => { const out = new Float32Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; };\n  node.onaudioprocess = (e) => {\n    for (let c = 0; c < channels; c++) {\n      const lane = lanes[c];\n      const input = e.inputBuffer.getChannelData(Math.min(c, e.inputBuffer.numberOfChannels - 1));\n      lane.buf = push(lane.buf, input);\n      while (lane.buf.length >= FRAME) {\n        const frame = lane.buf.slice(0, FRAME);\n        lane.buf = lane.buf.slice(FRAME);\n        lane.dn.score(frame);\n        lane.outq = push(lane.outq, lane.dn.denoisedFrame());\n        if (c === 0) node.frames++;\n      }\n      const out = e.outputBuffer.getChannelData(c);\n      const n = Math.min(out.length, lane.outq.length);\n      out.fill(0);\n      out.set(lane.outq.subarray(0, n), out.length - n);\n      lane.outq = lane.outq.slice(n);\n    }\n  };\n  node.dispose = () => { node.onaudioprocess = null; try { node.disconnect(); } catch {} };\n  return node;\n};";
await startRig();
const p = await spawnPeer('L1');
const sig = (() => { const n = new Float32Array(RATE * 5); let s = 12345; for (let i = 0; i < n.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; n[i] = ((s / 4294967296) * 2 - 1) * 0.3; } return n; })();
const run = (kind) => evalPoll(p.page, async ([kind, src, oldSrc]) => {
  const bin = atob(src); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const pcm = new Float32Array(u.buffer);
  const ctx = new AudioContext({ sampleRate: 48000 }); await ctx.resume();
  let node;
  if (kind === 'worklet') { const m = await import(new URL('../js/features/rnnoise-factory.js', location.href).href); node = await m.rnnoiseFactory(ctx, 1, { bypass: true }); }
  else { const mk = new Function(oldSrc + '; return createRnnoiseNode;')(); const loader = async () => { let last = null; return { score(f) { last = f; }, denoisedFrame() { return last; } }; }; node = await mk(ctx, loader, 1); }
  const buf = ctx.createBuffer(1, pcm.length, 48000); buf.copyToChannel(pcm, 0);
  const srcNode = ctx.createBufferSource(); srcNode.buffer = buf;
  const mkTap = (from) => { const t = ctx.createScriptProcessor(4096, 1, 1); const chunks = []; t.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); const z = ctx.createGain(); z.gain.value = 0; from.connect(t); t.connect(z); z.connect(ctx.destination); return chunks; };
  const dry = ctx.createGain(); srcNode.connect(dry); srcNode.connect(node);
  const a = mkTap(dry), b = mkTap(node);
  const t0 = performance.now(); srcNode.start();
  await new Promise((r) => setTimeout(r, 1200));
  const busyStart = performance.now(); while (performance.now() - busyStart < 700);
  await new Promise((r) => setTimeout(r, 2200));
  const cat = (c) => { const n = c.reduce((s, x) => s + x.length, 0); const o = new Float32Array(n); let k = 0; for (const x of c) { o.set(x, k); k += x.length; } return o; };
  const A = cat(a), B = cat(b);
  const enc = (f) => { const by = new Uint8Array(f.buffer); let s = ''; for (let i = 0; i < by.length; i += 32768) s += String.fromCharCode.apply(null, by.subarray(i, i + 32768)); return btoa(s); };
  return { a: enc(A.subarray(0, 48000 * 1.1 | 0)), b: enc(B.subarray(0, 48000 * 1.1 | 0)), frames: node.frames, elapsedMs: Math.round(performance.now() - t0), a2: enc(A.subarray(48000 * 2 | 0, 48000 * 4 | 0)), b2: enc(B.subarray(48000 * 2 | 0, 48000 * 4 | 0)) };
}, [kind, Buffer.from(sig.buffer).toString('base64'), OLD], 90000);
const dec = (b) => new Float32Array(Buffer.from(b, 'base64').buffer.slice(0));
for (const kind of ['scriptprocessor', 'worklet']) {
  const r = await run(kind);
  const a = dec(r.a), b = dec(r.b);
  const lagB = xcorrPeak(b, a.subarray(4800, 4800 + 24000)) - 4800;
  const win = (x) => x.subarray(0, 96000);
  console.log('RNNOISE_LATENCY', kind, JSON.stringify({ delayMsAfterBusyLoop: (lagB / RATE * 1000).toFixed(1), frames: r.frames, elapsedMs: r.elapsedMs, expectedFrames: Math.round(r.elapsedMs / 10) }));
}
await closeAll([p]); stopRig(); process.exit(0);
