import { reportFailure } from '../failure.js';

const HZ = 440;
const SECONDS = 0.6;
const PEAK = 0.2;

export async function playTestSound(sinkId) {
  const ctx = new AudioContext();
  if (sinkId && ctx.setSinkId) await ctx.setSinkId(sinkId).catch((e) => reportFailure('Could not use the chosen speaker for the test sound', e));
  await ctx.resume();
  const tone = ctx.createOscillator();
  const level = ctx.createGain();
  tone.frequency.value = HZ;
  level.gain.setValueAtTime(0, ctx.currentTime);
  level.gain.linearRampToValueAtTime(PEAK, ctx.currentTime + 0.02);
  level.gain.linearRampToValueAtTime(0, ctx.currentTime + SECONDS);
  tone.connect(level);
  level.connect(ctx.destination);
  tone.onended = () => ctx.close().catch((e) => reportFailure('The test sound did not close cleanly', e));
  tone.start();
  tone.stop(ctx.currentTime + SECONDS);
}
