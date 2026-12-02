import { reportFailure } from '../failure.js';

const FRAME_MS = 60;
const FLOOR_DB = -60;
let run = null;
let ticket = 0;

const percent = (samples) => {
  let sum = 0;
  for (const s of samples) sum += s * s;
  const db = 20 * Math.log10(Math.sqrt(sum / samples.length) || 1e-6);
  return Math.round(Math.max(0, Math.min(1, 1 - db / FLOOR_DB)) * 100);
};

const show = (value) => { for (const el of document.querySelectorAll('[data-mic-level]')) el.value = value; };

export function stopMicTest() {
  ticket += 1;
  if (!run) return;
  clearInterval(run.timer);
  run.stream.getTracks().forEach((t) => t.stop());
  run.ctx.close().catch((e) => reportFailure('Microphone test did not close cleanly', e));
  run = null;
  show(0);
}

export async function startMicTest({ constraints, sinkId, loopback = false }) {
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
  source.connect(analyser);
  source.connect(monitor);
  monitor.connect(ctx.destination);
  const samples = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => { analyser.getFloatTimeDomainData(samples); show(percent(samples)); }, FRAME_MS);
  run = { stream, ctx, monitor, timer };
  return true;
}

export const setMicLoopback = (on) => { if (run) run.monitor.gain.value = on ? 1 : 0; };

export const micTestInfo = () => (run ? { loopback: run.monitor.gain.value > 0, tracks: run.stream.getTracks().map((t) => t.readyState) } : null);
