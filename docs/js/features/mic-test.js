import { reportFailure } from '../failure.js';

const FRAME_MS = 60;
const FLOOR_DB = -60;
const CLIP_LEVEL = 0.99;
const CLIP_HOLD_MS = 1500;
let run = null;
let ticket = 0;

const percent = (samples) => {
  let sum = 0;
  for (const s of samples) sum += s * s;
  const db = 20 * Math.log10(Math.sqrt(sum / samples.length) || 1e-6);
  return Math.round(Math.max(0, Math.min(1, 1 - db / FLOOR_DB)) * 100);
};

const show = (value) => { for (const el of document.querySelectorAll('[data-mic-level]')) el.value = value; };
const warn = (clipping) => { for (const el of document.querySelectorAll('[data-mic-clip]')) el.hidden = !clipping; };
export const setMicTestGain = (gain) => { if (run) run.level.gain.value = Math.max(0, Number(gain) || 0); };

export function stopMicTest() {
  ticket += 1;
  if (!run) return;
  clearInterval(run.timer);
  run.stream.getTracks().forEach((t) => t.stop());
  run.ctx.close().catch((e) => reportFailure('Microphone test did not close cleanly', e));
  run = null;
  show(0);
  warn(false);
}

export async function startMicTest({ constraints, sinkId, loopback = false, gain = 1 }) {
  stopMicTest();
  const mine = ticket;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
  if (mine !== ticket) { stream.getTracks().forEach((t) => t.stop()); return false; }
  const ctx = new AudioContext();
  if (sinkId && ctx.setSinkId) await ctx.setSinkId(sinkId).catch((e) => reportFailure('Could not use the chosen speaker for the test', e));
  await ctx.resume();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  const monitor = ctx.createGain();
  monitor.gain.value = loopback ? 1 : 0;
  const level = ctx.createGain();
  level.gain.value = Math.max(0, Number(gain) || 0);
  source.connect(level);
  level.connect(analyser);
  level.connect(monitor);
  monitor.connect(ctx.destination);
  const samples = new Float32Array(analyser.fftSize);
  let clippedAt = -CLIP_HOLD_MS;
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    show(percent(samples));
    const now = performance.now();
    if (samples.some((s) => Math.abs(s) >= CLIP_LEVEL)) clippedAt = now;
    warn(now - clippedAt < CLIP_HOLD_MS);
  }, FRAME_MS);
  run = { stream, ctx, monitor, level, timer };
  return true;
}

export const setMicLoopback = (on) => { if (run) run.monitor.gain.value = on ? 1 : 0; };

export const micTestInfo = () => (run ? { loopback: run.monitor.gain.value > 0, tracks: run.stream.getTracks().map((t) => t.readyState) } : null);
